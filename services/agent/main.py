"""ION Agent Service (FastAPI :8002) — Grounded AI Dispatch Copilot via Groq."""
import asyncio
import json
import os
import time
from collections import deque
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Literal

import httpx
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

load_dotenv(Path(__file__).resolve().parents[2] / ".env")

from router import (  # noqa: E402
    AutopilotDecisionOutput,
    BriefingOutput,
    DraftOutput,
    GroqRouter,
)
from rules import (  # noqa: E402
    compute_counts,
    enforce_autopilot_policy,
    rules_ask,
    rules_briefing,
    rules_draft,
)
from state_cache import BRIDGE_HTTP, AgentStateCache  # noqa: E402
from tools import (  # noqa: E402
    TOOL_SCHEMAS,
    execute_tool,
    extract_evidence_from_text,
    get_chargers,
    get_fleet_overview,
    get_hazards,
    get_open_actions,
    verify_evidence,
)


class AskRequest(BaseModel):
    question: str


class DraftRequest(BaseModel):
    action_id: str
    language: Literal["en", "hi", "mr"] = "en"


class AutopilotToggleRequest(BaseModel):
    enabled: bool


class ActivityLogRequest(BaseModel):
    kind: str = "COMMS_SENT"
    action_id: str | None = None
    vehicle_id: str | None = None
    message: str


class ForceFailRequest(BaseModel):
    enabled: bool


cache = AgentStateCache()
router = GroqRouter()


class AgentRuntime:
    def __init__(self) -> None:
        self.briefing_cache: dict[str, Any] | None = None
        self.last_briefing_gen_s = 0.0
        self.briefing_lock = asyncio.Lock()
        self.debounce_task: asyncio.Task[None] | None = None
        self.briefing_subscribers: set[asyncio.Queue[dict[str, Any]]] = set()

        self.autopilot_enabled = False
        self.autopilot_decisions: dict[str, dict[str, Any]] = {}
        self.pre_drafts: dict[str, dict[str, Any]] = {}
        self.last_autopilot_llm_s = 0.0
        self.activity_feed: deque[dict[str, Any]] = deque(maxlen=50)

    def push_activity(self, kind: str, message: str, action_id: str | None = None, vehicle_id: str | None = None, chip: str | None = None) -> dict[str, Any]:
        entry = {
            "id": f"actv_{int(time.time() * 1000)}_{len(self.activity_feed)}",
            "ts_ms": int(time.time() * 1000),
            "kind": kind,
            "action_id": action_id,
            "vehicle_id": vehicle_id,
            "message": message,
            "model_chip": chip,
        }
        self.activity_feed.appendleft(entry)
        return entry

    async def broadcast_briefing(self, briefing: dict[str, Any]) -> None:
        dead: list[asyncio.Queue[dict[str, Any]]] = []
        for q in list(self.briefing_subscribers):
            try:
                q.put_nowait(briefing)
            except Exception:
                dead.append(q)
        for q in dead:
            self.briefing_subscribers.discard(q)


runtime = AgentRuntime()


