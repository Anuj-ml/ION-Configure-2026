"""Deterministic rule-based fallback for ION Agent (zero LLM dependency)."""
import time
from typing import Any


def compute_counts(twins: list[dict[str, Any]], open_action_vids: set[str]) -> dict[str, int]:
    needs_action = 0
    watch = 0
    on_track = 0
    for t in twins:
        vid = t.get("vehicle_id", "")
        deficit = float(t.get("manifest_deficit_kwh", 0.0))
        if vid in open_action_vids or deficit <= -1.0:
            needs_action += 1
        elif deficit < 0.0 or t.get("hazard_ahead"):
            watch += 1
        else:
            on_track += 1
    return {"needs_action": needs_action, "watch": watch, "on_track": on_track}


def rules_briefing(state: dict[str, Any]) -> dict[str, Any]:
    twins: list[dict[str, Any]] = state.get("twins", [])
    hazards: list[dict[str, Any]] = state.get("hazards", [])
    actions: list[dict[str, Any]] = state.get("actions", [])

    proposed = [a for a in actions if a.get("status", "PROPOSED") == "PROPOSED"]
    open_vids = {
        a.get("primary_vehicle_id", "")
        for a in actions
        if a.get("status", "PROPOSED") in ("PROPOSED", "APPROVED")
    }
    counts = compute_counts(twins, open_vids)
    total = len(twins) or 18

    urgency_rank = {"CRITICAL": 0, "HIGH": 1, "NORMAL": 2}
    proposed.sort(
        key=lambda a: (
            urgency_rank.get(a.get("urgency", "HIGH"), 1),
            int(a.get("decision_deadline_ts_ms") or a.get("created_ts_ms", 0) + 120_000),
        )
    )

    priorities: list[dict[str, Any]] = []
    evidence: list[dict[str, str]] = []

    for act in proposed[:3]:
        vid = act["primary_vehicle_id"]
        ign = act.get("if_ignored") or {}
        priorities.append({
            "rank": len(priorities) + 1,
            "headline": f"{vid}: {act['action_type'].replace('_', ' ').title()}",
            "why": act.get("summary", ""),
            "consequence_if_ignored": ign.get("text") or f"Est. loss ₹{act.get('est_cost_avoided_inr', 0)}",
            "entity": {"type": "van", "id": vid},
            "action_id": act["action_id"],
            "deadline_ts_ms": act.get("decision_deadline_ts_ms"),
        })
        evidence.append({"type": "van", "id": vid})
        evidence.append({"type": "action", "id": act["action_id"]})

    active_hazards = [h for h in hazards if h.get("status") in ("ACTIVE", "CLEARING")]
    if len(priorities) < 3:
        for haz in active_hazards[: 3 - len(priorities)]:
            place = haz.get("place_name") or haz["h3_index"][:8]
            priorities.append({
                "rank": len(priorities) + 1,
                "headline": f"{place} · {haz.get('hazard_type', 'HAZARD')}",
                "why": f"Confirmed by {len(haz.get('confirming_vehicles', []))} vans.",
                "consequence_if_ignored": "Approaching vans incur +8 km detour.",
                "entity": {"type": "hazard", "id": haz["h3_index"]},
                "action_id": None,
                "deadline_ts_ms": haz.get("expires_ts_ms"),
            })
            evidence.append({"type": "hazard", "id": haz["h3_index"]})

    if len(priorities) < 3:
        watch_vans = [
            t for t in twins
            if t["vehicle_id"] not in open_vids and -1.0 < float(t.get("manifest_deficit_kwh", 0.0)) < 0.0
        ]
        for w in watch_vans[: 3 - len(priorities)]:
            vid = w["vehicle_id"]
            priorities.append({
                "rank": len(priorities) + 1,
                "headline": f"{vid} on watch ({w['manifest_deficit_kwh']:+.1f} kWh)",
                "why": "Near-zero margin; monitoring before dispatch.",
                "consequence_if_ignored": "May require eco-cap or splash charge if traffic worsens.",
                "entity": {"type": "van", "id": vid},
                "action_id": None,
                "deadline_ts_ms": None,
            })
            evidence.append({"type": "van", "id": vid})

    if proposed:
        top = proposed[0]
        eta = (top.get("if_ignored") or {}).get("breach_eta_min")
        eta_str = f" in ~{round(eta)} min" if eta else ""
        tone = "ACTION"
        headline = f"{counts['on_track']} of {total} vans on track. {top['primary_vehicle_id']} needs action{eta_str}."
        all_clear = None
    elif counts["watch"] > 0 or active_hazards:
        tone = "WATCH"
        n_watch = counts["watch"] or len(active_hazards)
        headline = f"{counts['on_track']} of {total} vans on track; {n_watch} watch item{'s' if n_watch != 1 else ''}."
        all_clear = None
    else:
        tone = "OK"
        headline = f"All {total} vans on track across Mumbai shift."
        all_clear = "No open dispatch actions or road hazards."

    return {
        "headline": headline,
        "tone": tone,
        "counts": counts,
        "priorities": priorities,
        "all_clear_note": all_clear,
        "evidence": evidence,
        "model_chip": "RULES · LLM offline",
        "generated_ts_ms": int(time.time() * 1000),
    }


