"""Read-only grounded tools and evidence verification over live Condense state."""
import json
import re
from typing import Any

from rules import compute_counts
from state_cache import AgentStateCache


def get_fleet_overview(cache: AgentStateCache) -> dict[str, Any]:
    snap = cache.snapshot_dict()
    twins = snap["twins"]
    actions = snap["actions"]
    hazards = snap["hazards"]
    chargers = snap["chargers"]
    open_vids = {
        a["primary_vehicle_id"]
        for a in actions
        if a.get("status", "PROPOSED") in ("PROPOSED", "APPROVED")
    }
    counts = compute_counts(twins, open_vids)
    watch_vans = [
        {
            "vehicle_id": t["vehicle_id"],
            "soc_pct": t["soc_pct"],
            "margin_kwh": t["manifest_deficit_kwh"],
            "hazard_ahead": t.get("hazard_ahead", False),
        }
        for t in twins
        if t["vehicle_id"] not in open_vids and (t["manifest_deficit_kwh"] < 0 or t.get("hazard_ahead"))
    ]
    return {
        "city": snap["city"],
        "total_vans": len(twins),
        "counts": counts,
        "watch_vans": watch_vans,
        "open_action_count": sum(1 for a in actions if a.get("status", "PROPOSED") == "PROPOSED"),
        "active_hazard_count": len(hazards),
        "ghost_chargers": [c["charger_id"] for c in chargers if c.get("verified_status") == "GHOST"],
        "session_totals": snap["session_totals"],
    }


def get_van(cache: AgentStateCache, van_id: str) -> dict[str, Any]:
    vid = van_id.strip().upper()
    t = cache.twins.get(vid)
    if not t:
        return {"error": f"Vehicle {vid} not found in current {cache.city} state."}
    return {
        "vehicle_id": t["vehicle_id"],
        "status": t["status"],
        "soc_pct": t["soc_pct"],
        "soh_pct": t["soh_pct"],
        "usable_kwh": t["usable_kwh"],
        "naive_range_km": t["naive_range_km"],
        "effective_range_km": t["effective_range_km"],
        "live_wh_per_km": t["live_wh_per_km"],
        "drain_breakdown_wh_km": t["drain_breakdown_wh_km"],
        "remaining_route_km": t["remaining_route_km"],
        "detour_km": t.get("detour_km", 0.0),
        "hazard_ahead": t.get("hazard_ahead", False),
        "margin_kwh": t["manifest_deficit_kwh"],
        "shortfall_km": t.get("shortfall_km", 0.0),
        "breach_eta_min": t.get("breach_eta_min"),
        "manifest_progress": t.get("manifest_progress"),
        "stops_at_risk": t.get("stops_at_risk", []),
        "is_charging": t.get("is_charging", False),
        "charger_id": t.get("charger_id"),
    }


def get_open_actions(cache: AgentStateCache) -> list[dict[str, Any]]:
    snap = cache.snapshot_dict()
    return [
        {
            "action_id": a["action_id"],
            "status": a.get("status", "PROPOSED"),
            "urgency": a.get("urgency", "HIGH"),
            "action_type": a["action_type"],
            "primary_vehicle_id": a["primary_vehicle_id"],
            "partner_vehicle_id": a.get("partner_vehicle_id"),
            "target_charger_id": a.get("target_charger_id"),
            "transferred_stops": a.get("transferred_stops", []),
            "est_cost_avoided_inr": a.get("est_cost_avoided_inr"),
            "est_sla_saved_min": a.get("est_sla_saved_min"),
            "decision_deadline_ts_ms": a.get("decision_deadline_ts_ms"),
            "if_ignored": a.get("if_ignored"),
            "summary": a.get("summary"),
        }
        for a in snap["actions"]
        if a.get("status", "PROPOSED") in ("PROPOSED", "APPROVED")
    ][:12]


def get_action(cache: AgentStateCache, action_id: str) -> dict[str, Any]:
    a = cache.actions.get(action_id.strip())
    if not a:
        return {"error": f"Action {action_id} not found."}
    return a


def get_hazards(cache: AgentStateCache) -> list[dict[str, Any]]:
    return [
        {
            "hazard_id": h.get("hazard_id"),
            "h3_index": h["h3_index"],
            "place_name": h.get("place_name"),
            "hazard_type": h.get("hazard_type"),
            "status": h.get("status"),
            "confidence": h.get("confidence"),
            "confirming_vehicles": h.get("confirming_vehicles", []),
            "expires_ts_ms": h.get("expires_ts_ms"),
        }
        for h in cache.hazards.values()
        if h.get("status") not in ("EXPIRED", "EXPIRED_UNCONFIRMED")
    ]


def get_chargers(cache: AgentStateCache) -> list[dict[str, Any]]:
    return [
        {
            "charger_id": c["charger_id"],
            "name": c["name"],
            "api_status": c.get("api_status"),
            "verified_status": c.get("verified_status"),
            "rated_kw": c.get("rated_kw"),
            "effective_kw": c.get("effective_kw"),
            "bays_occupied": c.get("bays_occupied"),
            "bays_total": c.get("bays_total"),
            "ghost_evidence_vehicles": c.get("ghost_evidence_vehicles", []),
            "wave_slots": c.get("wave_slots", []),
        }
        for c in cache.chargers.values()
    ]


