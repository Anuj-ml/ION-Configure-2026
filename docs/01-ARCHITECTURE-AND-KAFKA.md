# ION — System Architecture & Kafka Contract

## 1. Product Summary
**ION** is a real-time swarm-sensed EV mobility dispatch and energy-closure engine built on **Condense**.
One physical event cascades through four coupled streaming engines inside a single Condense DAG:
1. **Swarm Road-Hazard Consensus (H3)** — 3+ vehicles hitting correlated shock/braking in one H3 hex spawn a self-expiring hazard geofence.
2. **Live Manifest Energy Closure & Stop-Shedding** — Continuous per-vehicle energy accounting predicts mid-shift range shortfalls 60–90 min early and triggers eco-caps, partial top-ups, or tail-stop handoffs to surplus vans.
3. **Passive Fleet Charger Truth Layer** — Fleet dwell/current telemetry overrides lying charger APIs (`GHOST` dead bays & silent `DERATED` power limits).
4. **Rolling Charge-Wave Deconflicter** — Forecasts 60-min charger arrival waves and schedules minimum-viable partial charges (e.g., `24% -> 61%`) to dodge the 80–100% taper cliff.

## 2. Tech Stack
| Layer | Stack | Responsibility |
|---|---|---|
| **Synthetic Fleet & Chaos Engine** | Python 3.11 + FastAPI (`services/simulator/`) | Simulates 35–45 EV vans on real Mumbai & Bengaluru corridors (pre-fetched OSRM road polylines); exposes HTTP Chaos Bench triggers; publishes raw telemetry to Condense. |
| **Streaming Backbone (Core)** | **Condense Workspace** + Managed Kafka (`condense-transforms/`) | 100% of schema validation, DLQ routing, 15s event-time watermarking, stateful H3 swarm windows, vehicle energy twins, charger truth joins, and dispatch actions. Python custom transforms synced via Git. |
| **Thin Real-Time Bridge** | Python 3.11 + FastAPI WebSockets (`services/ws-bridge/`) | Stateless consumer of Condense output topics (or Condense HTTP Output webhook receiver). Zero business logic—only fans out Kafka events to browser + computes `e2e_latency_ms` & `events_per_sec`. |
| **Frontend** | Vite + React 19 + TypeScript + Tailwind CSS + `maplibre-gl` + `deck.gl` + `@react-three/fiber` + `framer-motion` (`apps/web/`) | 4-section daylight architectural UI (`Live Map`, `Charge Waves`, `Vehicle Twin`, `Stream DAG`). |

## 3. Kafka Topic Budget (STRICT CAP: 8 of 10 Max)
Apply the workspace team prefix if required by the `Configure` cluster (e.g., `${TOPIC_PREFIX}ion.can.telemetry`). **Never exceed 10 topics total.**

| # | Topic Name | Direction | Partition Key | Purpose |
|---|---|---|---|---|
| 1 | `ion.can.telemetry` | Input | `vehicle_id` | 2–5 Hz vehicle kinematics + battery/CAN frames (speed, Z-shock, ABS, V, I, pack temp, SOC, AC kW). |
| 2 | `ion.fleet.jobs` | Input | `vehicle_id` | Active delivery manifests (remaining stops, route km, SLA deadlines, cargo priority). |
| 3 | `ion.grid.chargers` | Input | `charger_id` | Simulated external OCPP/OCPI charger status feeds (advertised status, rated kW, bay count, tariff). |
| 4 | `ion.hazards.geofences` | Internal / Output | `h3_index` | Swarm-confirmed ephemeral H3 road hazards with confidence score and live TTL expiry. |
| 5 | `ion.vehicle.twins` | Internal / Output | `vehicle_id` | Enriched stateful digital twin: live `Wh/km` breakdown, `usable_kwh`, `manifest_deficit_kwh`, driver score, effective range. |
| 6 | `ion.chargers.truth` | Internal / Output | `charger_id` | Fleet-verified charger state (`VERIFIED`, `SUSPECT`, `GHOST`, `DERATED`), true effective kW, and 60-min wave schedule. |
| 7 | `ion.actions.dispatch` | Output | `action_id` | Atomic operational decisions (`REROUTE`, `STOP_HANDOFF`, `PARTIAL_CHARGE`, `UNPLUG_NOW`, `ADVISORY`) + full causal lineage array. |
| 8 | `ion.dlq.malformed` | Output (DLQ) | `vehicle_id` | Quarantined corrupt CAN frames, impossible GPS teleports, schema violations, and late tunnel-backfill audit records. |

