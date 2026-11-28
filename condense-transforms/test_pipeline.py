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

    # 1. Single-car bump -> 0 hazards
    emits = p.process_can(can_frame("VAN-04", t0, z_shock_g=2.4))
    assert not any(k == "hazards" for k, _, _ in emits), "Single car bump must not spawn hazard"

    # 2. Swarm hazard (3 vans) + approaching VAN-14 -> hazard + STOP_HANDOFF_AND_CHARGE
    for vid in ("VAN-03", "VAN-11", "VAN-16"):
        emits.extend(p.process_can(can_frame(vid, t0 + 1000, lat=12.9716, lon=77.5946, z_shock_g=2.1, abs_active=True, harsh_brake=True)))
    assert any(k == "hazards" and d["status"] == "ACTIVE" for k, _, d in emits), "3-van shock must spawn ACTIVE hazard"

    emits14 = p.process_can(can_frame("VAN-14", t0 + 2000, soc_pct=33.0))
    assert any(k == "dispatch" and d["action_type"] == "STOP_HANDOFF_AND_CHARGE" for k, _, d in emits14), emits14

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
    dlq1 = p.process_can(can_frame("VAN-04", t0 + 3000, soc_pct=144.0))
    dlq2 = p.process_can(can_frame("VAN-04", t0 - 90_000))
    dlq3 = p.process_can(can_frame("VAN-04", t0 + 4000, lat=15.0))
    assert dlq1[0][2]["reject_reason"] == "PHYSICS_OOB"
    assert dlq2[0][2]["reject_reason"] == "LATE_TUNNEL_BACKFILL"
    assert dlq3[0][2]["reject_reason"] == "GPS_TELEPORT"
    assert "event_ts_ms" in dlq2[0][2]
    assert "stage_timings" in emits14[0][2]
    assert "gatekeeper" in emits14[0][2]["stage_timings"]
    print("All 5 ION Condense pipeline stages OK.")


if __name__ == "__main__":
    main()