async def generate_briefing(force: bool = False) -> dict[str, Any]:
    async with runtime.briefing_lock:
        now = time.time()
        if not force and runtime.briefing_cache is not None and (now - runtime.last_briefing_gen_s) < 20.0:
            return runtime.briefing_cache

        snap = cache.snapshot_dict()
        overview = get_fleet_overview(cache)
        open_actions = get_open_actions(cache)
        hazards = get_hazards(cache)
        chargers = get_chargers(cache)
        fallback_doc = rules_briefing(snap)

        compact_actions = [
            {
                "action_id": a["action_id"],
                "urgency": a["urgency"],
                "action_type": a["action_type"],
                "primary_vehicle_id": a["primary_vehicle_id"],
                "target_charger_id": a["target_charger_id"],
                "summary": a["summary"],
                "if_ignored": (a.get("if_ignored") or {}).get("text"),
                "deadline_ts_ms": a["decision_deadline_ts_ms"],
            }
            for a in open_actions[:3]
        ]
        prompt = (
            "Generate the dispatcher Shift Briefing JSON from this Mumbai fleet snapshot:\n"
            f"Overview: {json.dumps(overview)}\n"
            f"Top open actions: {json.dumps(compact_actions)}\n"
            f"Hazards: {json.dumps(hazards[:3])}\n"
            f"Chargers: {json.dumps([{k: c[k] for k in ('charger_id', 'name', 'verified_status', 'effective_kw')} for c in chargers])}\n\n"
            "Return JSON matching: "
            '{"headline": "<=18 words, answer Is fleet OK>", "tone": "OK|WATCH|ACTION", '
            '"counts": {"needs_action": int, "watch": int, "on_track": int}, '
            '"priorities": [{"rank": 1, "headline": str, "why": str, "consequence_if_ignored": str, '
            '"entity": {"type": "van|hazard|charger|action", "id": str}, "action_id": str|null, "deadline_ts_ms": int|null}], '
            '"all_clear_note": str|null, "evidence": [{"type": "van|hazard|charger|action", "id": str}]}'
        )
        parsed, chip, _err = await router.call_structured(
            surface="briefing",
            user_prompt=prompt,
            schema_cls=BriefingOutput,
            timeout_s=6.0,
            reasoning_effort="low",
        )

        if parsed is None:
            result = fallback_doc
        else:
            doc = parsed.model_dump()
            # Keep counts strictly grounded to real state
            doc["counts"] = overview["counts"]
            if open_actions and doc["tone"] == "OK":
                doc["tone"] = "ACTION"
            verified_ev, dropped = verify_evidence(cache, doc.get("evidence", []))
            if not verified_ev:
                verified_ev = fallback_doc["evidence"]
            doc["evidence"] = verified_ev
            if dropped:
                doc["unverified_dropped"] = dropped
            valid_priorities = []
            for p in doc.get("priorities", [])[:3]:
                ev_ok, _ = verify_evidence(cache, [p.get("entity", {})])
                if ev_ok:
                    p["entity"] = ev_ok[0]
                    valid_priorities.append(p)
            doc["priorities"] = valid_priorities or fallback_doc["priorities"]
            doc["model_chip"] = chip
            doc["generated_ts_ms"] = int(time.time() * 1000)
            result = doc

        runtime.briefing_cache = result
        runtime.last_briefing_gen_s = time.time()
        await runtime.broadcast_briefing(result)
        return result


async def schedule_debounced_briefing(_reason: str) -> None:
    if runtime.debounce_task and not runtime.debounce_task.done():
        runtime.debounce_task.cancel()

    async def _run() -> None:
        await asyncio.sleep(4.0)
        elapsed = time.time() - runtime.last_briefing_gen_s
        if elapsed < 20.0:
            await asyncio.sleep(20.0 - elapsed)
        await generate_briefing(force=True)

    runtime.debounce_task = asyncio.create_task(_run())


async def generate_draft(action: dict[str, Any], language: str = "en") -> dict[str, Any]:
    vid = action["primary_vehicle_id"]
    twin = cache.twins.get(vid)
    charger = cache.chargers.get(action.get("target_charger_id") or "")
    fallback = rules_draft(action, twin, charger, language)
    lang_name = {"en": "English", "hi": "Hindi (Devanagari script)", "mr": "Marathi (Devanagari script)"}.get(language, "English")

    prompt = (
        f"Draft dispatch communications in {lang_name} for the driver message, and English for customer notices and ops log.\n"
        f"Action: {json.dumps(action)}\n"
        f"Vehicle: {json.dumps(twin)}\n"
        f"Target Charger: {json.dumps(charger)}\n"
        "Constraints:\n"
        "1. driver_message: at most 3 sentences, include place/hub name and ETA, MUST end with 'follow only if safe'.\n"
        "2. customer_notices: 1 entry per transferred stop (or 1 route notice if no stops transferred), at most 2 sentences each, apologetic, include updated ETA window.\n"
        "3. ops_log: 1 concise operational log line.\n"
        'Return JSON: {"driver_message": str, "language": "' + language + '", "customer_notices": [{"stop_id": str, "message": str}], "ops_log": str, "evidence": [{"type": str, "id": str}]}'
    )
    parsed, chip, _err = await router.call_structured(
        surface="draft",
        user_prompt=prompt,
        schema_cls=DraftOutput,
        timeout_s=6.0,
        reasoning_effort="low",
    )
    if parsed is None:
        return fallback
    doc = parsed.model_dump()
    if "follow only if safe" not in doc["driver_message"].lower():
        doc["driver_message"] = doc["driver_message"].rstrip(". ") + ". Follow only if safe."
    verified_ev, _ = verify_evidence(cache, doc.get("evidence", []))
    doc["evidence"] = verified_ev or fallback["evidence"]
    doc["language"] = language
    doc["model_chip"] = chip
    return doc


