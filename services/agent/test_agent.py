"""Unit & policy tests for ION Agent service (router fallback, breaker, grounding, autopilot policy)."""
import asyncio
import time
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))

from router import BACKUP_MODEL, PRIMARY_MODEL, GroqRouter
from rules import enforce_autopilot_policy, rules_briefing, rules_draft
from state_cache import AgentStateCache
from tools import verify_evidence


def test_evidence_and_policy() -> None:
    cache = AgentStateCache()
    cache.ingest_snapshot({
        "twins": [
            {"vehicle_id": "VAN-32", "city": "mumbai", "soc_pct": 33.0, "soh_pct": 91.0, "usable_kwh": 12.0, "naive_range_km": 83.0, "effective_range_km": 50.0, "live_wh_per_km": 240.0, "drain_breakdown_wh_km": {}, "remaining_route_km": 74.0, "detour_km": 8.0, "manifest_deficit_kwh": -7.1, "shortfall_km": 30.0, "breach_eta_min": 34.0, "stops_at_risk": ["STOP-324", "STOP-325"], "status": "DEFICIT_RISK"},
        ],
        "hazards": [
            {"hazard_id": "haz_1", "h3_index": "89608b1234fffff", "place_name": "Andheri Subway", "hazard_type": "WATERLOGGING", "status": "ACTIVE", "confirming_vehicles": ["VAN-21", "VAN-29", "VAN-34"]},
        ],
        "chargers": [
            {"charger_id": "CHG-MUM-01", "name": "BKC G-Block Hub", "verified_status": "VERIFIED", "effective_kw": 60.0},
            {"charger_id": "CHG-MUM-02", "name": "Andheri West Hub", "verified_status": "GHOST", "effective_kw": 0.0},
        ],
        "actions": [
            {
                "action_id": "act_demo1",
                "status": "PROPOSED",
                "urgency": "CRITICAL",
                "action_type": "STOP_HANDOFF_AND_CHARGE",
                "primary_vehicle_id": "VAN-32",
                "partner_vehicle_id": "VAN-25",
                "target_charger_id": "CHG-MUM-01",
                "transferred_stops": ["STOP-324", "STOP-325"],
                "est_cost_avoided_inr": 1450,
                "if_ignored": {"text": "VAN-32 strands ~7 km short in ~34 min; 2 stops miss SLA (≈ ₹1,450).", "est_loss_inr": 1450},
                "summary": "Handoff 2 stops to VAN-25; splash charge at BKC G-Block Hub",
            }
        ],
    })

    # Grounding drops fake IDs
    ev, dropped = verify_evidence(cache, [
        {"type": "van", "id": "VAN-32"},
        {"type": "van", "id": "VAN-999"},
        {"type": "charger", "id": "CHG-FAKE"},
    ])
    assert ev == [{"type": "van", "id": "VAN-32"}], ev
    assert set(dropped) == {"van:VAN-999", "charger:CHG-FAKE"}, dropped

    # Autopilot policy: STOP_HANDOFF_AND_CHARGE must ESCALATE even if LLM says AUTO_APPROVE
    p1 = enforce_autopilot_policy(cache.actions["act_demo1"], cache.chargers, "AUTO_APPROVE", "looks fine")
    assert p1["decision"] == "ESCALATE", p1

    # ADVISORY with <= 2000 INR and no handoff -> AUTO_APPROVE
    adv = {"action_id": "act_adv", "action_type": "ADVISORY", "est_cost_avoided_inr": 450, "target_charger_id": "CHG-MUM-01", "transferred_stops": []}
    p2 = enforce_autopilot_policy(adv, cache.chargers)
    assert p2["decision"] == "AUTO_APPROVE", p2

    # PARTIAL_CHARGE to GHOST charger -> ESCALATE
    ghost_act = {"action_id": "act_g", "action_type": "PARTIAL_CHARGE", "est_cost_avoided_inr": 900, "target_charger_id": "CHG-MUM-02", "transferred_stops": []}
    p3 = enforce_autopilot_policy(ghost_act, cache.chargers, "AUTO_APPROVE", "charge")
    assert p3["decision"] == "ESCALATE", p3

    # Rules fallback briefing & Marathi draft
    br = rules_briefing(cache.snapshot_dict())
    assert br["tone"] == "ACTION" and br["model_chip"] == "RULES · LLM offline", br
    dr = rules_draft(cache.actions["act_demo1"], cache.twins["VAN-32"], cache.chargers["CHG-MUM-01"], "mr")
    assert "follow only if safe" in dr["driver_message"].lower() and len(dr["customer_notices"]) == 2, dr


def test_router_breaker() -> None:
    r = GroqRouter()
    r.api_key = "test"
    r.client = object()  # type: ignore[assignment]
    models, _ = r._model_order()
    assert models == [PRIMARY_MODEL, BACKUP_MODEL]

    r.force_primary_fail = True
    models_ff, reason = r._model_order()
    assert models_ff == [BACKUP_MODEL] and "FORCE_PRIMARY_FAIL" in (reason or ""), (models_ff, reason)

    r.force_primary_fail = False
    for _ in range(3):
        r._note_primary_failure()
    models_cb, reason_cb = r._model_order()
    assert models_cb == [BACKUP_MODEL] and "circuit breaker" in (reason_cb or ""), (models_cb, reason_cb)
    assert r.circuit_open_until > time.time()


if __name__ == "__main__":
    test_evidence_and_policy()
    test_router_breaker()
    print("ION Agent unit & policy tests OK.")