def rules_ask(question: str, state: dict[str, Any]) -> dict[str, Any]:
    q = question.lower()
    twins = {t["vehicle_id"]: t for t in state.get("twins", [])}
    chargers = state.get("chargers", [])
    hazards = [h for h in state.get("hazards", []) if h.get("status") in ("ACTIVE", "CLEARING")]
    actions = [a for a in state.get("actions", []) if a.get("status", "PROPOSED") == "PROPOSED"]

    evidence: list[dict[str, str]] = []
    steps: list[str] = []
    lines: list[str] = []

    if "charger" in q or "trust" in q or "ghost" in q:
        steps.append(f"checked {len(chargers)} chargers")
        verified = [c for c in chargers if c.get("verified_status") == "VERIFIED"]
        ghosts = [c for c in chargers if c.get("verified_status") == "GHOST"]
        derated = [c for c in chargers if c.get("verified_status") == "DERATED"]
        if verified:
            lines.append("Trusted VERIFIED hubs: " + ", ".join(f"{c['name']} ({c['charger_id']}, {c['effective_kw']:.0f} kW)" for c in verified) + ".")
            evidence.extend({"type": "charger", "id": c["charger_id"]} for c in verified)
        if ghosts:
            lines.append("Avoid GHOST hubs (0 A fleet probes): " + ", ".join(f"{c['name']} ({c['charger_id']})" for c in ghosts) + ".")
            evidence.extend({"type": "charger", "id": c["charger_id"]} for c in ghosts)
        if derated:
            lines.append("DERATED hubs: " + ", ".join(f"{c['name']} ({c['effective_kw']:.0f} kW)" for c in derated) + ".")
    else:
        matched_van = next((t for vid, t in twins.items() if vid.lower() in q), None)
        if matched_van:
            vid = matched_van["vehicle_id"]
            steps.append(f"checked {vid}")
            evidence.append({"type": "van", "id": vid})
            lines.append(
                f"{vid}: SOC {matched_van['soc_pct']:.0f}%, margin {matched_van['manifest_deficit_kwh']:+.1f} kWh, "
                f"effective range {matched_van['effective_range_km']:.0f} km (dashboard {matched_van['naive_range_km']:.0f} km)."
            )
            act = next((a for a in actions if a.get("primary_vehicle_id") == vid), None)
            if act:
                steps.append(f"checked action {act['action_id']}")
                evidence.append({"type": "action", "id": act["action_id"]})
                lines.append(f"Recommended action: {act['summary']}")
                if act.get("if_ignored"):
                    lines.append(f"If ignored: {act['if_ignored']['text']}")
        else:
            steps.append(f"checked {len(twins)} vans · {len(hazards)} hazards · {len(actions)} open actions")
            if actions:
                top = actions[0]
                evidence.append({"type": "van", "id": top["primary_vehicle_id"]})
                lines.append(f"Top priority: {top['summary']}")
                if top.get("if_ignored"):
                    lines.append(f"If ignored: {top['if_ignored']['text']}")
            else:
                lines.append(f"All {len(twins)} vans are stable; {len(hazards)} active hazards.")

    return {
        "tool_trace": steps,
        "answer": " ".join(lines),
        "evidence": evidence,
        "model_chip": "RULES · LLM offline",
    }


