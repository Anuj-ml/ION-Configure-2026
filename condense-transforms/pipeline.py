"""ION 5-stage stateful streaming pipeline (executed inside Condense)."""
import json
import math
import os
import time
import uuid
from pathlib import Path
from typing import Any

import h3

_PLACES_PATH = Path(__file__).resolve().parent / "places.json"
PLACES_DB: dict[str, Any] = json.loads(_PLACES_PATH.read_text(encoding="utf-8")) if _PLACES_PATH.exists() else {}

REQUIRED_CAN_KEYS = (
    "event_id",
    "event_ts_ms",
    "city",
    "vehicle_id",
    "lat",
    "lon",
    "heading",
    "speed_kmh",
    "road_grade_pct",
    "z_shock_g",
    "abs_active",
    "harsh_brake",
    "soc_pct",
    "pack_voltage_v",
    "pack_current_a",
    "pack_temp_c",
    "ac_load_kw",
    "is_charging",
)

GHOST_DWELL_MS = int(os.getenv("GHOST_DWELL_MS", "6000"))
DERATE_MS = int(os.getenv("DERATE_MS", "8000"))
DISPATCH_COOLDOWN_MS = int(os.getenv("DISPATCH_COOLDOWN_MS", "10000"))
POST_CLOSE_COOLDOWN_MS = int(os.getenv("POST_CLOSE_COOLDOWN_MS", "300000"))


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def resolve_place_name(city: str, lat: float, lon: float) -> str:
    city_data = PLACES_DB.get(city, {})
    best_name: str | None = None
    best_dist = 1.5
    for lm in city_data.get("landmarks", []):
        d = haversine_km(lat, lon, float(lm["lat"]), float(lm["lon"]))
        if d <= best_dist:
            best_dist = d
            best_name = str(lm["name"])
    if best_name:
        return best_name
    road = city_data.get("fallback_road", "Corridor Road")
    return f"Near {road}"


def classify_hazard(observations: list[dict[str, Any]]) -> str:
    if not observations:
        return "POTHOLE"
    max_z = max(float(o.get("z_shock_g", 0.0)) for o in observations)
    any_abs = any(bool(o.get("abs_active")) for o in observations)
    any_brake = any(bool(o.get("harsh_brake")) for o in observations)
    max_drop = max(float(o.get("speed_drop_pct", 0.0)) for o in observations)
    min_spd = min(float(o.get("speed_kmh", 35.0)) for o in observations)

    if any_abs and (max_drop >= 0.30 or min_spd <= 20.0) and max_z < 1.8:
        return "WATERLOGGING"
    if any_brake and not any_abs and max_z < 1.5:
        return "BRAKE_ZONE"
    if max_z >= 1.8:
        return "POTHOLE"
    if any_abs:
        return "WATERLOGGING"
    return "BRAKE_ZONE" if any_brake else "POTHOLE"