async def evaluate_autopilot_for_action(action: dict[str, Any]) -> None:
    if not runtime.autopilot_enabled:
        return
    aid = action["action_id"]
    if aid in runtime.autopilot_decisions:
        return

    now_s = time.time()
    if (now_s - runtime.last_autopilot_llm_s) >= 10.0:
        runtime.last_autopilot_llm_s = now_s
        prompt = (
            "Evaluate whether this dispatch action may be auto-approved under policy.\n"
            "Policy: Auto-approve ONLY if action_type is ADVISORY or PARTIAL_CHARGE, est_loss_inr <= 2000, "
            "target charger is VERIFIED, and no stop handoff is involved. Otherwise ESCALATE.\n"
            f"Action: {json.dumps(action)}\n"
            f"Chargers: {json.dumps([{k: c[k] for k in ('charger_id', 'verified_status', 'effective_kw')} for c in cache.chargers.values()])}\n"
            'Return JSON: {"decision": "AUTO_APPROVE|ESCALATE", "rationale": "<1 concise sentence>"}'
        )
        parsed, chip, _err = await router.call_structured(
            surface="autopilot",
            user_prompt=prompt,
            schema_cls=AutopilotDecisionOutput,
            timeout_s=6.0,
            reasoning_effort="low",
        )
        proposed_dec = parsed.decision if parsed else None
        proposed_rat = parsed.rationale if parsed else None
    else:
        chip = "RULES"
        proposed_dec = None
        proposed_rat = None

    final = enforce_autopilot_policy(action, cache.chargers, proposed_dec, proposed_rat)
    decision = final["decision"]
    rationale = final["rationale"]

    runtime.autopilot_decisions[aid] = {
        "action_id": aid,
        "decision": decision,
        "rationale": rationale,
        "model_chip": chip,
        "ts_ms": int(time.time() * 1000),
    }

    if decision == "AUTO_APPROVE":
        try:
            async with httpx.AsyncClient(timeout=4.0) as client:
                await client.post(
                    f"{BRIDGE_HTTP}/api/actions/{aid}/ack",
                    json={"decision": "APPROVED", "reason": rationale, "decided_by": "agent:autopilot"},
                )
            runtime.push_activity(
                kind="AUTO_APPROVE",
                action_id=aid,
                vehicle_id=action.get("primary_vehicle_id"),
                message=f"Approved by ION Agent — {rationale}",
                chip=chip,
            )
        except Exception as err:
            runtime.push_activity(
                kind="AUTO_APPROVE_FAILED",
                action_id=aid,
                vehicle_id=action.get("primary_vehicle_id"),
                message=f"Autopilot ack failed: {err}",
                chip=chip,
            )
    else:
        runtime.push_activity(
            kind="ESCALATE",
            action_id=aid,
            vehicle_id=action.get("primary_vehicle_id"),
            message=f"Escalated to dispatcher — {rationale}",
            chip=chip,
        )


@asynccontextmanager
async def lifespan(_: FastAPI):
    cache.set_callbacks(schedule_debounced_briefing, evaluate_autopilot_for_action)
    await router.check_models()
    stop_event = asyncio.Event()
    bg_task = asyncio.create_task(cache.run_forever(stop_event))
    try:
        yield
    finally:
        stop_event.set()
        if runtime.debounce_task and not runtime.debounce_task.done():
            runtime.debounce_task.cancel()
        bg_task.cancel()


app = FastAPI(title="ION Dispatch Agent Service", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])


@app.get("/agent/health")
def agent_health():
    return {
        **router.health(),
        "cache_connected": cache.connected,
        "vans_cached": len(cache.twins),
        "autopilot_enabled": runtime.autopilot_enabled,
    }


@app.get("/agent/briefing")
async def get_briefing(refresh: bool = Query(False)):
    if not cache.twins:
        try:
            await cache.hydrate()
        except Exception:
            pass
    return await generate_briefing(force=refresh)


@app.get("/agent/briefing/stream")
async def briefing_stream():
    q: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=10)
    runtime.briefing_subscribers.add(q)

    async def gen():
        try:
            initial = runtime.briefing_cache or await generate_briefing(force=True)
            yield f"data: {json.dumps(initial)}\n\n"
            while True:
                try:
                    item = await asyncio.wait_for(q.get(), timeout=15.0)
                    yield f"data: {json.dumps(item)}\n\n"
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
        finally:
            runtime.briefing_subscribers.discard(q)

    return StreamingResponse(gen(), media_type="text/event-stream")


