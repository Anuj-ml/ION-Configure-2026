# ION Swarm Mobility

**Configure 2026 Hackathon** · Team Tensors · Condense + Kafka

Real-time EV fleet management platform — 36 vans across Bengaluru & Mumbai corridors, physics twins, H3 swarm hazard consensus, charger truth auditing, and multi-stream dispatch joins — all running inside Condense.

---

## Quick Start

```powershell
# 1. Copy env and fill in Kafka credentials
cp .env.example .env

# 2. Install Python deps (once)
python -m venv .venv
.venv\Scripts\pip install -r services/simulator/requirements.txt
.venv\Scripts\pip install -r services/ws-bridge/requirements.txt

# 3. Install web deps (once)
npm --prefix apps/web install

# 4. Start everything
.\start-ion.ps1
# → opens http://localhost:5173 automatically
```

---

## Architecture

```
Simulator (FastAPI :8001)
  → tensors_ion.raw_telemetry      (36 vans, 5 Hz)
  → tensors_ion.raw_charger_status (8 chargers, 1 Hz)

Condense Pipeline (tensors-ion:v1.0.0)
  Stage 1: Gatekeeper + DLQ + 15s watermark
  Stage 2: H3 res-9 Swarm Hazard Consensus (3+ vans / 60s window)
  Stage 3: Vehicle Digital Twin + manifest closure
  Stage 4: Charger Truth Audit + 60-min charge-wave deconflict
  Stage 5: Multi-stream Dispatch Join
  → tensors_ion.validated_events
  → tensors_ion.hazard_geofences
  → tensors_ion.vehicle_twins
  → tensors_ion.charger_truth
  → tensors_ion.dispatch_actions
  → tensors_ion.dlq_events

WS Bridge (FastAPI :8000)
  /ws/stream?city=bengaluru|mumbai  — live push
  /api/snapshot?city=              — hydration on load

Web UI (React + MapLibre + deck.gl :5173)
  /map   — 3D Live Map (H3 hazards, arc dispatches, charger pins)
  /waves — Charge Waves (per-hub slot timeline)
  /twin  — Vehicle Twin (SOC gauge, drain breakdown, causal chain)
  /dag   — Stream DAG (5-stage pipeline, topic rates, DLQ, latency waterfall)
```

## Kafka Topics (8 / 10 budget)

| Topic | Description |
|-------|-------------|
| `tensors_ion.raw_telemetry` | CAN bus telemetry from simulator |
| `tensors_ion.raw_charger_status` | Charger API status |
| `tensors_ion.validated_events` | Gatekeeper output |
| `tensors_ion.hazard_geofences` | H3 swarm consensus |
| `tensors_ion.vehicle_twins` | Digital twin state |
| `tensors_ion.charger_truth` | Audited charger truth + wave slots |
| `tensors_ion.dispatch_actions` | Decision join output |
| `tensors_ion.dlq_events` | Dead letter queue |

## Chaos Scenarios (5)

| Endpoint | What it does |
|----------|-------------|
| `POST /chaos/single-car-bump` | Injects a rogue GPS spike on 1 van → DLQ `GPS_TELEPORT` |
| `POST /chaos/swarm-hazard` | 3+ vans report same H3 cell → triggers `STOP_HANDOFF_AND_CHARGE` |
| `POST /chaos/ghost-charger` | Charger API says AVAILABLE but vans disagree → `GHOST` audit |
| `POST /chaos/afternoon-charge-cliff` | SOC cliff at peak demand → `UNPLUG_NOW` dispatch |
| `POST /chaos/corrupt-can-and-tunnel` | Bad CAN + GPS blackout → multi-reason DLQ burst |

## Verification

```powershell
# Phase 0
python scripts/kafka_check.py

# Phase 1
python services/simulator/verify_live.py

# Phase 2 (all 3 services must be running)
python scripts/verify_phase2.py
```
