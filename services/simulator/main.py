"""ION Synthetic City Fleet Simulator + Interactive Chaos Bench."""
import asyncio
import json
import math
import os
import random
import threading
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

import h3
from confluent_kafka import Consumer, Producer
from dotenv import load_dotenv
from fastapi import FastAPI, Query
from fastapi.middleware.cors import CORSMiddleware

load_dotenv(Path(__file__).resolve().parents[2] / ".env")

DATA_DIR = Path(__file__).parent / "data"
PREFIX = os.getenv("KAFKA_TOPIC_PREFIX", "tensors_")
TOPIC_CAN = f"{PREFIX}ion.can.telemetry"
TOPIC_JOBS = f"{PREFIX}ion.fleet.jobs"
TOPIC_CHARGERS = f"{PREFIX}ion.grid.chargers"
TOPIC_DISPATCH = f"{PREFIX}ion.actions.dispatch"

VANS_PER_CITY = 18
DEFAULT_HZ = float(os.getenv("SIM_HZ", "2.0"))


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def bearing_deg(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dl = math.radians(lon2 - lon1)
    y = math.sin(dl) * math.cos(p2)
    x = math.cos(p1) * math.sin(p2) - math.sin(p1) * math.cos(p2) * math.cos(dl)
    return (math.degrees(math.atan2(y, x)) + 360.0) % 360.0


def load_corridors() -> dict[str, dict[str, Any]]:
    out = {}
    for city in ("bengaluru", "mumbai"):
        raw = json.loads((DATA_DIR / f"corridors_{city}.json").read_text())
        for c in raw["chargers"]:
            c["city"] = city
            c["h3_index"] = h3.latlng_to_cell(c["lat"], c["lon"], 9)
            c["api_status"] = "AVAILABLE"
            c["bays_occupied"] = 1
            c["forced_available_until"] = 0.0
        out[city] = raw
    return out


class FleetSimulator:
    def __init__(self, dry_run: bool = False) -> None:
        self.corridors = load_corridors()
        self.dry_run = dry_run
        self.hz = DEFAULT_HZ
        self.tick_count = 0
        self.events_published = 0
        self.producer = None if dry_run else self._make_producer()
        self.vans: dict[str, dict[str, Any]] = {}
        self.applied_actions: set[str] = set()
        self.reset_fleet()

    def _make_producer(self) -> Producer:
        return Producer({
            "bootstrap.servers": os.environ["KAFKA_BOOTSTRAP_SERVERS"],
            "security.protocol": os.environ["KAFKA_SECURITY_PROTOCOL"],
            "sasl.mechanisms": os.environ["KAFKA_SASL_MECHANISM"],
            "sasl.username": os.environ["KAFKA_USERNAME"],
            "sasl.password": os.environ["KAFKA_PASSWORD"],
            "linger.ms": 20,
            "error_cb": lambda err: print(f"[kafka-producer-err] {err}", flush=True),
        })

    def reset_fleet(self) -> None:
        self.vans.clear()
        rng = random.Random(42)
        for city_idx, city in enumerate(("bengaluru", "mumbai")):
            routes = self.corridors[city]["routes"]
            for i in range(VANS_PER_CITY):
                num = city_idx * VANS_PER_CITY + i + 1
                vid = f"VAN-{num:02d}"
                route = routes[i % len(routes)]
                pts = route["points"]
                idx = (i * len(pts) // VANS_PER_CITY) % len(pts)
                lat, lon = pts[idx]
                # Keep VAN-07 (BLR) and VAN-25 (MUM) healthy surplus partners; 1 watch van per city (VAN-10, VAN-28)
                is_surplus = vid in ("VAN-07", "VAN-25")
                is_watch = vid in ("VAN-10", "VAN-28")
                if is_surplus:
                    soc = 89.0
                    rem_km = 16.0
                elif is_watch:
                    soc = 36.0
                    rem_km = 46.5
                else:
                    soc = round(rng.uniform(66.0, 86.0), 1)
                    rem_km = round(rng.uniform(16.0, 32.0), 1)
                soh = round(rng.uniform(87.0, 96.0), 1)
                self.vans[vid] = {
                    "vehicle_id": vid,
                    "city": city,
                    "route_id": route["id"],
                    "points": pts,
                    "idx": idx,
                    "frac": 0.0,
                    "lat": lat,
                    "lon": lon,
                    "heading": 0.0,
                    "speed_kmh": round(rng.uniform(26.0, 42.0), 1),
                    "base_speed": round(rng.uniform(28.0, 42.0), 1),
                    "soc_pct": soc,
                    "soh_pct": soh,
                    "pack_temp_c": round(rng.uniform(33.0, 39.0), 1),
                    "ac_load_kw": round(rng.uniform(1.6, 2.7), 2),
                    "aggression": 0.25 if is_surplus else round(rng.uniform(0.22, 0.52), 2),
                    "is_charging": False,
                    "charger_id": None,
                    "remaining_route_km": rem_km,
                    "hub_return_km": 6.5,
                    "stops_total": 7,
                    "stops_done": 2,
                    "stops": self._make_stops(num, rem_km),
                    # Chaos override fields
                    "override_until": 0.0,
                    "override_pos": None,
                    "override_shock": None,
                    "override_abs": False,
                    "override_brake": False,
                    "override_speed": None,
                    "dwell_until": 0.0,
                    "dwell_pos": None,
                    "charge_until": 0.0,
                    "charge_rated_kw": 60.0,
                }

    def _make_stops(self, van_num: int, rem_km: float) -> list[dict[str, Any]]:
        count = 5
        step = round(rem_km / count, 1)
        return [
            {
                "stop_id": f"STOP-{van_num * 10 + j + 1}",
                "distance_km": round(step * (j + 1), 1),
                "sla_min": 25 + j * 18,
                "priority": "HIGH" if j < 2 else "STANDARD",
            }
            for j in range(count)
        ]

    def _publish(self, topic: str, key: str, payload: dict[str, Any]) -> None:
        self.events_published += 1
        if self.dry_run or self.producer is None:
            return
        try:
            self.producer.produce(topic, key=key.encode(), value=json.dumps(payload).encode())
        except BufferError:
            # Queue full (broker down) — poll to drain delivery reports then drop this message
            self.producer.poll(0)

    def step_once(self) -> dict[str, int]:
        now = time.time()
        now_ms = int(now * 1000)
        dt_s = 1.0 / max(self.hz, 0.5)
        self.tick_count += 1
        can_count = 0

        for vid, v in self.vans.items():
            pts = v["points"]
            z_shock = round(random.uniform(0.08, 0.45), 2)
            abs_active = False
            harsh_brake = False

            # Dwell override (ghost charger probes)
            if now < v["dwell_until"] and v["dwell_pos"] is not None:
                v["lat"], v["lon"] = v["dwell_pos"]
                v["speed_kmh"] = 0.0
                v["is_charging"] = False
                v["charger_id"] = None
                pack_i = 0.0
                pack_v = 358.0
            # Charging override (afternoon cliff / organic charge)
            elif now < v["charge_until"] and v["charger_id"] is not None:
                v["speed_kmh"] = 0.0
                v["is_charging"] = True
                taper = 1.0 if v["soc_pct"] < 80.0 else 0.35
                kw = v["charge_rated_kw"] * taper
                pack_v = 368.0
                pack_i = round((kw * 1000.0) / pack_v, 1)
                cap_kwh = 40.0 * (v["soh_pct"] / 100.0)
                v["soc_pct"] = min(99.0, round(v["soc_pct"] + (kw * (dt_s / 3600.0) / cap_kwh) * 100.0, 2))
                v["pack_temp_c"] = min(46.0, round(v["pack_temp_c"] + 0.02, 1))
            else:
                v["is_charging"] = False
                v["charger_id"] = None
                # Move smoothly along OSRM road polyline
                n = len(pts)
                cur = v["idx"]
                nxt = (cur + 1) % n
                p1, p2 = pts[cur], pts[nxt]
                seg_km = max(haversine_km(p1[0], p1[1], p2[0], p2[1]), 0.005)
                v["speed_kmh"] = round(max(12.0, min(52.0, v["base_speed"] + random.uniform(-4.0, 4.0))), 1)
                step_km = (v["speed_kmh"] / 3600.0) * dt_s
                v["frac"] += step_km / seg_km
                while v["frac"] >= 1.0:
                    v["frac"] -= 1.0
                    cur = nxt
                    nxt = (cur + 1) % n
                    p1, p2 = pts[cur], pts[nxt]
                    seg_km = max(haversine_km(p1[0], p1[1], p2[0], p2[1]), 0.005)
                v["idx"] = cur
                f = v["frac"]
                v["lat"] = round(p1[0] + (p2[0] - p1[0]) * f, 6)
                v["lon"] = round(p1[1] + (p2[1] - p1[1]) * f, 6)
                v["heading"] = round(bearing_deg(p1[0], p1[1], p2[0], p2[1]), 1)

                # Apply shock / probe position override if active
                if now < v["override_until"]:
                    if v["override_pos"] is not None:
                        v["lat"], v["lon"] = v["override_pos"]
                    if v["override_shock"] is not None:
                        z_shock = v["override_shock"]
                    abs_active = bool(v.get("override_abs", False))
                    harsh_brake = bool(v.get("override_brake", False))
                    if v.get("override_speed") is not None:
                        v["speed_kmh"] = float(v["override_speed"])

                # Realistic EV drain + accel burst for impedance proxy
                grade = round(max(0.0, 1.8 * math.sin(cur * 0.08) + 0.6), 2)
                wh_km = 140.0 + (v["ac_load_kw"] * 1000.0 / max(v["speed_kmh"], 12.0)) + grade * 14.0 + v["aggression"] * 48.0
                kwh_used = (step_km * wh_km) / 1000.0
                cap_kwh = 40.0 * (v["soh_pct"] / 100.0)
                v["soc_pct"] = max(8.0, round(v["soc_pct"] - (kwh_used / cap_kwh) * 100.0, 2))
                if v["soc_pct"] < 15.0 and vid not in ("VAN-14", "VAN-32"):
                    v["soc_pct"] = 78.0  # keep ambient fleet circulating cleanly

                burst = 22.0 if (self.tick_count % 6 == 0 and random.random() < 0.4) else 0.0
                pack_i = round(((v["speed_kmh"] * wh_km / 1000.0 + v["ac_load_kw"]) * 1000.0 / 356.0) + burst, 1)
                pack_v = round(362.0 - pack_i * 0.112, 1)

            grade_pct = round(max(0.0, 1.8 * math.sin(v["idx"] * 0.08) + 0.6), 2)
            can_evt = {
                "event_id": f"evt_{uuid.uuid4().hex[:10]}",
                "event_ts_ms": now_ms,
                "city": v["city"],
                "vehicle_id": vid,
                "lat": v["lat"],
                "lon": v["lon"],
                "heading": v["heading"],
                "speed_kmh": v["speed_kmh"],
                "road_grade_pct": grade_pct,
                "z_shock_g": z_shock,
                "abs_active": abs_active,
                "harsh_brake": harsh_brake,
                "soc_pct": v["soc_pct"],
                "pack_voltage_v": pack_v,
                "pack_current_a": pack_i,
                "pack_temp_c": v["pack_temp_c"],
                "ac_load_kw": v["ac_load_kw"],
                "is_charging": v["is_charging"],
                "charger_id": v["charger_id"],
            }
            self._publish(TOPIC_CAN, vid, can_evt)
            can_count += 1

        # Every ~2s publish jobs + chargers
        job_count = 0
        chg_count = 0
        if self.tick_count % max(1, int(round(self.hz * 2))) == 1:
            for vid, v in self.vans.items():
                self._publish_job_now(vid, now_ms)
                job_count += 1
            for city, data in self.corridors.items():
                for chg in data["chargers"]:
                    self._publish(
                        TOPIC_CHARGERS,
                        chg["charger_id"],
                        {
                            "charger_id": chg["charger_id"],
                            "city": city,
                            "name": chg["name"],
                            "lat": chg["lat"],
                            "lon": chg["lon"],
                            "h3_index": chg["h3_index"],
                            "api_status": "AVAILABLE" if now < chg["forced_available_until"] else chg["api_status"],
                            "rated_kw": chg["rated_kw"],
                            "bays_total": chg["bays_total"],
                            "bays_occupied": chg["bays_occupied"],
                            "event_ts_ms": now_ms,
                        },
                    )
                    chg_count += 1

        if self.producer is not None:
            self.producer.poll(0)
        return {"can": can_count, "jobs": job_count, "chargers": chg_count}

    # --- Chaos Bench Injectors ---

    def _city_vans(self, city: str) -> list[str]:
        return [vid for vid, v in self.vans.items() if v["city"] == city]

    def trigger_single_car_bump(self, city: str = "bengaluru") -> dict[str, Any]:
        vid = "VAN-04" if city == "bengaluru" else "VAN-22"
        v = self.vans[vid]
        now_ms = int(time.time() * 1000)
        evt = {
            "event_id": f"evt_bump_{uuid.uuid4().hex[:8]}",
            "event_ts_ms": now_ms,
            "city": city,
            "vehicle_id": vid,
            "lat": v["lat"],
            "lon": v["lon"],
            "heading": v["heading"],
            "speed_kmh": v["speed_kmh"],
            "road_grade_pct": 1.2,
            "z_shock_g": 2.4,
            "abs_active": False,
            "harsh_brake": False,
            "soc_pct": v["soc_pct"],
            "pack_voltage_v": 356.0,
            "pack_current_a": 41.0,
            "pack_temp_c": v["pack_temp_c"],
            "ac_load_kw": v["ac_load_kw"],
            "is_charging": False,
            "charger_id": None,
        }
        self._publish(TOPIC_CAN, vid, evt)
        if self.producer:
            self.producer.poll(0)
        return {"ok": True, "scenario": "single-car-bump", "city": city, "vehicle_id": vid, "h3_index": h3.latlng_to_cell(v["lat"], v["lon"], 9), "lat": v["lat"], "lon": v["lon"]}

    def _next_hexes(self, v: dict[str, Any], count: int = 5) -> list[str]:
        pts = v["points"]
        n = len(pts)
        hexes: list[str] = []
        seen: set[str] = set()
        for step in range(0, min(n, 80)):
            lat, lon = pts[(v["idx"] + step) % n]
            cell = h3.latlng_to_cell(lat, lon, 9)
            if cell not in seen:
                seen.add(cell)
                hexes.append(cell)
                if len(hexes) >= count:
                    break
        return hexes

    def _publish_job_now(self, vid: str, now_ms: int | None = None) -> None:
        v = self.vans.get(vid)
        if not v:
            return
        ts_ms = now_ms or int(time.time() * 1000)
        stops_total = int(v.get("stops_total") or 7)
        stops_done = int(v.get("stops_done") if v.get("stops_done") is not None else max(0, stops_total - len(v["stops"])))
        self._publish(
            TOPIC_JOBS,
            vid,
            {
                "vehicle_id": vid,
                "city": v["city"],
                "event_ts_ms": ts_ms,
                "remaining_route_km": v["remaining_route_km"],
                "hub_return_km": v["hub_return_km"],
                "stops_total": stops_total,
                "stops_done": stops_done,
                "next_hexes": self._next_hexes(v, 5),
                "stops": v["stops"],
            },
        )

    def apply_approved_action(self, act: dict[str, Any]) -> bool:
        """Simulated driver compliance when operator approves a dispatch action."""
        aid = act.get("action_id")
        if not aid or act.get("status") != "APPROVED" or aid in self.applied_actions:
            return False
        vid = act.get("primary_vehicle_id")
        v = self.vans.get(vid)
        if not v:
            return False
        self.applied_actions.add(aid)
        now = time.time()
        now_ms = int(now * 1000)
        act_type = act.get("action_type")
        cid = act.get("target_charger_id")
        chg = next(
            (c for c in self.corridors.get(v["city"], {}).get("chargers", []) if c["charger_id"] == cid),
            None,
        )

        if act_type == "UNPLUG_NOW":
            v["charge_until"] = 0.0
            v["is_charging"] = False
            v["charger_id"] = None
            v["soc_pct"] = max(float(v["soc_pct"]), 70.0)
            v["frac"] = (v["frac"] + 0.25) % 1.0
        elif act_type == "ADVISORY":
            v["aggression"] = 0.18
            v["base_speed"] = 26.0
            v["remaining_route_km"] = max(8.0, round(v["remaining_route_km"] * 0.72, 1))
            self._publish_job_now(vid, now_ms)
        else:
            xfer = set(act.get("transferred_stops") or [])
            if xfer:
                v["stops"] = [s for s in v["stops"] if s["stop_id"] not in xfer]
                v["remaining_route_km"] = max(6.0, round(v["remaining_route_km"] * 0.45, 1))
                pid = act.get("partner_vehicle_id")
                if pid and pid in self.vans:
                    pv = self.vans[pid]
                    pv["remaining_route_km"] = round(pv["remaining_route_km"] + 4.0, 1)
                    self._publish_job_now(pid, now_ms)
            else:
                v["remaining_route_km"] = max(8.0, round(v["remaining_route_km"] * 0.65, 1))
            if chg is not None:
                v["lat"], v["lon"] = chg["lat"], chg["lon"]
                v["charger_id"] = chg["charger_id"]
                v["charge_rated_kw"] = chg["rated_kw"]
                v["charge_until"] = now + 18.0
                v["is_charging"] = True
            self._publish_job_now(vid, now_ms)
        if self.producer:
            self.producer.poll(0)
        return True

    def trigger_swarm_hazard(self, city: str = "bengaluru", hazard_type: str | None = None) -> dict[str, Any]:
        htype = (hazard_type or ("waterlogging" if city == "mumbai" else "pothole")).lower()
        primary_id = "VAN-14" if city == "bengaluru" else "VAN-32"
        partner_id = "VAN-07" if city == "bengaluru" else "VAN-25"
        probes = ["VAN-03", "VAN-11", "VAN-16"] if city == "bengaluru" else ["VAN-21", "VAN-29", "VAN-34"]
        primary = self.vans[primary_id]
        pts = primary["points"]
        if city == "mumbai" and htype == "waterlogging":
            # Andheri Subway landmark coordinate for clear demo naming; place primary right ahead of it
            h_lat, h_lon = 19.1197, 72.8464
            near_i = min(range(len(pts)), key=lambda i: haversine_km(pts[i][0], pts[i][1], h_lat, h_lon))
            primary["idx"] = (near_i - 4) % len(pts)
            primary["frac"] = 0.0
            primary["lat"], primary["lon"] = pts[primary["idx"]]
        else:
            ahead_idx = (primary["idx"] + 8) % len(pts)
            h_lat, h_lon = pts[ahead_idx]
        h_hex = h3.latlng_to_cell(h_lat, h_lon, 9)

        if htype == "waterlogging":
            shock, abs_on, brake_on, spd = 0.85, True, True, 12.0
        elif htype == "brake_zone":
            shock, abs_on, brake_on, spd = 0.42, False, True, 13.0
        else:
            shock, abs_on, brake_on, spd = 2.35, False, False, 30.0

        # Put primary into borderline manifest state so +8km detour creates clear deficit
        primary["soc_pct"] = 33.5
        primary["remaining_route_km"] = 66.0
        primary["aggression"] = 0.68
        primary["ac_load_kw"] = 2.6
        self.vans[partner_id]["soc_pct"] = 89.0
        self.vans[partner_id]["remaining_route_km"] = 18.0

        now = time.time()
        now_ms = int(now * 1000)
        for i, pid in enumerate(probes):
            pv = self.vans[pid]
            pv["override_pos"] = (h_lat, h_lon)
            pv["override_shock"] = shock
            pv["override_abs"] = abs_on
            pv["override_brake"] = brake_on
            pv["override_speed"] = spd
            pv["override_until"] = now + 4.0
            self._publish(
                TOPIC_CAN,
                pid,
                {
                    "event_id": f"evt_swarm_{uuid.uuid4().hex[:8]}",
                    "event_ts_ms": now_ms + i * 120,
                    "city": city,
                    "vehicle_id": pid,
                    "lat": h_lat,
                    "lon": h_lon,
                    "heading": pv["heading"],
                    "speed_kmh": spd,
                    "road_grade_pct": 1.5,
                    "z_shock_g": shock,
                    "abs_active": abs_on,
                    "harsh_brake": brake_on,
                    "soc_pct": pv["soc_pct"],
                    "pack_voltage_v": 354.0,
                    "pack_current_a": 48.0,
                    "pack_temp_c": pv["pack_temp_c"],
                    "ac_load_kw": pv["ac_load_kw"],
                    "is_charging": False,
                    "charger_id": None,
                },
            )
        self._publish_job_now(primary_id, now_ms + 300)
        if self.producer:
            self.producer.poll(0)
        return {
            "ok": True,
            "scenario": "swarm-hazard",
            "hazard_type": htype.upper(),
            "city": city,
            "h3_index": h_hex,
            "lat": h_lat,
            "lon": h_lon,
            "probes": probes,
            "primary_vehicle_id": primary_id,
            "partner_vehicle_id": partner_id,
        }

    def trigger_ghost_charger(self, city: str = "bengaluru") -> dict[str, Any]:
        target_chg_id = "CHG-BLR-03" if city == "bengaluru" else "CHG-MUM-02"
        probes = ["VAN-05", "VAN-12"] if city == "bengaluru" else ["VAN-23", "VAN-30"]
        incoming = "VAN-08" if city == "bengaluru" else "VAN-26"
        chg = next(c for c in self.corridors[city]["chargers"] if c["charger_id"] == target_chg_id)
        now = time.time()
        now_ms = int(now * 1000)
        chg["forced_available_until"] = now + 45.0
        chg["bays_occupied"] = 1

        self.vans[incoming]["soc_pct"] = 25.0
        self.vans[incoming]["remaining_route_km"] = 54.0

        self._publish(
            TOPIC_CHARGERS,
            target_chg_id,
            {
                "charger_id": target_chg_id,
                "city": city,
                "name": chg["name"],
                "lat": chg["lat"],
                "lon": chg["lon"],
                "h3_index": chg["h3_index"],
                "api_status": "AVAILABLE",
                "rated_kw": chg["rated_kw"],
                "bays_total": chg["bays_total"],
                "bays_occupied": 1,
                "event_ts_ms": now_ms,
            },
        )
        for pid in probes:
            pv = self.vans[pid]
            pv["dwell_pos"] = (chg["lat"], chg["lon"])
            pv["dwell_until"] = now + 8.0
        if self.producer:
            self.producer.poll(0)
        return {"ok": True, "scenario": "ghost-charger", "city": city, "charger_id": target_chg_id, "lat": chg["lat"], "lon": chg["lon"], "probes": probes, "incoming_vehicle_id": incoming}

    def trigger_afternoon_cliff(self, city: str = "bengaluru") -> dict[str, Any]:
        vids = self._city_vans(city)
        cliff_vans = vids[:6]
        unplug_van = vids[8]  # VAN-09 / VAN-27
        # Pick hub that isn't the ghost-charger target (CHG-BLR-02 / CHG-MUM-01)
        hub_idx = 1 if city == "bengaluru" else 0
        hub = self.corridors[city]["chargers"][hub_idx]
        now = time.time()
        now_ms = int(now * 1000)

        for idx, vid in enumerate(cliff_vans):
            v = self.vans[vid]
            v["soc_pct"] = round(21.0 + idx * 1.9, 1)
            v["remaining_route_km"] = round(48.0 + idx * 4.0, 1)
            if idx < 3:
                # Snap 3 approaching vans onto the closest road index near hub so wave_slots >= 3 at hub
                pts = v["points"]
                near_i = min(range(len(pts)), key=lambda i: haversine_km(pts[i][0], pts[i][1], hub["lat"], hub["lon"]))
                v["idx"] = near_i
                v["frac"] = 0.0
                v["lat"], v["lon"] = pts[near_i]
            self._publish_job_now(vid, now_ms)

        # Put 1 plugged van right at minimum viable splash SOC (68.5% -> <70% & >=68%) so UNPLUG_NOW triggers cleanly
        uv = self.vans[unplug_van]
        uv["soc_pct"] = 68.5
        uv["remaining_route_km"] = 18.0
        uv["lat"], uv["lon"] = hub["lat"], hub["lon"]
        uv["charger_id"] = hub["charger_id"]
        uv["charge_rated_kw"] = hub["rated_kw"]
        uv["charge_until"] = now + 15.0
        hub["bays_occupied"] = hub["bays_total"]
        self._publish(
            TOPIC_CHARGERS,
            hub["charger_id"],
            {
                "charger_id": hub["charger_id"],
                "city": city,
                "name": hub["name"],
                "lat": hub["lat"],
                "lon": hub["lon"],
                "h3_index": hub["h3_index"],
                "api_status": "AVAILABLE",
                "rated_kw": hub["rated_kw"],
                "bays_total": hub["bays_total"],
                "bays_occupied": hub["bays_occupied"],
                "event_ts_ms": now_ms,
            },
        )
        if self.producer:
            self.producer.poll(0)
        return {"ok": True, "scenario": "afternoon-charge-cliff", "city": city, "cliff_vans": cliff_vans, "unplug_candidate": unplug_van, "hub_id": hub["charger_id"]}

    def trigger_corrupt_and_tunnel(self, city: str = "bengaluru") -> dict[str, Any]:
        vids = self._city_vans(city)
        now_ms = int(time.time() * 1000)
        corrupt_sent = 0
        tunnel_sent = 0

        for i in range(40):
            vid = vids[i % len(vids)]
            v = self.vans[vid]
            kind = i % 4
            pkt: dict[str, Any] = {
                "event_id": f"evt_bad_{uuid.uuid4().hex[:8]}",
                "event_ts_ms": now_ms,
                "city": city,
                "vehicle_id": vid,
                "lat": v["lat"] + (1.8 if kind == 1 else 0.0),
                "lon": v["lon"],
                "heading": v["heading"],
                "speed_kmh": 215.0 if kind == 2 else v["speed_kmh"],
                "road_grade_pct": 1.0,
                "z_shock_g": 0.3,
                "abs_active": False,
                "harsh_brake": False,
                "soc_pct": 144.0 if kind == 0 else v["soc_pct"],
                "pack_voltage_v": 355.0,
                "pack_current_a": 40.0,
                "pack_temp_c": 128.0 if kind == 2 else v["pack_temp_c"],
                "ac_load_kw": 2.0,
                "is_charging": False,
                "charger_id": None,
            }
            if kind == 3:
                pkt.pop("pack_voltage_v")
            self._publish(TOPIC_CAN, vid, pkt)
            corrupt_sent += 1

        for i in range(25):
            vid = vids[i % len(vids)]
            v = self.vans[vid]
            self._publish(
                TOPIC_CAN,
                vid,
                {
                    "event_id": f"evt_late_{uuid.uuid4().hex[:8]}",
                    "event_ts_ms": now_ms - 90_000,
                    "city": city,
                    "vehicle_id": vid,
                    "lat": v["lat"],
                    "lon": v["lon"],
                    "heading": v["heading"],
                    "speed_kmh": v["speed_kmh"],
                    "road_grade_pct": 1.0,
                    "z_shock_g": 0.25,
                    "abs_active": False,
                    "harsh_brake": False,
                    "soc_pct": v["soc_pct"],
                    "pack_voltage_v": 356.0,
                    "pack_current_a": 38.0,
                    "pack_temp_c": v["pack_temp_c"],
                    "ac_load_kw": 2.0,
                    "is_charging": False,
                    "charger_id": None,
                },
            )
            tunnel_sent += 1

        if self.producer:
            self.producer.poll(0)
        return {"ok": True, "scenario": "corrupt-can-and-tunnel", "city": city, "corrupt_sent": corrupt_sent, "tunnel_backfill_sent": tunnel_sent}


sim: FleetSimulator | None = None


@asynccontextmanager
async def lifespan(_: FastAPI):
    global sim
    sim = FleetSimulator(dry_run=os.getenv("SIM_DRY_RUN", "0") == "1")
    stop = False
    stop_evt = threading.Event()

    def dispatch_listener():
        if sim.dry_run:
            return
        try:
            consumer = Consumer({
                "bootstrap.servers": os.environ["KAFKA_BOOTSTRAP_SERVERS"],
                "security.protocol": os.environ["KAFKA_SECURITY_PROTOCOL"],
                "sasl.mechanisms": os.environ["KAFKA_SASL_MECHANISM"],
                "sasl.username": os.environ["KAFKA_USERNAME"],
                "sasl.password": os.environ["KAFKA_PASSWORD"],
                "group.id": f"{PREFIX}ion-sim-driver-{uuid.uuid4().hex[:6]}",
                "auto.offset.reset": "latest",
            })
            consumer.subscribe([TOPIC_DISPATCH])
            while not stop_evt.is_set():
                msg = consumer.poll(0.2)
                if msg is None or msg.error():
                    continue
                try:
                    act = json.loads(msg.value().decode("utf-8"))
                    if act.get("status") == "APPROVED":
                        sim.apply_approved_action(act)
                except Exception:
                    continue
            consumer.close()
        except Exception as err:
            print(f"[sim-dispatch-listener-err] {err}", flush=True)

    d_thread = threading.Thread(target=dispatch_listener, daemon=True)
    d_thread.start()

    async def loop():
        while not stop:
            t0 = time.perf_counter()
            try:
                sim.step_once()
            except Exception as exc:
                print(f"[sim-step-err] {exc}", flush=True)
            await asyncio.sleep(max(0.01, (1.0 / max(sim.hz, 0.5)) - (time.perf_counter() - t0)))

    task = asyncio.create_task(loop())
    try:
        yield
    finally:
        stop = True
        stop_evt.set()
        task.cancel()
        d_thread.join(timeout=2)
        if sim.producer is not None:
            sim.producer.flush(5)


app = FastAPI(title="ION Fleet Simulator & Chaos Bench", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])


@app.get("/health")
def health():
    return {
        "ok": True,
        "vans": len(sim.vans),
        "hz": sim.hz,
        "events_per_sec_target": round(len(sim.vans) * sim.hz, 1),
        "events_published": sim.events_published,
        "tick_count": sim.tick_count,
    }


@app.post("/chaos/single-car-bump")
def chaos_single_car_bump(city: str = Query("bengaluru")):
    return sim.trigger_single_car_bump(city)


@app.post("/chaos/swarm-hazard")
def chaos_swarm_hazard(city: str = Query("bengaluru"), type: str | None = Query(None)):
    return sim.trigger_swarm_hazard(city, type)


@app.post("/chaos/ghost-charger")
def chaos_ghost_charger(city: str = Query("bengaluru")):
    return sim.trigger_ghost_charger(city)


@app.post("/chaos/afternoon-charge-cliff")
def chaos_afternoon_cliff(city: str = Query("bengaluru")):
    return sim.trigger_afternoon_cliff(city)


@app.post("/chaos/corrupt-can-and-tunnel")
def chaos_corrupt_and_tunnel(city: str = Query("bengaluru")):
    return sim.trigger_corrupt_and_tunnel(city)


@app.post("/chaos/rate")
def set_rate(hz: float = Query(2.0, ge=0.5, le=25.0)):
    sim.hz = hz
    return {"ok": True, "hz": sim.hz, "events_per_sec_target": round(len(sim.vans) * sim.hz, 1)}


@app.post("/chaos/reset")
def reset_sim():
    sim.reset_fleet()
    return {"ok": True, "vans": len(sim.vans)}


if __name__ == "__main__":
    import uvicorn
    import logging
    logging.getLogger("uvicorn.access").setLevel(logging.WARNING)
    uvicorn.run(
        "main:app",
        host="0.0.0.0",
        port=int(os.getenv("SIMULATOR_PORT", "8001")),
        reload=False,
        access_log=False,
    )
