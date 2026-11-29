"""Deterministic unit check for all 5 ION Condense stages and 5 chaos scenarios."""
import time
from pipeline import IonPipeline


def can_frame(vid: str, ts_ms: int, **over) -> dict:
    base = {
        "event_id": f"e_{vid}_{ts_ms}",
        "event_ts_ms": ts_ms,
        "city": "bengaluru",
        "vehicle_id": vid,
        "lat": 12.9716,
        "lon": 77.5946,
        "heading": 90.0,
        "speed_kmh": 34.0,
        "road_grade_pct": 1.2,
        "z_shock_g": 0.3,
        "abs_active": False,
        "harsh_brake": False,
        "soc_pct": 55.0,
        "pack_voltage_v": 356.0,
        "pack_current_a": 40.0,
        "pack_temp_c": 36.0,
        "ac_load_kw": 2.2,
        "is_charging": False,
        "charger_id": None,
    }
    base.update(over)
    return base


def main() -> None:
    p = IonPipeline()
    t0 = int(time.time() * 1000)

    # Seed chargers + surplus partner + primary job
    p.process_charger({"charger_id": "CHG-BLR-02", "city": "bengaluru", "name": "Koramangala Hub", "lat": 12.9352, "lon": 77.6245, "api_status": "AVAILABLE", "rated_kw": 60.0, "bays_total": 4, "bays_occupied": 1})
    p.process_charger({"charger_id": "CHG-BLR-03", "city": "bengaluru", "name": "Indiranagar Depot Hub", "lat": 12.9784, "lon": 77.6408, "api_status": "AVAILABLE", "rated_kw": 60.0, "bays_total": 4, "bays_occupied": 1})
    p.process_job({"vehicle_id": "VAN-07", "city": "bengaluru", "remaining_route_km": 15.0, "hub_return_km": 6.0, "stops": []})
    p.process_can(can_frame("VAN-07", t0, soc_pct=90.0))
    p.process_job({
        "vehicle_id": "VAN-14",
        "city": "bengaluru",
        "remaining_route_km": 66.0,
        "hub_return_km": 6.5,
        "stops": [{"stop_id": "STOP-408", "distance_km": 48.0}, {"stop_id": "STOP-409", "distance_km": 62.0}],
    })

    # 1. Single-car bump -> PENDING 1/3, NOT ACTIVE, then expires EXPIRED_UNCONFIRMED after 60s
    emits = p.process_can(can_frame("VAN-04", t0, z_shock_g=2.4))
    pend_docs = [d for k, _, d in emits if k == "hazards"]
    assert len(pend_docs) == 1 and pend_docs[0]["status"] == "PENDING" and pend_docs[0]["confirming_count"] == 1
    assert not any(d["status"] == "ACTIVE" for d in pend_docs), "Single car bump must not spawn ACTIVE hazard"
    exp_emits = p.process_can(can_frame("VAN-04", t0 + 61_000, z_shock_g=0.2))
    assert any(k == "hazards" and d["status"] == "EXPIRED_UNCONFIRMED" for k, _, d in exp_emits), exp_emits

    # 2. Swarm hazard (3 vans, waterlogging in Mumbai near Andheri Subway) -> PENDING 1/3 -> 2/3 -> ACTIVE
    m_lat, m_lon = 19.1197, 72.8464
    p.process_can(can_frame("VAN-21", t0 + 500, city="mumbai", lat=m_lat, lon=m_lon, speed_kmh=35.0))
    m_emits = []
    for i, vid in enumerate(("VAN-21", "VAN-29", "VAN-34")):
        m_emits.extend(p.process_can(can_frame(vid, t0 + 1000 + i * 100, city="mumbai", lat=m_lat, lon=m_lon, speed_kmh=12.0, z_shock_g=0.9, abs_active=True, harsh_brake=True)))
    m_active = [d for k, _, d in m_emits if k == "hazards" and d["status"] == "ACTIVE"]
    assert m_active and m_active[0]["hazard_type"] == "WATERLOGGING" and m_active[0]["place_name"] == "Andheri Subway", m_active

    # 2b. Bengaluru swarm hazard (3 vans) + approaching VAN-14 -> ACTIVE POTHOLE + STOP_HANDOFF_AND_CHARGE
    for vid in ("VAN-03", "VAN-11", "VAN-16"):
        emits.extend(p.process_can(can_frame(vid, t0 + 62_000, lat=12.9716, lon=77.5946, z_shock_g=2.3, abs_active=False, harsh_brake=False)))
    assert any(k == "hazards" and d["status"] == "ACTIVE" and d["hazard_type"] == "POTHOLE" for k, _, d in emits), "3-van shock must spawn ACTIVE hazard"

    emits14 = p.process_can(can_frame("VAN-14", t0 + 63_000, soc_pct=33.0))
    twin14 = next(d for k, _, d in emits14 if k == "twins")
    assert twin14["shortfall_km"] > 0 and twin14["breach_eta_min"] is not None, twin14
    assert twin14["manifest_progress"] == {"stops_done": 3, "stops_total": 5}, twin14
    acts14 = [d for k, _, d in emits14 if k == "dispatch" and d["action_type"] == "STOP_HANDOFF_AND_CHARGE"]
    assert acts14 and acts14[0]["status"] == "PROPOSED", emits14
    assert acts14[0]["urgency"] in ("CRITICAL", "HIGH") and acts14[0]["if_ignored"]["text"], acts14[0]
    aid = acts14[0]["action_id"]

    # Noise suppression: near-zero margin (-0.5 kWh) with no hazard emits 0 dispatch actions
    p.process_job({"vehicle_id": "VAN-10", "city": "bengaluru", "remaining_route_km": 46.0, "hub_return_km": 6.5, "stops": []})
    emits10 = p.process_can(can_frame("VAN-10", t0 + 63_100, lat=12.91, lon=77.67, soc_pct=37.0))
    twin10 = next(d for k, _, d in emits10 if k == "twins")
    assert -1.0 < twin10["manifest_deficit_kwh"] < 0.0 and not any(k == "dispatch" for k, _, _ in emits10), (twin10["manifest_deficit_kwh"], emits10)

    # F1 Ack -> APPROVED -> margin recovers -> RESOLVED -> 5-min cooldown suppresses repeat
    ack_emits = p.process_ack({"action_id": aid, "decision": "APPROVED", "reason": None, "decided_ts_ms": t0 + 63_500})
    assert ack_emits and ack_emits[0][2]["status"] == "APPROVED"
    p.process_job({"vehicle_id": "VAN-14", "city": "bengaluru", "remaining_route_km": 18.0, "hub_return_km": 6.5, "stops": []})
    res_emits = p.process_can(can_frame("VAN-14", t0 + 64_000, soc_pct=65.0))
    res_docs = [d for k, _, d in res_emits if k == "dispatch" and d["action_id"] == aid]
    assert res_docs and res_docs[0]["status"] == "RESOLVED" and res_docs[0]["realized_cost_avoided_inr"] > 0, res_docs
    # Drop VAN-14 SOC again within 5 min -> cooldown must block new action
    p.process_job({"vehicle_id": "VAN-14", "city": "bengaluru", "remaining_route_km": 60.0, "hub_return_km": 6.5, "stops": []})
    cool_emits = p.process_can(can_frame("VAN-14", t0 + 65_000, soc_pct=25.0))
    assert not any(k == "dispatch" and d["primary_vehicle_id"] == "VAN-14" for k, _, d in cool_emits), cool_emits

    # 3. Ghost charger (2 vans dwell 0A at CHG-BLR-03)
    for vid in ("VAN-05", "VAN-12"):
        p.process_can(can_frame(vid, t0, lat=12.9784, lon=77.6408, speed_kmh=0.0, pack_current_a=0.0))
        g_emits = p.process_can(can_frame(vid, t0 + 7000, lat=12.9784, lon=77.6408, speed_kmh=0.0, pack_current_a=0.0))
    assert any(k == "chargers_truth" and d["verified_status"] == "GHOST" for k, _, d in g_emits), g_emits

    # 3b. Afternoon cliff UNPLUG_NOW when SOC >= 68% and wave_slots >= 2
    p.process_job({"vehicle_id": "VAN-01", "city": "bengaluru", "remaining_route_km": 55.0, "hub_return_km": 6.5, "stops": []})
    p.process_job({"vehicle_id": "VAN-02", "city": "bengaluru", "remaining_route_km": 55.0, "hub_return_km": 6.5, "stops": []})
    p.process_can(can_frame("VAN-01", t0 + 1000, lat=12.9352, lon=77.6245, soc_pct=22.0))
    p.process_can(can_frame("VAN-02", t0 + 1000, lat=12.9352, lon=77.6245, soc_pct=24.0))
    p.process_charger({"charger_id": "CHG-BLR-02", "city": "bengaluru", "name": "Koramangala Hub", "lat": 12.9352, "lon": 77.6245, "api_status": "AVAILABLE", "rated_kw": 60.0, "bays_total": 4, "bays_occupied": 4})
    p.process_job({"vehicle_id": "VAN-09", "city": "bengaluru", "remaining_route_km": 18.0, "hub_return_km": 6.5, "stops": []})
    u_emits = p.process_can(can_frame("VAN-09", t0 + 2000, lat=12.9352, lon=77.6245, soc_pct=76.0, speed_kmh=0.0, is_charging=True, charger_id="CHG-BLR-02"))
    assert any(k == "dispatch" and d["action_type"] == "UNPLUG_NOW" for k, _, d in u_emits), u_emits

    # 4. Corrupt CAN & tunnel backfill -> DLQ
    dlq1 = p.process_can(can_frame("VAN-04", t0 + 65_000, soc_pct=144.0))
    dlq2 = p.process_can(can_frame("VAN-04", t0 - 30_000))
    dlq3 = p.process_can(can_frame("VAN-04", t0 + 66_000, lat=15.0))
    assert dlq1[0][2]["reject_reason"] == "PHYSICS_OOB"
    assert dlq2[0][2]["reject_reason"] == "LATE_TUNNEL_BACKFILL"
    assert dlq3[0][2]["reject_reason"] == "GPS_TELEPORT"
    assert "event_ts_ms" in dlq2[0][2]
    assert "stage_timings" in emits14[0][2]
    assert "gatekeeper" in emits14[0][2]["stage_timings"]
    print("All 5 ION Condense pipeline stages OK.")


if __name__ == "__main__":
    main()
