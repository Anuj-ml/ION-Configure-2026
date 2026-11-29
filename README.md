# ION — Real-Time EV Fleet Dispatcher Console & AI Copilot

**Configure 2026 Hackathon** · Team Tensors · Condense + Kafka + Groq  
**Disclaimer:** *Uses synthetic fleet telemetry only (`SANDBOX` mode). ION issues dispatch/routing recommendations only and performs zero real vehicle or hardware control.*

---

## Who It's For
**Shift dispatcher** managing an **18-van EV last-mile delivery fleet in Mumbai** during a monsoon shift.  
Their job is getting every van through its delivery manifest on time—with zero strandings—while avoiding flooded/potholed roads and dead chargers.

## Problem
Fleet dashboards show raw telemetry ("85 km dashboard range") instead of operational truth. Monsoon A/C draw, traffic, and road detours cut real-world range by 35–45%, unverified charger APIs report dead bays as `AVAILABLE`, and naive alert feeds flood dispatchers with low-value noise.

## Why Real Time Matters
- **Road hazards live for minutes:** Waterlogging at Andheri Subway must be detected from 3 vans within 60 seconds and decayed as traffic clears.
- **Battery margin shifts every traffic jam:** Effective `Wh/km` changes sub-second with speed, grade, A/C load, and detours.
- **Dead chargers must be caught before dispatch:** Fleet dwell telemetry (`0 A` at an `AVAILABLE` hub) flags `GHOST` chargers before the next low-SOC van drives there.

---

## 60-Second Demo Path
1. **Console (home):** Shift Briefing answers *"Is my fleet OK?"* (`17 of 18 vans on track; 1 watch item`).
2. **Swarm Hazard (Waterlogging):** Open `DEMO CONTROLS` → trigger `Swarm Hazard`. 3 vans lock `Andheri Subway · WATERLOGGING`, `VAN-32` drops into deficit, and the briefing flips to `ACTION` with `IF IGNORED` consequence and deadline.
3. **Action Queue + Comms Drafts:** Inspect `IF IGNORED`, click `DRAFT` (generate Marathi driver message + customer notices + ops log), click `APPROVE`. `VAN-32` reroutes, hands off stops to `VAN-25`, and savings tick up (`SAVED TODAY ₹`).
4. **Ask ION + Ghost Charger:** Trigger `Ghost Charger`, then ask ION *"Which chargers can I trust right now?"* Tool trace (`checked 4 chargers · 1 hazards`) and clickable evidence chips highlight `GHOST` vs `VERIFIED` hubs.
5. **Autopilot:** Toggle `AUTOPILOT ON` (with visible kill switch). Low-risk advisories auto-approve (`Approved by ION Agent — <reason>`); complex stop handoffs escalate to the dispatcher.
6. **Under the Hood:** View the 5-stage Condense DAG, per-stage `TRANSFORM ms`, 9/9 Kafka topics, DLQ, and the last 20 Agent LLM calls (including live `429` fallback test).

---

## Architecture (Condense Stream Backbone + AI Agent Layer)

```
Simulator (FastAPI :8001) ──► Kafka (tensors_ion.can.telemetry, fleet.jobs, grid.chargers)
                                 │
                                 ▼
                    Condense Pipeline (tensors-ion)
                    ├── Stage 1: Gatekeeper, DLQ & 15s Watermark ──► ion.dlq.malformed
                    ├── Stage 2: H3 res-9 Swarm Consensus + places.json ──► ion.hazards.geofences
                    ├── Stage 3: Vehicle Energy Twin (shortfall_km, breach_eta_min) ──► ion.vehicle.twins
                    ├── Stage 4: Passive Charger Truth (GHOST/DERATED) & 60m Waves ──► ion.chargers.truth
                    └── Stage 5: Multi-Stream Decision Join + Noise Suppression ──► ion.actions.dispatch
                                 │
                                 ▼
                    WS Bridge (FastAPI :8000) ◄──► Dispatcher Ack (ion.actions.ack)
                         │               │
            /ws/stream   │               │ Read-only mirror (/api/snapshot + /ws/stream)
                         ▼               ▼
              React Console (:5173) ◄── ION Agent (FastAPI :8002, SSE)
```

- **Condense owns 100% of stream logic** (all 5 stages, noise suppression, `urgency`, `if_ignored`, and `session_totals`). **9 of 10 max Kafka topics** used (none added by the agent).
- **ION Agent (`services/agent/`)** is strictly read-only on Condense outputs; it explains, answers via grounded tools, drafts localized comms (`English / हिंदी / मराठी`), and under strict code-enforced policy auto-approves low-risk actions.

---

## Model Routing & Guardrails (`services/agent/`)
- **Provider:** Groq OpenAI-compatible API (`https://api.groq.com/openai/v1`, `GROQ_API_KEY` kept strictly server-side in `.env`).
- **Primary:** `qwen/qwen3.8-27b` (`reasoning_effort: "low"` for briefings/drafts/autopilot; `"medium"` for Ask ION).
- **Backup:** `openai/gpt-oss-120b` (auto-promoted at startup via `GET /openai/v1/models` if primary is unavailable).
- **Fallback & Circuit Breaker:** Falls back on HTTP `429`/5xx, timeout (`6s` briefing, `15s` chat), malformed tool call, or schema validation failure after 1 repair retry. After **3 consecutive primary failures**, opens a **60s circuit breaker** to the backup before retrying primary.
- **Last Resort:** Deterministic rule engine (`RULES · LLM offline`) so no panel is ever blank.
- **Autopilot Policy (Code-Enforced):** Auto-approves *only* when `action_type ∈ {ADVISORY, PARTIAL_CHARGE}`, `est_loss_inr ≤ 2000`, target charger is `VERIFIED`, and no stop handoff is involved. Everything else is forced to `ESCALATE`.

---

## Quick Start

```powershell
# 1. Configure .env (Kafka credentials + GROQ_API_KEY)
cp .env.example .env

# 2. Install Python deps
python -m venv .venv
.venv\Scripts\pip install -r services/simulator/requirements.txt
.venv\Scripts\pip install -r services/ws-bridge/requirements.txt
.venv\Scripts\pip install -r services/agent/requirements.txt

# 3. Install web deps
npm --prefix apps/web install

# 4. Start all 4 local services (Simulator :8001, WS Bridge :8000, Agent :8002, Web :5173)
.\start-ion.ps1
```

## Verification
```powershell
.venv\Scripts\python.exe condense-transforms\test_pipeline.py
.venv\Scripts\python.exe services\simulator\test_simulator.py
.venv\Scripts\python.exe services\ws-bridge\test_bridge.py
.venv\Scripts\python.exe services\agent\test_agent.py
npm --prefix apps\web run build
```
