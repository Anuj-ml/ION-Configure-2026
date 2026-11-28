# ION — Condense Streaming Pipeline & Physics Spec

All 5 pipeline stages below MUST execute as Condense transforms (prebuilt utilities + Python Custom Applications deployed in the Condense workspace).

## 1. Condense DAG Topology

```
[ion.can.telemetry] ──► (1) Gatekeeper & Watermark ──┬──► [ion.dlq.malformed] (corrupt / late backfill)
                                                     │
        ┌────────────────────────────────────────────┴────────────────────────┐
        ▼                                                                     ▼
(2) H3 Swarm Consensus                                               (3) Vehicle Energy Twin
    (60s window / H3 res-9)                                              (+ ion.fleet.jobs)
        │                                                                     │
        ▼                                                                     ▼
[ion.hazards.geofences]                                             [ion.vehicle.twins]
        │                                                                     │
        │        [ion.grid.chargers] + [ion.can.telemetry]                    │
        │                          │                                          │
        │                          ▼                                          │
        │              (4) Charger Truth & Wave Engine                        │
        │                          │                                          │
        │                          ▼                                          │
        │                 [ion.chargers.truth]                                │
        │                          │                                          │
        └──────────────────────────┼──────────────────────────────────────────┘
                                   ▼
                      (5) Multi-Stream Decision Join
                                   │
                                   ▼
                        [ion.actions.dispatch]
```

## 2. Transform Specifications & Exact Formulas

### Stage 1: Gatekeeper, DLQ & Event-Time Watermark
- **Validation rules:** Reject to `ion.dlq.malformed` with `reject_reason` if:
  - Missing required keys (`BAD_SCHEMA`)
  - `soc_pct < 0 or > 100`, `pack_temp_c < -20 or > 95`, `speed_kmh < 0 or > 160` (`PHYSICS_OOB`)
  - Distance jump from previous valid `(lat, lon)` implies speed `> 180 km/h` (`GPS_TELEPORT`)
- **Watermark rule (15s grace):** Track `max_event_ts_ms` per vehicle. If `event_ts_ms < max_event_ts_ms - 15000`, route to `ion.dlq.malformed` with `reject_reason: "LATE_TUNNEL_BACKFILL"` so dead-zone reconnect bursts never corrupt live hazard windows or live map positions.

### Stage 2: H3 Swarm Hazard Consensus
- Compute `h3_index = h3.latlng_to_cell(lat, lon, 9)` (~0.1 km² hex).
- Anomaly trigger per frame: `z_shock_g >= 1.8` OR (`abs_active == True` AND `harsh_brake == True`).
- Keyed 60-second sliding window per `h3_index`:
  - Count **distinct `vehicle_id`s** firing anomaly within 60s.
  - `distinct_count < 3`: suppress (eliminates single-driver false positives).
  - `distinct_count >= 3`: emit `ACTIVE` ephemeral geofence to `ion.hazards.geofences` with `expires_ts_ms = now + 180_000`.
  - Decay rule: if 4 consecutive subsequent vehicles traverse `h3_index` with `z_shock_g < 0.7` and `speed_kmh > 25`, shorten TTL to 15s (`CLEARING` -> `EXPIRED`).

### Stage 3: Vehicle Digital Twin & Manifest Energy Closure
Maintain rolling 2-minute state per `vehicle_id` (40 kWh nominal pack × `soh_pct`):
- `usable_kwh = 40.0 * (soh_pct / 100.0) * (soc_pct / 100.0)`
- Decompose live `Wh/km` cleanly:
  - `base_drive = 140.0` (nominal van baseline)
  - `ac_thermal = (ac_load_kw * 1000.0) / max(speed_kmh, 12.0)`
  - `traffic_grade = max(0, road_grade_pct) * 14.0 + (25.0 if speed_kmh < 18 else 0.0)`
  - `driver_aggression = rolling_aggression_score * 48.0`
  - `live_wh_per_km = base_drive + ac_thermal + traffic_grade + driver_aggression`
- **Range comparison:**
  - `naive_range_km = (usable_kwh * 1000.0) / 145.0`
  - `effective_range_km = (usable_kwh * 1000.0) / live_wh_per_km`
- **Manifest Closure Inequality:**
  - `required_kwh = ((remaining_route_km * live_wh_per_km) / 1000.0) + return_hub_buffer_kwh` (buffer = `3.2 kWh`)
  - `manifest_deficit_kwh = usable_kwh - required_kwh`
  - If `< 0`, mark trailing manifest stops whose cumulative distance exceeds `effective_range_km - hub_return_km` in `stops_at_risk`.
- Impedance proxy on accel bursts (`delta_I > 15 A`): `impedance_proxy_mohm = abs(delta_V / delta_I) * 1000.0`.