def rules_draft(action: dict[str, Any], twin: dict[str, Any] | None, charger: dict[str, Any] | None, lang: str = "en") -> dict[str, Any]:
    vid = action.get("primary_vehicle_id", "VAN")
    hub_name = (charger or {}).get("name") or action.get("target_charger_id") or "assigned hub"
    chg_min = action.get("est_charge_min", 10)
    soc_t = action.get("target_soc_pct", 65)
    partner = action.get("partner_vehicle_id")
    stops = action.get("transferred_stops") or []
    eta_txt = f"{chg_min} min"

    if lang == "hi":
        if partner and stops:
            driver_msg = f"{vid}: {', '.join(stops)} स्टॉप {partner} को ट्रांसफर किए गए हैं। {hub_name} पर {eta_txt} में {soc_t}% तक चार्ज करें। सुरक्षित होने पर ही मार्ग बदलें (follow only if safe)।"
        else:
            driver_msg = f"{vid}: कृपया {hub_name} जाएं और {eta_txt} में {soc_t}% तक चार्ज करें। रूट मार्जिन कम है। सुरक्षित होने पर ही मार्ग बदलें (follow only if safe)।"
    elif lang == "mr":
        if partner and stops:
            driver_msg = f"{vid}: {', '.join(stops)} थांबे {partner} कडे वर्ग केले आहेत. {hub_name} येथे {eta_txt} मध्ये {soc_t}% पर्यंत चार्ज करा. सुरक्षित असल्यासच मार्ग बदला (follow only if safe)."
        else:
            driver_msg = f"{vid}: कृपया {hub_name} येथे जा आणि {eta_txt} मध्ये {soc_t}% पर्यंत चार्ज करा. बॅटरी मार्जिन कमी आहे. सुरक्षित असल्यासच मार्ग बदला (follow only if safe)."
    else:
        if action.get("action_type") == "UNPLUG_NOW":
            driver_msg = f"{vid}: Please unplug at {hub_name} now as minimum SOC is met. Another fleet van needs this bay urgently. Follow only if safe."
        elif partner and stops:
            driver_msg = f"{vid}: Stops {', '.join(stops)} are reassigned to {partner}. Route to {hub_name} for a {eta_txt} splash charge to {soc_t}%. Follow only if safe."
        else:
            driver_msg = f"{vid}: Route to {hub_name} for a {eta_txt} splash charge to {soc_t}% to protect shift closure. Follow only if safe."

    customer_notices = [
        {
            "stop_id": s,
            "message": f"Hi! Your Mumbai delivery ({s}) is being handled by a backup EV van to keep your order on time. Updated ETA window: +10–15 min; thank you for your patience.",
        }
        for s in stops
    ]
    if not customer_notices:
        customer_notices = [
            {
                "stop_id": "ROUTE",
                "message": f"Your delivery on {vid} remains on schedule with a brief {eta_txt} charging stop at {hub_name}. Updated ETA window: +10 min; thank you for your patience.",
            }
        ]

    ops_log = f"[{vid}] {action.get('action_type')} -> {hub_name} ({soc_t}%, {eta_txt}); partner={partner or 'none'}; stops={','.join(stops) or 'none'}."
    evidence = [{"type": "van", "id": vid}, {"type": "action", "id": action["action_id"]}]
    if charger:
        evidence.append({"type": "charger", "id": charger["charger_id"]})

    return {
        "driver_message": driver_msg,
        "language": lang,
        "customer_notices": customer_notices,
        "ops_log": ops_log,
        "evidence": evidence,
        "model_chip": "RULES · LLM offline",
    }


def enforce_autopilot_policy(
    action: dict[str, Any],
    chargers_by_id: dict[str, dict[str, Any]],
    proposed_decision: str | None = None,
    proposed_rationale: str | None = None,
) -> dict[str, str]:
    """Code-enforced Autopilot policy regardless of LLM output."""
    act_type = action.get("action_type", "")
    est_loss = int((action.get("if_ignored") or {}).get("est_loss_inr") or action.get("est_cost_avoided_inr") or 9999)
    cid = action.get("target_charger_id")
    chg = chargers_by_id.get(cid or "")
    charger_verified = bool(chg and chg.get("verified_status") == "VERIFIED")
    has_handoff = bool(action.get("partner_vehicle_id") or action.get("transferred_stops") or act_type == "STOP_HANDOFF_AND_CHARGE")

    reasons_block: list[str] = []
    if act_type not in ("ADVISORY", "PARTIAL_CHARGE"):
        reasons_block.append(f"action_type {act_type} requires human approval")
    if est_loss > 2000:
        reasons_block.append(f"est_loss ₹{est_loss} exceeds ₹2,000 cap")
    if act_type == "PARTIAL_CHARGE" and not charger_verified:
        status = chg.get("verified_status") if chg else "UNKNOWN"
        reasons_block.append(f"target charger {cid} is {status} (not VERIFIED)")
    if has_handoff:
        reasons_block.append("stop handoff requires dispatcher sign-off")

    if reasons_block:
        return {
            "decision": "ESCALATE",
            "rationale": "; ".join(reasons_block),
        }

    # Policy allows auto-approve; respect ESCALATE if model flagged a concern, else AUTO_APPROVE
    if proposed_decision == "ESCALATE" and proposed_rationale:
        return {"decision": "ESCALATE", "rationale": proposed_rationale}

    return {
        "decision": "AUTO_APPROVE",
        "rationale": proposed_rationale or f"Low-risk {act_type} (₹{est_loss} <= ₹2,000, verified hub, no handoff).",
    }