@app.post("/agent/ask")
async def agent_ask(body: AskRequest):
    if not cache.twins:
        try:
            await cache.hydrate()
        except Exception:
            pass

    async def gen():
        def exec_fn(name: str, args: str) -> tuple[str, str]:
            return execute_tool(cache, name, args)

        parsed, chip, tool_steps, fallback_reason = await router.call_with_tools(
            surface="ask",
            user_question=body.question,
            tool_schemas=TOOL_SCHEMAS,
            tool_exec_fn=exec_fn,
            timeout_s=15.0,
            reasoning_effort="medium",
        )
        if parsed is None:
            fb = rules_ask(body.question, cache.snapshot_dict())
            tool_steps = fb["tool_trace"]
            answer = fb["answer"]
            raw_ev = fb["evidence"]
            chip = fb["model_chip"]
            verified_ev, dropped = verify_evidence(cache, raw_ev)
        else:
            answer = str(parsed.get("answer") or "").strip() or rules_ask(body.question, cache.snapshot_dict())["answer"]
            raw_ev = parsed.get("evidence") or []
            verified_ev, dropped = verify_evidence(cache, raw_ev)
            if not verified_ev:
                verified_ev = extract_evidence_from_text(cache, answer)
        yield f"event: trace\ndata: {json.dumps({'steps': tool_steps, 'model_chip': chip, 'fallback_reason': fallback_reason})}\n\n"
        # Stream answer cleanly in small word chunks for responsive UI
        words = answer.split(" ")
        for i in range(0, len(words), 4):
            chunk = " ".join(words[i : i + 4]) + (" " if i + 4 < len(words) else "")
            yield f"event: chunk\ndata: {json.dumps({'text': chunk})}\n\n"
            await asyncio.sleep(0.02)
        yield f"event: done\ndata: {json.dumps({'answer': answer, 'evidence': verified_ev, 'unverified_dropped': dropped, 'model_chip': chip, 'tool_trace': tool_steps})}\n\n"

    return StreamingResponse(gen(), media_type="text/event-stream")


@app.post("/agent/draft")
async def agent_draft(body: DraftRequest):
    if body.action_id in runtime.pre_drafts and body.language == "en":
        return runtime.pre_drafts[body.action_id]
    action = cache.actions.get(body.action_id)
    if not action:
        try:
            await cache.hydrate()
        except Exception:
            pass
        action = cache.actions.get(body.action_id)
    if not action:
        raise HTTPException(status_code=404, detail=f"Action {body.action_id} not found")
    return await generate_draft(action, body.language)


@app.get("/agent/autopilot")
def get_autopilot():
    return {
        "enabled": runtime.autopilot_enabled,
        "decisions": runtime.autopilot_decisions,
        "pre_drafts": runtime.pre_drafts,
        "activity": list(runtime.activity_feed),
    }


@app.post("/agent/autopilot")
async def set_autopilot(body: AutopilotToggleRequest):
    runtime.autopilot_enabled = body.enabled
    runtime.push_activity(
        kind="AUTOPILOT_TOGGLE",
        message=f"Autopilot {'ENABLED' if body.enabled else 'DISABLED (kill switch)'} by dispatcher.",
    )
    if body.enabled:
        for aid in list(cache.action_order):
            act = cache.actions.get(aid)
            if act and act.get("status", "PROPOSED") == "PROPOSED":
                await evaluate_autopilot_for_action(act)
    return get_autopilot()


@app.get("/agent/activity")
def get_activity():
    return {"activity": list(runtime.activity_feed)}


@app.post("/agent/activity")
def post_activity(body: ActivityLogRequest):
    entry = runtime.push_activity(
        kind=body.kind,
        action_id=body.action_id,
        vehicle_id=body.vehicle_id,
        message=body.message,
    )
    return {"ok": True, "entry": entry}


@app.get("/agent/trace")
def get_trace():
    return {"trace": list(router.trace)}


@app.post("/agent/debug/force-fail")
def set_force_fail(body: ForceFailRequest):
    router.force_primary_fail = body.enabled
    return router.health()


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=int(os.getenv("AGENT_PORT", "8002")), reload=False)