> **Design note:** GPS coordinates are embedded inside `ion.can.telemetry` to save a topic slot and avoid redundant GPS/CAN join overhead.

## 4. Core JSON Event Schemas

### `ion.can.telemetry`
```json
{
  "event_id": "evt_98124",
  "event_ts_ms": 1764321000120,
  "city": "bengaluru",
  "vehicle_id": "VAN-14",
  "lat": 12.9716,
  "lon": 77.5946,
  "heading": 112.4,
  "speed_kmh": 34.2,
  "road_grade_pct": 1.8,
  "z_shock_g": 0.42,
  "abs_active": false,
  "harsh_brake": false,
  "soc_pct": 48.5,
  "pack_voltage_v": 356.2,
  "pack_current_a": 42.1,
  "pack_temp_c": 36.4,
  "ac_load_kw": 2.3,
  "is_charging": false,
  "charger_id": null
}
```

### `ion.hazards.geofences`
```json
{
  "hazard_id": "haz_8960145b",
  "h3_index": "8960145b20fffff",
  "city": "bengaluru",
  "hazard_type": "FLOOD_OR_POTHOLE",
  "severity": 0.84,
  "confirming_vehicles": ["VAN-03", "VAN-11", "VAN-19"],
  "spawned_ts_ms": 1764321002000,
  "expires_ts_ms": 1764321182000,
  "status": "ACTIVE"
}
```

### `ion.vehicle.twins`
```json
{
  "vehicle_id": "VAN-14",
  "city": "bengaluru",
  "event_ts_ms": 1764321003000,
  "lat": 12.9716,
  "lon": 77.5946,
  "heading": 112.4,
  "soc_pct": 48.5,
  "soh_pct": 89.2,
  "usable_kwh": 17.4,
  "naive_range_km": 92.0,
  "effective_range_km": 61.5,
  "live_wh_per_km": 238.0,
  "drain_breakdown_wh_km": {
    "base_drive": 145.0,
    "ac_thermal": 38.0,
    "traffic_grade": 29.0,
    "driver_aggression": 26.0
  },
  "driver_aggression_score": 0.68,
  "pack_temp_c": 38.9,
  "impedance_proxy_mohm": 112.4,
  "remaining_route_km": 68.0,
  "manifest_deficit_kwh": -3.6,
  "stops_at_risk": ["STOP-408", "STOP-409"],
  "status": "DEFICIT_RISK"
}
```

### `ion.chargers.truth`
```json
{
  "charger_id": "CHG-BLR-03",
  "city": "bengaluru",
  "name": "Indiranagar Depot Hub",
  "lat": 12.9784,
  "lon": 77.6408,
  "h3_index": "8960145b68fffff",
  "api_status": "AVAILABLE",
  "verified_status": "GHOST",
  "rated_kw": 60.0,
  "effective_kw": 0.0,
  "bays_total": 4,
  "bays_occupied": 1,
  "ghost_evidence_vehicles": ["VAN-05", "VAN-22"],
  "wave_slots": [
    {
      "vehicle_id": "VAN-14",
      "bay": 2,
      "eta_min": 8,
      "charge_duration_min": 11,
      "start_soc_pct": 24,
      "target_soc_pct": 61,
      "kwh_needed": 13.8,
      "status": "SCHEDULED"
    }
  ]
}
```

### `ion.actions.dispatch`
```json
{
  "action_id": "act_7731",
  "created_ts_ms": 1764321003410,
  "city": "bengaluru",
  "action_type": "STOP_HANDOFF_AND_CHARGE",
  "primary_vehicle_id": "VAN-14",
  "partner_vehicle_id": "VAN-07",
  "target_charger_id": "CHG-BLR-02",
  "transferred_stops": ["STOP-408", "STOP-409"],
  "target_soc_pct": 61,
  "est_charge_min": 11,
  "est_sla_saved_min": 22,
  "est_cost_avoided_inr": 1450,
  "summary": "Handoff 2 tail stops to VAN-07; route VAN-14 to Koramangala Hub for 11m splash-charge (24%->61%)",
  "causal_chain": [
    { "stage": "SWARM_CONSENSUS", "label": "3x CAN shock in H3:8960145b", "latency_ms": 16 },
    { "stage": "MANIFEST_CLOSURE", "label": "Detour +8km -> VAN-14 -3.6 kWh deficit", "latency_ms": 11 },
    { "stage": "CHARGER_TRUTH", "label": "Skipped CHG-BLR-03 (GHOST)", "latency_ms": 9 },
    { "stage": "WAVE_DISPATCH", "label": "Booked 11m partial slot + 2-stop handoff", "latency_ms": 14 }
  ]
}
```