class IonPipeline:
    """Self-contained 5-stage Condense stream processor."""

    def __init__(self) -> None:
        self.max_ts_by_vid: dict[str, int] = {}
        self.last_valid_by_vid: dict[str, dict[str, Any]] = {}
        self.aggression_hist: dict[str, list[tuple[int, float]]] = {}
        self.speed_hist: dict[str, list[tuple[int, float]]] = {}
        self.jobs_by_vid: dict[str, dict[str, Any]] = {}
        self.twins_by_vid: dict[str, dict[str, Any]] = {}

        # Stage 2: H3 hazard consensus
        self.shock_window: dict[str, dict[str, dict[str, Any]]] = {}  # h3 -> {vid: obs}
        self.hazards: dict[str, dict[str, Any]] = {}  # h3 -> hazard_doc
        self.clear_streaks: dict[str, int] = {}

        # Stage 4: Charger truth & wave schedule
        self.chargers_api: dict[str, dict[str, Any]] = {}
        self.chargers_truth: dict[str, dict[str, Any]] = {}
        self.dwell_tracker: dict[tuple[str, str], dict[str, Any]] = {}  # (chg_id, vid) -> state
        self.ghost_evidence: dict[str, set[str]] = {}  # chg_id -> {vid}
        self.derate_tracker: dict[str, dict[str, Any]] = {}  # chg_id -> state

        # Stage 5: Dispatch lifecycle, cooldowns & session totals
        self.last_dispatch_ms: dict[str, int] = {}
        self.last_closed_ms: dict[str, int] = {}
        self.last_unplug_ms: dict[str, int] = {}
        self.actions_by_id: dict[str, dict[str, Any]] = {}
        self.session_totals: dict[str, int] = {
            "actions": 0,
            "realized_inr": 0,
            "cost_of_inaction_inr": 0,
            "sla_min_saved": 0,
            "wasted_trips_avoided": 0,
        }

    def process_ack(self, ack: dict[str, Any]) -> list[tuple[str, str, dict[str, Any]]]:
        aid = ack.get("action_id")
        if not aid or aid not in self.actions_by_id:
            return []
        act = self.actions_by_id[aid]
        if act["status"] != "PROPOSED":
            return []
        decision = str(ack.get("decision") or "").upper()
        decided_ts = int(ack.get("decided_ts_ms") or time.time() * 1000)
        act["decided_by"] = ack.get("decided_by") or "dispatcher"
        if decision == "APPROVED":
            act["status"] = "APPROVED"
            act["decided_ts_ms"] = decided_ts
            if ack.get("reason"):
                act["decision_reason"] = ack["reason"]
            self.session_totals["actions"] += 1
        elif decision == "OVERRIDDEN":
            act["status"] = "OVERRIDDEN"
            act["override_reason"] = ack.get("reason") or "Other"
            act["decided_ts_ms"] = decided_ts
            self.last_closed_ms[act["primary_vehicle_id"]] = decided_ts
        else:
            return []
        act["session_totals"] = dict(self.session_totals)
        return [("dispatch", aid, dict(act))]

    def process_job(self, job: dict[str, Any]) -> None:
        vid = job.get("vehicle_id")
        if vid:
            self.jobs_by_vid[vid] = job

    def process_charger(self, chg: dict[str, Any]) -> list[tuple[str, str, dict[str, Any]]]:
        cid = chg.get("charger_id")
        if not cid:
            return []
        t_in = time.time() * 1000.0
        ns0 = time.perf_counter_ns()
        if "h3_index" not in chg:
            chg["h3_index"] = h3.latlng_to_cell(chg["lat"], chg["lon"], 9)
        self.chargers_api[cid] = chg
        truth = self._build_charger_truth(cid)
        s4_ms = round((time.perf_counter_ns() - ns0) / 1_000_000.0, 3)
        truth["stage_timings"] = {
            "charger": {"ts_in_ms": round(t_in, 3), "ts_out_ms": round(t_in + s4_ms, 3), "transform_ms": s4_ms}
        }
        self.chargers_truth[cid] = truth
        return [("chargers_truth", cid, truth)]

    def process_can(self, evt: dict[str, Any]) -> list[tuple[str, str, dict[str, Any]]]:
        out: list[tuple[str, str, dict[str, Any]]] = []
        t_in_1 = time.time() * 1000.0
        ns0 = time.perf_counter_ns()

        # --- Stage 1: Gatekeeper, DLQ & 15s Watermark ---
        reject = self._validate_can(evt)
        ns1 = time.perf_counter_ns()
        t_out_1 = t_in_1 + (ns1 - ns0) / 1_000_000.0
        if reject is not None:
            vid = str(evt.get("vehicle_id") or "UNKNOWN")
            try:
                evt_ts = int(evt.get("event_ts_ms"))
            except (TypeError, ValueError):
                evt_ts = int(t_out_1)
            dlq_doc = {
                "dlq_id": f"dlq_{uuid.uuid4().hex[:8]}",
                "event_ts_ms": evt_ts,
                "rejected_ts_ms": int(t_out_1),
                "vehicle_id": vid,
                "city": evt.get("city", "bengaluru"),
                "reject_reason": reject,
                "stage_timings": {
                    "gatekeeper": {
                        "ts_in_ms": round(t_in_1, 3),
                        "ts_out_ms": round(t_out_1, 3),
                        "transform_ms": round((ns1 - ns0) / 1_000_000.0, 3),
                    }
                },
                "raw": evt,
            }
            out.append(("dlq", vid, dlq_doc))
            return out

        vid = evt["vehicle_id"]
        city = evt["city"]
        ts_ms = int(evt["event_ts_ms"])
        self.max_ts_by_vid[vid] = max(self.max_ts_by_vid.get(vid, ts_ms), ts_ms)
        prev = self.last_valid_by_vid.get(vid)

        # --- Stage 2: H3 Swarm Hazard Consensus ---
        t_in_2 = time.time() * 1000.0
        ns2 = time.perf_counter_ns()
        cell = h3.latlng_to_cell(evt["lat"], evt["lon"], 9)
        spd_now = float(evt["speed_kmh"])
        prev_spd = float(prev["speed_kmh"]) if prev is not None else max(32.0, spd_now)
        spd_drop_pct = max(0.0, (prev_spd - spd_now) / max(prev_spd, 1.0))
        is_anomaly = float(evt["z_shock_g"]) >= 1.8 or bool(evt["abs_active"]) or bool(evt["harsh_brake"])
        emit_hazard: dict[str, Any] | None = None
        new_active_hazard = False

        if is_anomaly:
            win = self.shock_window.setdefault(cell, {})
            prev_count = len(win)
            win[vid] = {
                "ts_ms": ts_ms,
                "z_shock_g": float(evt["z_shock_g"]),
                "abs_active": bool(evt["abs_active"]),
                "harsh_brake": bool(evt["harsh_brake"]),
                "speed_kmh": spd_now,
                "speed_drop_pct": round(spd_drop_pct, 2),
            }
            win = {k: v for k, v in win.items() if ts_ms - int(v["ts_ms"]) <= 60_000}
            self.shock_window[cell] = win
            self.clear_streaks[cell] = 0
            count = len(win)
            existing = self.hazards.get(cell)
            obs_list = list(win.values())
            evidence = [
                {
                    "vehicle_id": k,
                    "ts_ms": int(v["ts_ms"]),
                    "z_shock_g": round(float(v["z_shock_g"]), 2),
                    "abs_active": bool(v["abs_active"]),
                }
                for k, v in sorted(win.items(), key=lambda kv: kv[1]["ts_ms"])
            ]
            h_lat, h_lon = h3.cell_to_latlng(cell)
            place = existing["place_name"] if existing and existing.get("place_name") else resolve_place_name(city, h_lat, h_lon)
            h_type = classify_hazard(obs_list)

            if count >= 3:
                if existing is None or existing["status"] != "ACTIVE":
                    haz = {
                        "hazard_id": f"haz_{cell[:8]}",
                        "h3_index": cell,
                        "city": city,
                        "hazard_type": h_type,
                        "place_name": place,
                        "confidence": 1.0,
                        "confirming_count": count,
                        "evidence": evidence,
                        "clear_passes": 0,
                        "severity": round(min(0.98, 0.72 + 0.04 * count), 2),
                        "confirming_vehicles": sorted(win.keys()),
                        "spawned_ts_ms": existing["spawned_ts_ms"] if existing else ts_ms,
                        "expires_ts_ms": ts_ms + 180_000,
                        "status": "ACTIVE",
                    }
                    self.hazards[cell] = haz
                    emit_hazard = haz
                    new_active_hazard = True
                else:
                    existing["confirming_vehicles"] = sorted(set(existing["confirming_vehicles"]) | set(win.keys()))
                    existing["confirming_count"] = max(int(existing.get("confirming_count", 3)), count)
                    existing["evidence"] = evidence
                    existing["hazard_type"] = h_type
                    existing["expires_ts_ms"] = ts_ms + 180_000
                    if count != prev_count:
                        emit_hazard = dict(existing)
            elif count != prev_count or existing is None:
                first_ts = min(int(v["ts_ms"]) for v in obs_list)
                haz = {
                    "hazard_id": f"haz_{cell[:8]}",
                    "h3_index": cell,
                    "city": city,
                    "hazard_type": h_type,
                    "place_name": place,
                    "confidence": round(count / 3.0, 2),
                    "confirming_count": count,
                    "evidence": evidence,
                    "clear_passes": 0,
                    "severity": round(0.3 + 0.2 * count, 2),
                    "confirming_vehicles": sorted(win.keys()),
                    "spawned_ts_ms": existing["spawned_ts_ms"] if existing else first_ts,
                    "expires_ts_ms": first_ts + 60_000,
                    "status": "PENDING",
                }
                self.hazards[cell] = haz
                emit_hazard = haz
        elif cell in self.hazards and self.hazards[cell]["status"] == "ACTIVE":
            if float(evt["z_shock_g"]) < 0.7 and spd_now > 25.0:
                self.clear_streaks[cell] = self.clear_streaks.get(cell, 0) + 1
                haz = self.hazards[cell]
                haz["clear_passes"] = self.clear_streaks[cell]
                haz["expires_ts_ms"] = max(ts_ms + 10_000, int(haz["expires_ts_ms"]) - 25_000)
                if self.clear_streaks[cell] >= 4:
                    haz["status"] = "CLEARING"
                    haz["expires_ts_ms"] = min(int(haz["expires_ts_ms"]), ts_ms + 15_000)
                out.append(("hazards", cell, dict(haz)))
            else:
                self.clear_streaks[cell] = 0

        # Expire stale hazards (PENDING -> EXPIRED_UNCONFIRMED after 60s, ACTIVE/CLEARING -> EXPIRED)
        for h_cell, haz in list(self.hazards.items()):
            if haz["status"] == "PENDING" and ts_ms >= haz["expires_ts_ms"]:
                haz["status"] = "EXPIRED_UNCONFIRMED"
                self.shock_window.pop(h_cell, None)
                out.append(("hazards", h_cell, dict(haz)))
            elif haz["status"] in ("ACTIVE", "CLEARING") and ts_ms >= haz["expires_ts_ms"]:
                haz["status"] = "EXPIRED"
                self.shock_window.pop(h_cell, None)
                out.append(("hazards", h_cell, dict(haz)))
        ns2_end = time.perf_counter_ns()
        s2_ms = round((ns2_end - ns2) / 1_000_000.0, 3)
        t_out_2 = t_in_2 + s2_ms

        # --- Stage 3: Vehicle Energy Twin & Manifest Closure ---
        t_in_3 = time.time() * 1000.0
        ns3 = time.perf_counter_ns()
        twin = self._compute_twin(evt, prev, city, ts_ms)
        self.twins_by_vid[vid] = twin
        self.last_valid_by_vid[vid] = evt
        ns3_end = time.perf_counter_ns()
        s3_ms = round((ns3_end - ns3) / 1_000_000.0, 3)
        t_out_3 = t_in_3 + s3_ms

        # --- Stage 4: Passive Charger Truth & Wave Deconflicter ---
        t_in_4 = time.time() * 1000.0
        ns4 = time.perf_counter_ns()
        flipped_chargers, unplug_candidates = self._update_charger_truth(evt, ts_ms)
        ns4_end = time.perf_counter_ns()
        s4_ms = round((ns4_end - ns4) / 1_000_000.0, 3)
        t_out_4 = t_in_4 + s4_ms

        s1_ms = round((ns1 - ns0) / 1_000_000.0, 3)
        base_timings = {
            "gatekeeper": {"ts_in_ms": round(t_in_1, 3), "ts_out_ms": round(t_out_1, 3), "transform_ms": s1_ms},
            "swarm": {"ts_in_ms": round(t_in_2, 3), "ts_out_ms": round(t_out_2, 3), "transform_ms": s2_ms},
            "twin": {"ts_in_ms": round(t_in_3, 3), "ts_out_ms": round(t_out_3, 3), "transform_ms": s3_ms},
            "charger": {"ts_in_ms": round(t_in_4, 3), "ts_out_ms": round(t_out_4, 3), "transform_ms": s4_ms},
        }
        if emit_hazard is not None:
            emit_hazard["stage_timings"] = {k: base_timings[k] for k in ("gatekeeper", "swarm")}
            out.append(("hazards", cell, dict(emit_hazard)))
        twin["stage_timings"] = {k: base_timings[k] for k in ("gatekeeper", "twin")}
        out.append(("twins", vid, twin))
        for cid in flipped_chargers:
            truth = self._build_charger_truth(cid)
            truth["stage_timings"] = {k: base_timings[k] for k in ("gatekeeper", "charger")}
            self.chargers_truth[cid] = truth
            out.append(("chargers_truth", cid, truth))

        # --- Stage 5: Multi-Stream Decision Join ---
        t_in_5 = time.time() * 1000.0
        ns5 = time.perf_counter_ns()
        for lc_act in self._sweep_action_lifecycle(twin, ts_ms):
            out.append(("dispatch", lc_act["action_id"], lc_act))

        targets = [twin]
        if new_active_hazard or flipped_chargers:
            for other in self.twins_by_vid.values():
                if other["city"] == city and other["vehicle_id"] != vid and (float(other["manifest_deficit_kwh"]) <= -1.0 or bool(other.get("hazard_ahead"))):
                    targets.append(other)
        for target in targets:
            actions = self._evaluate_dispatch(
                twin=target,
                force_trigger=bool(new_active_hazard or flipped_chargers),
                flipped_chargers=flipped_chargers,
                unplug_candidates=unplug_candidates if target is twin else [],
                ts_ms=ts_ms,
                latencies=(s1_ms, s2_ms, s3_ms, s4_ms, ns5),
                base_timings=base_timings,
                t_in_5=t_in_5,
            )
            for act in actions:
                out.append(("dispatch", act["action_id"], act))

        return out

    def _validate_can(self, evt: dict[str, Any]) -> str | None:
        if any(k not in evt or evt[k] is None for k in REQUIRED_CAN_KEYS):
            return "BAD_SCHEMA"
        try:
            soc = float(evt["soc_pct"])
            temp = float(evt["pack_temp_c"])
            spd = float(evt["speed_kmh"])
            lat = float(evt["lat"])
            lon = float(evt["lon"])
            ts_ms = int(evt["event_ts_ms"])
        except (TypeError, ValueError):
            return "BAD_SCHEMA"

        if soc < 0 or soc > 100 or temp < -20 or temp > 95 or spd < 0 or spd > 160:
            return "PHYSICS_OOB"

        vid = str(evt["vehicle_id"])
        max_ts = self.max_ts_by_vid.get(vid)
        if max_ts is not None and ts_ms < max_ts - 15_000:
            return "LATE_TUNNEL_BACKFILL"

        prev = self.last_valid_by_vid.get(vid)
        if prev is not None and ts_ms >= int(prev["event_ts_ms"]):
            d_km = haversine_km(float(prev["lat"]), float(prev["lon"]), lat, lon)
            dt_h = max((ts_ms - int(prev["event_ts_ms"])) / 3_600_000.0, 1e-4)
            # ponytail: 15 km floor avoids flagging intra-corridor chaos repositioning while catching real GPS teleports
            if d_km > 15.0 and (d_km / dt_h) > 180.0:
                return "GPS_TELEPORT"
        return None

    def _compute_twin(
        self, evt: dict[str, Any], prev: dict[str, Any] | None, city: str, ts_ms: int
    ) -> dict[str, Any]:
        vid = evt["vehicle_id"]
        inst_aggr = 0.22
        if evt["harsh_brake"] or evt["abs_active"]:
            inst_aggr = 0.92
        elif abs(float(evt["pack_current_a"])) > 55.0:
            inst_aggr = 0.72
        elif float(evt["speed_kmh"]) > 38.0:
            inst_aggr = 0.45

        hist = self.aggression_hist.setdefault(vid, [])
        hist.append((ts_ms, inst_aggr))
        hist = [(t, a) for t, a in hist if ts_ms - t <= 120_000]
        self.aggression_hist[vid] = hist
        rolling_aggr = round(sum(a for _, a in hist) / len(hist), 2)

        imp_mohm = self.twins_by_vid.get(vid, {}).get("impedance_proxy_mohm", 112.0)
        if prev is not None:
            di = abs(float(evt["pack_current_a"]) - float(prev["pack_current_a"]))
            if di > 15.0:
                dv = abs(float(evt["pack_voltage_v"]) - float(prev["pack_voltage_v"]))
                imp_mohm = round(max(65.0, min(220.0, (dv / di) * 1000.0)), 1)

        soh = round(max(82.0, min(97.0, 96.0 - (imp_mohm - 80.0) * 0.14)), 1)
        soc = float(evt["soc_pct"])
        usable_kwh = round(40.0 * (soh / 100.0) * (soc / 100.0), 2)

        base_drive = 140.0
        spd = float(evt["speed_kmh"])
        shist = self.speed_hist.setdefault(vid, [])
        if spd > 1.0:
            shist.append((ts_ms, spd))
        shist = [(t, s) for t, s in shist if ts_ms - t <= 120_000]
        self.speed_hist[vid] = shist
        avg_spd = sum(s for _, s in shist) / len(shist) if shist else max(spd, 24.0)

        ac_thermal = round((float(evt["ac_load_kw"]) * 1000.0) / max(spd, 12.0), 1)
        traffic_grade = round(max(0.0, float(evt["road_grade_pct"])) * 14.0 + (25.0 if spd < 18.0 else 0.0), 1)
        driver_aggression = round(rolling_aggr * 48.0, 1)
        live_wh_km = round(base_drive + ac_thermal + traffic_grade + driver_aggression, 1)

        naive_range_km = round((usable_kwh * 1000.0) / 145.0, 1)
        effective_range_km = round((usable_kwh * 1000.0) / live_wh_km, 1)

        job = self.jobs_by_vid.get(vid, {})
        rem_km = float(job.get("remaining_route_km", 24.0))
        hub_ret_km = float(job.get("hub_return_km", 6.5))
        stops = job.get("stops", [])
        next_hexes = set(job.get("next_hexes") or [])

        # Detour penalty if an ACTIVE hazard is on next 5 route hexes (or within 2.5km fallback)
        detour_km = 0.0
        hazard_ahead = False
        for haz in self.hazards.values():
            if haz["city"] == city and haz["status"] == "ACTIVE":
                if next_hexes:
                    if haz["h3_index"] in next_hexes:
                        detour_km = 8.0
                        hazard_ahead = True
                        break
                else:
                    h_lat, h_lon = h3.cell_to_latlng(haz["h3_index"])
                    if haversine_km(evt["lat"], evt["lon"], h_lat, h_lon) <= 3.0:
                        detour_km = 8.0
                        hazard_ahead = True
                        break

        rem_with_detour = rem_km + detour_km
        required_kwh = ((rem_with_detour * live_wh_km) / 1000.0) + 3.2
        deficit = round(usable_kwh - required_kwh, 2)
        shortfall_km = round(max(0.0, rem_with_detour + hub_ret_km - effective_range_km), 1)
        breach_eta_min = (
            round(max(0.0, ((effective_range_km - hub_ret_km) / max(avg_spd, 12.0)) * 60.0), 1)
            if deficit < 0
            else None
        )
        stops_total = int(job.get("stops_total") or max(len(stops), 5))
        stops_done = int(job.get("stops_done") if job.get("stops_done") is not None else max(0, stops_total - len(stops)))

        stops_at_risk = []
        if deficit < 0 and stops:
            reachable = max(0.0, effective_range_km - hub_ret_km - detour_km)
            stops_at_risk = [s["stop_id"] for s in stops if float(s["distance_km"]) > reachable]
            if not stops_at_risk and deficit <= -2.0:
                stops_at_risk = [s["stop_id"] for s in stops[-2:]]

        status = "CHARGING" if evt["is_charging"] else ("DEFICIT_RISK" if deficit < 0 else "NOMINAL")
        return {
            "vehicle_id": vid,
            "city": city,
            "event_ts_ms": ts_ms,
            "lat": evt["lat"],
            "lon": evt["lon"],
            "heading": evt["heading"],
            "speed_kmh": spd,
            "avg_speed_kmh": round(avg_spd, 1),
            "soc_pct": soc,
            "soh_pct": soh,
            "usable_kwh": usable_kwh,
            "naive_range_km": naive_range_km,
            "effective_range_km": effective_range_km,
            "live_wh_per_km": live_wh_km,
            "drain_breakdown_wh_km": {
                "base_drive": base_drive,
                "ac_thermal": ac_thermal,
                "traffic_grade": traffic_grade,
                "driver_aggression": driver_aggression,
            },
            "driver_aggression_score": rolling_aggr,
            "pack_temp_c": float(evt["pack_temp_c"]),
            "impedance_proxy_mohm": imp_mohm,
            "remaining_route_km": round(rem_with_detour, 1),
            "detour_km": detour_km,
            "hazard_ahead": hazard_ahead,
            "manifest_deficit_kwh": deficit,
            "shortfall_km": shortfall_km,
            "breach_eta_min": breach_eta_min,
            "manifest_progress": {"stops_done": stops_done, "stops_total": stops_total},
            "stops_at_risk": stops_at_risk,
            "is_charging": bool(evt["is_charging"]),
            "charger_id": evt.get("charger_id"),
            "status": status,
        }

    def _update_charger_truth(self, evt: dict[str, Any], ts_ms: int) -> tuple[set[str], list[tuple[str, str]]]:
        flipped: set[str] = set()
        unplugs: list[tuple[str, str]] = []
        vid = evt["vehicle_id"]
        city = evt["city"]
        cell = h3.latlng_to_cell(evt["lat"], evt["lon"], 9)

        for cid, chg in self.chargers_api.items():
            if chg["city"] != city:
                continue
            near = cell == chg["h3_index"] or haversine_km(evt["lat"], evt["lon"], chg["lat"], chg["lon"]) <= 0.25

            # Ghost Bay Detection
            key = (cid, vid)
            if near and chg.get("api_status") == "AVAILABLE" and float(evt["speed_kmh"]) < 2.0 and not evt["is_charging"] and abs(float(evt["pack_current_a"])) < 1.0:
                tr = self.dwell_tracker.get(key)
                if tr is None:
                    self.dwell_tracker[key] = {"start_ms": ts_ms, "start_soc": float(evt["soc_pct"])}
                else:
                    dwell_ms = ts_ms - tr["start_ms"]
                    delta_soc = abs(float(evt["soc_pct"]) - tr["start_soc"])
                    if dwell_ms >= GHOST_DWELL_MS and delta_soc <= 0.2:
                        ev_set = self.ghost_evidence.setdefault(cid, set())
                        if vid not in ev_set:
                            ev_set.add(vid)
                            flipped.add(cid)
            else:
                self.dwell_tracker.pop(key, None)

            # Silent Derating Detection & Unplug check
            if evt["is_charging"] and evt.get("charger_id") == cid:
                if float(evt["soc_pct"]) < 70.0:
                    actual_kw = abs(float(evt["pack_voltage_v"]) * float(evt["pack_current_a"])) / 1000.0
                    if actual_kw < 0.65 * float(chg["rated_kw"]):
                        dt = self.derate_tracker.setdefault(cid, {"start_ms": ts_ms, "kw": actual_kw})
                        dt["kw"] = actual_kw
                        if ts_ms - dt["start_ms"] >= DERATE_MS:
                            flipped.add(cid)
                    else:
                        self.derate_tracker.pop(cid, None)

                # Unplug check if queue pressure exists
                twin = self.twins_by_vid.get(vid, {})
                deficit = float(twin.get("manifest_deficit_kwh", 0.0))
                if float(evt["soc_pct"]) >= 68.0 and deficit >= 0.0:
                    unplugs.append((cid, vid))

        return flipped, unplugs

    def _build_charger_truth(self, cid: str) -> dict[str, Any]:
        chg = self.chargers_api[cid]
        city = chg["city"]
        evidence = sorted(self.ghost_evidence.get(cid, set()))
        rated_kw = float(chg["rated_kw"])

        if len(evidence) >= 2:
            verified = "GHOST"
            eff_kw = 0.0
        elif len(evidence) == 1:
            verified = "SUSPECT"
            eff_kw = rated_kw
        elif cid in self.derate_tracker and (time.time() * 1000 - self.derate_tracker[cid]["start_ms"] >= 0):
            verified = "DERATED"
            eff_kw = round(self.derate_tracker[cid]["kw"], 1)
        else:
            verified = "VERIFIED"
            eff_kw = rated_kw

        # 60-min Charge-Wave Deconflicter slots for verified chargers in city
        wave_slots: list[dict[str, Any]] = []
        if verified != "GHOST" and eff_kw > 0:
            candidates = [
                t for t in self.twins_by_vid.values()
                if t["city"] == city and (t["manifest_deficit_kwh"] < 0 or t["soc_pct"] < 35.0 or (t["is_charging"] and t["charger_id"] == cid))
            ]
            # Assign each low-SOC van deterministically to nearest non-ghost hub to avoid duplicating across all hubs
            verified_hubs = [
                c for c_id, c in self.chargers_api.items()
                if c["city"] == city and len(self.ghost_evidence.get(c_id, set())) < 2
            ]
            bays_total = int(chg["bays_total"])
            bay_free_at = [0] * bays_total
            for t in sorted(candidates, key=lambda x: x["soc_pct"]):
                if t["is_charging"] and t["charger_id"] == cid:
                    target_soc = min(80, max(55, int(t["soc_pct"] - 10)))
                    wave_slots.append({
                        "vehicle_id": t["vehicle_id"],
                        "bay": 1,
                        "eta_min": 0,
                        "charge_duration_min": 4,
                        "start_soc_pct": round(t["soc_pct"]),
                        "target_soc_pct": target_soc,
                        "kwh_needed": 0.0,
                        "status": "UNPLUG_NOW" if t["soc_pct"] >= 68.0 else "CHARGING",
                    })
                    continue

                if verified_hubs:
                    nearest = min(verified_hubs, key=lambda c: haversine_km(t["lat"], t["lon"], c["lat"], c["lon"]))
                    if nearest["charger_id"] != cid:
                        continue

                dist = haversine_km(t["lat"], t["lon"], chg["lat"], chg["lon"])
                eta = max(2, int(round((dist / 28.0) * 60.0)))
                cap_kwh = 40.0 * (t["soh_pct"] / 100.0)
                needed_kwh = round(abs(min(0.0, t["manifest_deficit_kwh"])) + 2.5, 1)
                target_soc = min(80, int(round(t["soc_pct"] + (needed_kwh / cap_kwh) * 100.0)))
                dur_min = max(5, int(round((needed_kwh / eff_kw) * 60.0)))

                bay_idx = min(range(bays_total), key=lambda i: bay_free_at[i])
                start_min = max(eta, bay_free_at[bay_idx])
                if start_min > 55:
                    continue
                bay_free_at[bay_idx] = start_min + dur_min
                wave_slots.append({
                    "vehicle_id": t["vehicle_id"],
                    "bay": bay_idx + 1,
                    "eta_min": start_min,
                    "charge_duration_min": dur_min,
                    "start_soc_pct": round(t["soc_pct"]),
                    "target_soc_pct": target_soc,
                    "kwh_needed": needed_kwh,
                    "status": "SCHEDULED",
                })

        return {
            "charger_id": cid,
            "city": city,
            "name": chg["name"],
            "lat": chg["lat"],
            "lon": chg["lon"],
            "h3_index": chg["h3_index"],
            "api_status": chg.get("api_status", "AVAILABLE"),
            "verified_status": verified,
            "rated_kw": rated_kw,
            "effective_kw": eff_kw,
            "bays_total": chg["bays_total"],
            "bays_occupied": chg["bays_occupied"],
            "ghost_evidence_vehicles": evidence,
            "wave_slots": wave_slots,
        }

    def _sweep_action_lifecycle(self, twin: dict[str, Any], ts_ms: int) -> list[dict[str, Any]]:
        updates: list[dict[str, Any]] = []
        vid = twin["vehicle_id"]
        for aid, act in list(self.actions_by_id.items()):
            if act["status"] == "PROPOSED" and ts_ms >= int(act["decision_deadline_ts_ms"]):
                act["status"] = "EXPIRED_UNACTIONED"
                self.session_totals["cost_of_inaction_inr"] += int(act["est_cost_avoided_inr"])
                act["session_totals"] = dict(self.session_totals)
                updates.append(dict(act))
            elif act["status"] == "APPROVED" and act["primary_vehicle_id"] == vid:
                recovered = (
                    (act["action_type"] == "UNPLUG_NOW" and not twin["is_charging"])
                    or (
                        act["action_type"] != "UNPLUG_NOW"
                        and (
                            float(twin["manifest_deficit_kwh"]) >= 0.0
                            or (twin["is_charging"] and twin["charger_id"] == act["target_charger_id"])
                        )
                    )
                )
                if recovered:
                    act["status"] = "RESOLVED"
                    margin = float(twin["manifest_deficit_kwh"])
                    realized_sla = int(act["est_sla_saved_min"]) if margin >= 0 else max(5, int(act["est_sla_saved_min"] * 0.85))
                    realized_inr = int(act["est_cost_avoided_inr"]) if margin >= 0 else max(250, int(act["est_cost_avoided_inr"] * 0.9))
                    act["realized_sla_saved_min"] = realized_sla
                    act["realized_cost_avoided_inr"] = realized_inr
                    act["resolved_ts_ms"] = ts_ms
                    self.last_closed_ms[vid] = ts_ms
                    self.session_totals["realized_inr"] += realized_inr
                    self.session_totals["sla_min_saved"] += realized_sla
                    act["session_totals"] = dict(self.session_totals)
                    updates.append(dict(act))
        return updates

    def _register_action(self, act: dict[str, Any]) -> dict[str, Any]:
        if act.get("skipped_ghost_charger_ids"):
            self.session_totals["wasted_trips_avoided"] += 1
        act["session_totals"] = dict(self.session_totals)
        self.actions_by_id[act["action_id"]] = act
        return dict(act)

    def _has_open_action(self, vid: str, action_type: str | None = None) -> bool:
        for act in self.actions_by_id.values():
            if act["primary_vehicle_id"] == vid and act["status"] in ("PROPOSED", "APPROVED"):
                if action_type is None or act["action_type"] == action_type:
                    return True
        return False

    def _evaluate_dispatch(
        self,
        twin: dict[str, Any],
        force_trigger: bool,
        flipped_chargers: set[str],
        unplug_candidates: list[tuple[str, str]],
        ts_ms: int,
        latencies: tuple[float, float, float, float, int],
        base_timings: dict[str, dict[str, float]] | None = None,
        t_in_5: float | None = None,
    ) -> list[dict[str, Any]]:
        actions: list[dict[str, Any]] = []
        s1_ms, s2_ms, s3_ms, s4_ms, ns5 = latencies
        city = twin["city"]
        vid = twin["vehicle_id"]
        if t_in_5 is None:
            t_in_5 = time.time() * 1000.0

        # Unplug directives during wave pressure
        for cid, u_vid in unplug_candidates:
            truth = self.chargers_truth.get(cid, {})
            if (
                len(truth.get("wave_slots", [])) >= 2
                and ts_ms - self.last_unplug_ms.get(u_vid, 0) >= DISPATCH_COOLDOWN_MS
                and not self._has_open_action(u_vid, "UNPLUG_NOW")
            ):
                self.last_unplug_ms[u_vid] = ts_ms
                s5_ms = round((time.perf_counter_ns() - ns5) / 1_000_000.0, 3)
                timings = dict(base_timings or {})
                timings["dispatch"] = {"ts_in_ms": round(t_in_5, 3), "ts_out_ms": round(t_in_5 + s5_ms, 3), "transform_ms": s5_ms}
                actions.append(self._register_action({
                    "action_id": f"act_{uuid.uuid4().hex[:6]}",
                    "created_ts_ms": ts_ms,
                    "decision_deadline_ts_ms": ts_ms + 120_000,
                    "status": "PROPOSED",
                    "city": city,
                    "action_type": "UNPLUG_NOW",
                    "urgency": "HIGH",
                    "primary_vehicle_id": u_vid,
                    "partner_vehicle_id": None,
                    "target_charger_id": cid,
                    "skipped_ghost_charger_ids": [],
                    "transferred_stops": [],
                    "target_soc_pct": 68,
                    "est_charge_min": 0,
                    "est_sla_saved_min": 14,
                    "est_cost_avoided_inr": 620,
                    "realized_sla_saved_min": None,
                    "realized_cost_avoided_inr": None,
                    "override_reason": None,
                    "decided_by": None,
                    "if_ignored": {
                        "text": f"Bay stays blocked at {cid}; {len(truth.get('wave_slots', []))} incoming vans delay (≈ ₹620).",
                        "shortfall_km": 0.0,
                        "stops_missed": 1,
                        "est_loss_inr": 620,
                        "breach_eta_min": 15.0,
                    },
                    "summary": f"Unplug {u_vid} at {cid} — minimum viable SOC met; bay needed for incoming wave",
                    "stage_timings": timings,
                    "causal_chain": [
                        {"stage": "GATEKEEPER", "label": "Validated CAN frame", "latency_ms": s1_ms},
                        {"stage": "CHARGER_TRUTH", "label": f"Bay queue >= 2 at {cid}", "latency_ms": s4_ms},
                        {"stage": "WAVE_DISPATCH", "label": f"Issued UNPLUG_NOW to {u_vid}", "latency_ms": s5_ms},
                    ],
                }))

        deficit = float(twin["manifest_deficit_kwh"])
        hazard_ahead = bool(twin.get("hazard_ahead"))
        # V3 noise suppression: suppress near-zero margins unless <= -1.0 kWh or ACTIVE hazard on next 5 hexes
        if deficit > -1.0 and not hazard_ahead:
            return actions
        if self._has_open_action(vid):
            return actions
        if ts_ms - self.last_closed_ms.get(vid, -POST_CLOSE_COOLDOWN_MS) < POST_CLOSE_COOLDOWN_MS:
            return actions
        if not force_trigger and ts_ms - self.last_dispatch_ms.get(vid, 0) < DISPATCH_COOLDOWN_MS:
            return actions

        # Find best verified (non-ghost) charger in city
        verified_hubs = [
            c for c in self.chargers_truth.values()
            if c["city"] == city and c["verified_status"] != "GHOST" and c["effective_kw"] > 0
        ]
        if not verified_hubs:
            return actions
        best_hub = min(verified_hubs, key=lambda c: haversine_km(twin["lat"], twin["lon"], c["lat"], c["lon"]))
        skipped_ghost_ids = sorted(
            c["charger_id"] for c in self.chargers_truth.values() if c["city"] == city and c["verified_status"] == "GHOST"
        )
        skipped_ghost = skipped_ghost_ids[0] if skipped_ghost_ids else None

        # Find nearest surplus partner (manifest_deficit_kwh >= +6.0)
        partners = [
            p for p in self.twins_by_vid.values()
            if p["city"] == city and p["vehicle_id"] != vid and p["manifest_deficit_kwh"] >= 6.0
        ]
        partner = min(partners, key=lambda p: haversine_km(twin["lat"], twin["lon"], p["lat"], p["lon"])) if partners else None

        cap_kwh = 40.0 * (twin["soh_pct"] / 100.0)
        needed_kwh = abs(min(deficit, -1.0)) + 2.5
        target_soc = min(80, int(round(twin["soc_pct"] + (needed_kwh / cap_kwh) * 100.0)))
        charge_min = max(6, int(round((needed_kwh / best_hub["effective_kw"]) * 60.0)))

        self.last_dispatch_ms[vid] = ts_ms
        s5_ms = round((time.perf_counter_ns() - ns5) / 1_000_000.0, 3)

        shortfall_km = float(twin.get("shortfall_km") or 0.0)
        breach_eta_min = twin.get("breach_eta_min")
        stops_risk = list(twin.get("stops_at_risk") or [])

        if deficit > -2.0:
            act_type = "ADVISORY"
            summary = f"Eco-speed cap on {vid} ({deficit:+.1f} kWh margin) to avoid {best_hub['name']} detour" if hazard_ahead else f"Eco-speed cap on {vid} ({deficit:+.1f} kWh margin) to preserve manifest closure"
            partner_id = None
            xfer = []
            stops_missed = len(stops_risk) if stops_risk else (1 if shortfall_km > 0 else 0)
            sla_min = max(8, 6 + stops_missed * 5)
        elif partner is not None and stops_risk:
            act_type = "STOP_HANDOFF_AND_CHARGE"
            partner_id = partner["vehicle_id"]
            xfer = stops_risk[:2]
            stops_missed = len(xfer)
            summary = (
                f"Handoff {len(xfer)} tail stops to {partner_id}; route {vid} to "
                f"{best_hub['name']} for {charge_min}m splash ({round(twin['soc_pct'])}%->{target_soc}%)"
            )
            sla_min = 14 + stops_missed * 5
        else:
            act_type = "PARTIAL_CHARGE"
            partner_id = None
            xfer = []
            stops_missed = len(stops_risk) if stops_risk else (1 if shortfall_km > 0 else 0)
            summary = f"Route {vid} to verified {best_hub['name']} for {charge_min}m splash ({round(twin['soc_pct'])}%->{target_soc}%)"
            sla_min = 12 + stops_missed * 4

        tow_prob = min(1.0, shortfall_km / 8.0) if shortfall_km > 0 else 0.1
        cost_inr = max(350, int(round((stops_missed * 350 + tow_prob * 4500) / 50.0) * 50))
        if (breach_eta_min is not None and breach_eta_min <= 40.0) or deficit <= -5.0 or (act_type == "STOP_HANDOFF_AND_CHARGE" and stops_missed >= 2):
            urgency = "CRITICAL"
        elif deficit <= -2.0 or act_type in ("PARTIAL_CHARGE", "STOP_HANDOFF_AND_CHARGE") or hazard_ahead:
            urgency = "HIGH"
        else:
            urgency = "NORMAL"

        if shortfall_km > 0 and breach_eta_min is not None:
            stops_part = f"; {stops_missed} stop{'s' if stops_missed != 1 else ''} miss SLA" if stops_missed > 0 else ""
            ignored_text = f"{vid} strands ~{shortfall_km:.0f} km short in ~{breach_eta_min:.0f} min{stops_part} (≈ ₹{cost_inr:,})."
        elif hazard_ahead:
            ignored_text = f"{vid} margin stays at {deficit:+.1f} kWh near active hazard; SLA delay risk (≈ ₹{cost_inr:,})."
        else:
            ignored_text = f"{vid} margin drops to {deficit:+.1f} kWh; route closure & SLA delay risk (≈ ₹{cost_inr:,})."
        if_ignored = {
            "text": ignored_text,
            "shortfall_km": shortfall_km,
            "stops_missed": stops_missed,
            "est_loss_inr": cost_inr,
            "breach_eta_min": breach_eta_min,
        }

        chain = [
            {"stage": "SWARM_CONSENSUS", "label": f"Active hazards checked ({city})", "latency_ms": s2_ms},
            {"stage": "MANIFEST_CLOSURE", "label": f"{vid} {deficit:+.1f} kWh margin (detour +{twin['detour_km']:.0f}km)", "latency_ms": s3_ms},
            {"stage": "CHARGER_TRUTH", "label": f"Skipped {skipped_ghost} (GHOST); chose {best_hub['charger_id']}" if skipped_ghost else f"Verified {best_hub['charger_id']} ({best_hub['effective_kw']} kW)", "latency_ms": s4_ms},
            {"stage": "WAVE_DISPATCH", "label": f"{act_type} ({charge_min}m -> {target_soc}%)", "latency_ms": s5_ms},
        ]

        timings = dict(base_timings or {})
        timings["dispatch"] = {"ts_in_ms": round(t_in_5, 3), "ts_out_ms": round(t_in_5 + s5_ms, 3), "transform_ms": s5_ms}

        actions.append(self._register_action({
            "action_id": f"act_{uuid.uuid4().hex[:6]}",
            "created_ts_ms": ts_ms,
            "decision_deadline_ts_ms": ts_ms + 120_000,
            "status": "PROPOSED",
            "city": city,
            "action_type": act_type,
            "urgency": urgency,
            "primary_vehicle_id": vid,
            "partner_vehicle_id": partner_id,
            "target_charger_id": best_hub["charger_id"],
            "skipped_ghost_charger_ids": skipped_ghost_ids,
            "transferred_stops": xfer,
            "target_soc_pct": target_soc,
            "est_charge_min": charge_min,
            "est_sla_saved_min": sla_min,
            "est_cost_avoided_inr": cost_inr,
            "realized_sla_saved_min": None,
            "realized_cost_avoided_inr": None,
            "override_reason": None,
            "decided_by": None,
            "if_ignored": if_ignored,
            "summary": summary,
            "stage_timings": timings,
            "causal_chain": chain,
        }))
        return actions