TOOL_SCHEMAS: list[dict[str, Any]] = [
    {
        "type": "function",
        "function": {
            "name": "get_fleet_overview",
            "description": "Get current Mumbai EV fleet counts (needs_action, watch, on_track), watch vans, active hazards count, ghost chargers, and session totals.",
            "parameters": {"type": "object", "properties": {}, "required": []},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_van",
            "description": "Get live telemetry and manifest closure state for a specific vehicle ID such as VAN-32.",
            "parameters": {
                "type": "object",
                "properties": {"van_id": {"type": "string", "description": "Vehicle ID, e.g. VAN-32"}},
                "required": ["van_id"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_open_actions",
            "description": "Get all open (PROPOSED or APPROVED) dispatch actions sorted with urgency, summary, and if_ignored consequences.",
            "parameters": {"type": "object", "properties": {}, "required": []},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_action",
            "description": "Get full details for a specific action including its 4-stage causal_chain.",
            "parameters": {
                "type": "object",
                "properties": {"action_id": {"type": "string", "description": "Action ID, e.g. act_123456"}},
                "required": ["action_id"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_hazards",
            "description": "Get live road hazards (WATERLOGGING, POTHOLE, BRAKE_ZONE) with place names and confirming vans.",
            "parameters": {"type": "object", "properties": {}, "required": []},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_chargers",
            "description": "Get all Mumbai charging hubs with API status vs fleet-verified truth (VERIFIED, SUSPECT, GHOST, DERATED), effective_kw, and wave_slots.",
            "parameters": {"type": "object", "properties": {}, "required": []},
        },
    },
]


def execute_tool(cache: AgentStateCache, name: str, raw_args: str | dict[str, Any]) -> tuple[str, str]:
    """Execute read-only tool and return (json_str, human_trace_step)."""
    args = json.loads(raw_args) if isinstance(raw_args, str) and raw_args.strip() else (raw_args if isinstance(raw_args, dict) else {})
    if name == "get_fleet_overview":
        res = get_fleet_overview(cache)
        return json.dumps(res), f"fleet overview ({res['total_vans']} vans)"
    if name == "get_van":
        vid = str(args.get("van_id", ""))
        res = get_van(cache, vid)
        return json.dumps(res), f"checked {vid.upper()}"
    if name == "get_open_actions":
        res = get_open_actions(cache)
        return json.dumps(res), f"{len(res)} open actions"
    if name == "get_action":
        aid = str(args.get("action_id", ""))
        res = get_action(cache, aid)
        return json.dumps(res), f"action {aid}"
    if name == "get_hazards":
        res = get_hazards(cache)
        return json.dumps(res), f"{len(res)} hazards"
    if name == "get_chargers":
        res = get_chargers(cache)
        return json.dumps(res), f"{len(res)} chargers"
    return json.dumps({"error": f"Unknown tool {name}"}), f"unknown tool {name}"


def verify_evidence(cache: AgentStateCache, items: list[dict[str, Any]]) -> tuple[list[dict[str, str]], list[str]]:
    """Verify every {type, id} exists in current state; drop & flag unverified IDs."""
    verified: list[dict[str, str]] = []
    dropped: list[str] = []
    seen: set[tuple[str, str]] = set()
    for item in items or []:
        if not isinstance(item, dict):
            continue
        etype = str(item.get("type", "")).lower().strip()
        eid = str(item.get("id", "")).strip()
        if not eid:
            continue
        ok = False
        if etype == "van" and eid in cache.twins:
            ok = True
        elif etype == "charger" and eid in cache.chargers:
            ok = True
        elif etype == "action" and eid in cache.actions:
            ok = True
        elif etype == "hazard" and (
            eid in cache.hazards or any(h.get("hazard_id") == eid for h in cache.hazards.values())
        ):
            ok = True
        if ok:
            key = (etype, eid)
            if key not in seen:
                seen.add(key)
                verified.append({"type": etype, "id": eid})
        else:
            dropped.append(f"{etype}:{eid}")
    return verified, dropped


def extract_evidence_from_text(cache: AgentStateCache, text: str) -> list[dict[str, str]]:
    """Extract grounded {type, id} evidence chips from cited IDs or place/charger names."""
    norm = text.replace("\u2011", "-").replace("\u2013", "-").replace("\u2014", "-")
    candidates: list[dict[str, str]] = []
    for vid in re.findall(r"\bVAN-\d{2}\b", norm.upper()):
        candidates.append({"type": "van", "id": vid})
    for cid in re.findall(r"\bCHG-[A-Z]{3}-\d{2}\b", norm.upper()):
        candidates.append({"type": "charger", "id": cid})
    for aid in re.findall(r"\bact_[a-f0-9]+\b", norm):
        candidates.append({"type": "action", "id": aid})
    low = norm.lower()
    for c in cache.chargers.values():
        if c["name"].lower() in low:
            candidates.append({"type": "charger", "id": c["charger_id"]})
    for h in cache.hazards.values():
        pname = (h.get("place_name") or "").lower()
        if pname and pname in low:
            candidates.append({"type": "hazard", "id": h["h3_index"]})
    verified, _ = verify_evidence(cache, candidates)
    return verified