### Stage 4: Passive Charger Truth & Rolling Charge-Wave Deconflicter
Join `ion.grid.chargers` with `ion.can.telemetry` keyed on charger `h3_index`:
- **Ghost Bay Detection:** Track vehicles dwelling inside charger hex (`speed_kmh < 2`) while `api_status == "AVAILABLE"`. If vehicle stays `>= 45s` simulated dwell (represents 4 min real-world compressed for demo) with `pack_current_a == 0` and exits with `delta_soc <= 0.2%`:
  - 1 distinct van -> `SUSPECT`
  - `>= 2` distinct vans -> `GHOST` (`effective_kw = 0`, blocked from routing).
- **Silent Derating Detection:** Plugged vehicle (`is_charging == True`, `soc_pct < 70`) drawing `actual_kw = abs(pack_voltage_v * pack_current_a) / 1000.0 < 0.65 * rated_kw` for 10+ seconds -> status `DERATED`, rewrite `effective_kw = actual_kw`.
- **60-Min Charge-Wave Deconflicter:**
  - Predict arrival times of vans needing charge within next 60 min.
  - Never schedule above `80% SOC` unless manifest requires it (models realistic taper: `1.0x` rated speed from `10–80%`, `0.35x` speed from `80–100%`).
  - Compute **Minimum-Viable Splash Charge**:
    `target_soc = min(80, current_soc + ((abs(deficit_kwh) + 2.5) / (40.0 * soh)) * 100)`
  - When bay queue depth `>= 2` and a charging van already meets its `target_soc`, emit `UNPLUG_NOW` directive to free the bay.

### Stage 5: Multi-Stream Decision Join
Triggered on new `ion.hazards.geofences`, `manifest_deficit_kwh < 0`, or charger status flip (`GHOST`/`DERATED`):
1. Check if approaching vehicle's next 5 route H3 hexes intersect an `ACTIVE` hazard -> apply detour penalty (`+6 to +10 km`), recompute `manifest_deficit_kwh`.
2. Rank lowest-cost valid resolution:
   - `deficit > -2.0 kWh` -> `ADVISORY` (eco-speed cap) or simple `REROUTE`.
   - `deficit <= -2.0 kWh` AND verified charger within range with `<= 15 min` total detour + splash-charge -> `PARTIAL_CHARGE` (skipping any `GHOST` bay, computing exact duration using `effective_kw`).
   - `deficit <= -2.0 kWh` AND SLA breaks -> `STOP_HANDOFF_AND_CHARGE`: find nearest partner van with `manifest_deficit_kwh >= +6.0 kWh` surplus -> transfer `stops_at_risk` + book splash-charge slot for primary van.
3. Attach structured `causal_chain[]` with measured per-stage latency in ms and transparent heuristic `est_cost_avoided_inr` (formula: `sla_penalty_inr + tow_avoidance_prob * 4500`).

## 3. Synthetic City Simulator & Interactive Chaos Bench (`services/simulator/`)
- **Cities:** Start with **Mumbai** (BKC -> Lower Parel -> Andheri corridor) and **Bengaluru** (Indiranagar -> Koramangala -> Whitefield corridor). Pre-fetch and cache real road polylines (GeoJSON from public OSRM once at setup; never hit live OSRM in the simulation loop).
- **Fleet:** 36 active EV vans (18 per city, switchable in UI) streaming at 2 Hz (~72–150 ev/s steady; spikes to 400+ ev/s during chaos tests).
- **Mandatory Chaos Bench HTTP Endpoints** (called by frontend `SIMULATE FAULT` tray — MUST inject real events into Kafka/Condense, never mock frontend state):
  1. `POST /chaos/single-car-bump` — 1 van spikes `z_shock_g = 2.4`. Proves Condense suppresses false positives (0 geofences spawned).
  2. `POST /chaos/swarm-hazard` — 3 probe vans hit target corridor hex within 10s -> spawns ephemeral H3 hazard -> triggers approaching `VAN-14` deficit -> triggers stop-handoff + verified charger reroute.
  3. `POST /chaos/ghost-charger` — Marks nearest hub `AVAILABLE` in API while 2 probe vans dwell at `0 A` and leave -> hub flips to `GHOST` -> incoming van's route snaps to backup verified hub.
  4. `POST /chaos/afternoon-charge-cliff` — Drops 6 vans into overlapping 2 PM depletion wave -> triggers Charge-Wave Deconflicter splash-and-dash staggering + `UNPLUG_NOW`.
  5. `POST /chaos/corrupt-can-and-tunnel` — Fires 40 corrupt CAN/GPS packets + 25 out-of-order tunnel-reconnect packets (`ts = now - 90s`) -> DLQ climbs cleanly while live map remains glitch-free.
