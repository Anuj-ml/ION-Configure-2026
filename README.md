# ION — Real-Time EV Fleet Dispatcher Console & AI Copilot

**Configure 2026 Hackathon Submission** · **Team - Tensors** · Condense + Kafka + Groq  
**License:** [MIT](LICENSE)

> **Sandbox & Safety Disclaimer:** ION uses synthetic fleet telemetry only (`SANDBOX` mode). It issues dispatch and routing recommendations for human/policy review only and performs zero real vehicle, charger, or hardware control.

---

## Submission Details

- **Team Name:** Tensors
- **Team ID / Members / Contact:** *(Fill in on the official Configure 2026 Google Form before submitting)*
- **Target User:** EV last-mile fleet shift dispatcher (18-van Mumbai monsoon delivery fleet; Bengaluru corridor preset also supported)
- **Mobility Domain:** EV battery & charging intelligence · Fleet management · Geofencing & real-time alerts · Logistics & last-mile optimization
- **Condense Workspace:** `Tensors` (Workspace ID `203`, Org `Configure`) — `https://app.condense.io/pipelines` (pipeline code in [`condense-transforms/`](condense-transforms/))
- **Demo Video:** *(Add public link ≤ 5 min before submitting)*

---

## Problem & Solution

### Problem
Conventional fleet dashboards display static telemetry ("85 km dashboard range") instead of operational truth. During monsoon shifts, A/C draw, traffic congestion, and flooded detours cut real-world EV range by 35–45%. Meanwhile, third-party charger APIs frequently report dead hubs as `AVAILABLE`, and naive alert feeds flood dispatchers with low-value noise.

### Why Real Time Matters
- **Road hazards live for minutes:** Waterlogging at Andheri Subway must be confirmed via multi-van swarm consensus within 60 seconds and decayed as traffic clears.
- **Battery margin shifts sub-second:** Effective `Wh/km` changes continuously with speed, elevation grade, A/C load, and detour distance.
- **Ghost chargers must be caught before dispatch:** Passive fleet dwell telemetry (`0 A` draw at an `AVAILABLE` bay) flags `GHOST` chargers before the next low-SOC van routes there.

### Solution
ION pairs a **5-stage Condense streaming pipeline** with a **grounded AI dispatch copilot** (`services/agent/`) and a **tactile React + Deck.gl dispatcher console** (`apps/web/`). Condense owns 100% of real-time stream processing, digital-twin energy math, swarm hazard consensus, passive charger verification, and noise-suppressed action generation; the AI copilot is strictly read-only on Condense outputs to explain priorities, answer grounded questions, draft localized driver/customer comms (`English / हिंदी / मराठी`), and enforce deterministic autopilot guardrails.

---

## Architecture

```
Data Generator (services/simulator :8001)
  │  18 EV vans (CAN telemetry, GPS, fleet jobs, charger feeds — synthetic)
  ▼
Shared Kafka Cluster (tensors_ion.can.telemetry, tensors_ion.fleet.jobs, tensors_ion.grid.chargers)
  │
  ▼
Condense Pipeline (condense-transforms/ — Workspace: Tensors #203)
  ├── Stage 1: Gatekeeper, DLQ & 15s Watermark ──► tensors_ion.dlq.malformed
  ├── Stage 2: H3 Res-9 Swarm Consensus + places.json ──► tensors_ion.hazards.geofences
  ├── Stage 3: Vehicle Energy Twin (shortfall_km, breach_eta_min) ──► tensors_ion.vehicle.twins
  ├── Stage 4: Passive Charger Truth (GHOST/DERATED) & 60m Waves ──► tensors_ion.chargers.truth
  └── Stage 5: Multi-Stream Decision Join + Noise Suppression ──► tensors_ion.actions.dispatch
  │
  ▼
WS Bridge (services/ws-bridge :8000) ◄──► Dispatcher Ack (tensors_ion.actions.ack)
  │                 │
  │ /ws/stream      │ Read-only mirror (/api/snapshot + /ws/stream)
  ▼                 ▼
React Console (apps/web :5173) ◄── ION Agent (services/agent :8002, SSE + Groq)
```

### How Condense Is Used
- **100% Stream Logic on Condense:** All 5 pipeline stages (`condense-transforms/pipeline.py` & `condense-transforms/main.py`) run as real-time streaming transforms on Condense-managed Kafka topics.
- **9 of 10 Max Topics Used:** Strictly stays within the Configure 2026 workspace limit (≤ 10 connectors/topics); the AI agent adds zero Kafka topics.
- **Judge Access:** The full Condense pipeline implementation and unit tests are in [`condense-transforms/`](condense-transforms/). Judges can inspect the live pipeline in workspace `Tensors` (`ID: 203`) at `https://app.condense.io/pipelines` or run `condense-transforms/main.py` locally against the shared Kafka cluster using their team/judge credentials.

---

## Architecture Diagrams & Live Console Screenshots

> Full diagram pack: [`tensors.zip`](tensors.zip) · Multi-page PDF: [`submission/ION-diagrams.pdf`](submission/ION-diagrams.pdf) · Editable sources: [`submission/sources/`](submission/sources/)

### System Architecture & Condense Pipeline

![ION System Architecture & Trust Boundary](submission/diagrams/01-architecture-diagram.png)

![Condense 5-Stage Stateful Pipeline](submission/diagrams/02-condense-pipeline.png)

<details>
<summary>More Architecture &amp; Physics Diagrams (03–09)</summary>

- **Kafka Topic Map (9 of 10):** ![Kafka Topic Map](submission/diagrams/03-kafka-topic-map.png)
- **Hazard-to-Dispatch Sequence:** ![Hazard-to-Dispatch Sequence](submission/diagrams/04-hazard-to-dispatch-sequence.png)
- **State Machines (Hazard, Action, Charger Truth):** ![State Machines](submission/diagrams/05-state-machines.png)
- **ION AI Agent Architecture &amp; Policy Gate:** ![ION Agent Architecture](submission/diagrams/06-agent-architecture.png)
- **Passive Charger Truth &amp; 60m Charge Waves:** ![Charger Truth and Waves](submission/diagrams/07-charger-truth-and-waves.png)
- **Vehicle Energy Twin &amp; Manifest Closure:** ![Energy Closure](submission/diagrams/08-energy-closure.png)
- **Dispatcher Workflow (4 Questions):** ![Dispatcher Flow](submission/diagrams/09-dispatcher-flow.png)

</details>

### Live Frontend Screenshots (`1920×1080`)

| Console (Active Hazard + Action Queue + Briefing) | Ask ION (Grounded Q&amp;A + Evidence Chips) |
|---|---|
| ![Console Active Hazard](submission/screens/01-console-active-hazard.png) | ![Ask ION](submission/screens/05-ask-ion.png) |

| Chargers (60m Wave Gantt + Ghost Hub Audit) | Van Detail (Dashboard vs Reality Range) |
|---|---|
| ![Chargers View](submission/screens/02-chargers.png) | ![Van Detail View](submission/screens/03-van-detail.png) |

![Under the Hood — 5-Stage DAG, 9/9 Topics, DLQ & Agent Trace](submission/screens/04-under-the-hood.png)

---

## Tech Stack

| Layer | Technology | Location |
|---|---|---|
| **Streaming Backbone** | Condense, Kafka (`confluent-kafka` / `SASL_PLAINTEXT` + `SCRAM-SHA-512`), H3 | [`condense-transforms/`](condense-transforms/) |
| **Synthetic Data Generator** | Python, FastAPI, Uvicorn | [`services/simulator/`](services/simulator/) |
| **WebSocket / REST Bridge** | Python, FastAPI, WebSockets, Kafka consumer/producer | [`services/ws-bridge/`](services/ws-bridge/) |
| **AI Dispatch Copilot** | Python, FastAPI, SSE, Pydantic, OpenAI SDK → Groq (`openai/gpt-oss-120b`, fallback `qwen/qwen3.8-27b`, deterministic `RULES` fallback) | [`services/agent/`](services/agent/) |
| **Frontend Console** | React 19, TypeScript, Vite 6, Tailwind CSS v4, Deck.gl 9, MapLibre GL 5, h3-js, Framer Motion, Lucide | [`apps/web/`](apps/web/) |

---

## Configuration Variables

Copy `.env.example` to `.env` and fill in your own credentials (never commit `.env` or secret values):

| Variable | Description | Example / Default |
|---|---|---|
| `CONDENSE_CONSOLE_URL` | Condense console base URL | `https://console.condense.io` |
| `CONDENSE_WORKSPACE_URL` | Condense pipelines URL | `https://app.condense.io/pipelines` |
| `CONDENSE_WORKSPACE_NAME` | Condense workspace name | `Tensors` |
| `CONDENSE_WORKSPACE_ID` | Condense workspace ID | `203` |
| `CONDENSE_ORG` | Condense organization | `Configure` |
| `KAFKA_BOOTSTRAP_SERVERS` | Shared hackathon Kafka broker | `20.219.168.118:9093` |
| `KAFKA_SECURITY_PROTOCOL` | Kafka security protocol | `SASL_PLAINTEXT` |
| `KAFKA_SASL_MECHANISM` | Kafka SASL mechanism | `SCRAM-SHA-512` |
| `KAFKA_USERNAME` | Team Kafka ACL username | `tensors` |
| `KAFKA_PASSWORD` | Team Kafka password *(secret)* | `CHANGE_ME` |
| `KAFKA_CLIENT_ID` | Kafka client identifier | `ion-local` |
| `KAFKA_TOPIC_PREFIX` | Team ACL topic prefix | `tensors_` |
| `SIMULATOR_PORT` | Simulator HTTP port | `8001` |
| `WS_BRIDGE_PORT` | WS Bridge HTTP/WS port | `8000` |
| `AGENT_PORT` | ION Agent HTTP/SSE port | `8002` |
| `VITE_WS_URL` | Frontend WebSocket URL | `ws://localhost:8000/ws/stream` |
| `VITE_API_URL` | Frontend REST bridge URL | `http://localhost:8000` |
| `VITE_SIM_URL` | Frontend simulator control URL | `http://localhost:8001` |
| `VITE_AGENT_URL` | Frontend ION Agent URL | `http://localhost:8002` |
| `GROQ_API_KEY` | Groq API key *(secret, server-side only)* | `CHANGE_ME` |
| `FORCE_PRIMARY_FAIL` | Set `1` to test 429 fallback to backup model | `0` |

---

## Build, Setup & Run Instructions

### Prerequisites
- **Python 3.11+**
- **Node.js 18+** and **npm**
- Condense / Kafka credentials (team prefix + password)
- Groq API key (optional; without it, ION runs cleanly in `RULES · LLM offline` deterministic mode)

### 1. Configure Environment
```powershell
cp .env.example .env
# Edit .env and set KAFKA_PASSWORD and GROQ_API_KEY
```

### 2. Install Dependencies
```powershell
python -m venv .venv
.venv\Scripts\pip install -r services/simulator/requirements.txt
.venv\Scripts\pip install -r services/ws-bridge/requirements.txt
.venv\Scripts\pip install -r services/agent/requirements.txt
.venv\Scripts\pip install -r condense-transforms/requirements.txt
npm --prefix apps/web install
```

*(On macOS/Linux, replace `.venv\Scripts\pip` with `.venv/bin/pip` and `.venv\Scripts\python.exe` with `.venv/bin/python`.)*

### 3. Build & Verify Everything
```powershell
.venv\Scripts\python.exe condense-transforms\test_pipeline.py
.venv\Scripts\python.exe services\simulator\test_simulator.py
.venv\Scripts\python.exe services\ws-bridge\test_bridge.py
.venv\Scripts\python.exe services\agent\test_agent.py
npm --prefix apps\web run build
```

### 4. Start All Services

**Windows (1-click PowerShell):**
```powershell
.\start-ion.ps1
```
This launches Simulator (`:8001`), WS Bridge (`:8000`), ION Agent (`:8002`), and Vite (`:5173`), then opens `http://localhost:5173/`.

**Manual / Cross-Platform (4 terminals + optional local Condense runner):**
```bash
# Terminal 1 — Synthetic Data Generator (:8001)
.venv/bin/python services/simulator/main.py

# Terminal 2 — WS Bridge (:8000)
.venv/bin/python services/ws-bridge/main.py

# Terminal 3 — ION AI Agent (:8002)
.venv/bin/python services/agent/main.py

# Terminal 4 — React Console (:5173)
npm --prefix apps/web run dev -- --port 5173 --strictPort

# Optional (if running Condense transforms locally instead of hosted Condense)
.venv/bin/python condense-transforms/main.py
```

---

## Data Generator & 60-Second Demo Reproduction

The synthetic data generator in [`services/simulator/`](services/simulator/) streams realistic Mumbai monsoon EV fleet telemetry (18 vans, CAN SoC/SoH/power, GPS coordinates along Mumbai corridors, delivery manifests, and charger bay telemetry) into Kafka.

1. Open `http://localhost:5173/` once all 4 services are running.
2. **Shift Briefing (Home):** Confirms fleet status (`17 of 18 vans on track; 1 watch item`).
3. **Swarm Hazard (Waterlogging):** Open `DEMO CONTROLS` → click `Swarm Hazard`. Three vans lock `Andheri Subway · WATERLOGGING`, `VAN-32` enters deficit, and the briefing flips to `ACTION` with `IF IGNORED` consequence and deadline.
4. **Action Queue + Comms Drafts:** Inspect `IF IGNORED`, click `DRAFT` (generates localized Marathi/Hindi/English driver message + customer notices + ops log), then click `APPROVE`. `VAN-32` reroutes, hands off tail stops, and `SAVED TODAY ₹` increments.
5. **Ask ION + Ghost Charger:** Trigger `Ghost Charger` in `DEMO CONTROLS`, then ask ION: *"Which chargers can I trust right now?"* Tool trace and clickable evidence chips highlight `GHOST` vs `VERIFIED` hubs.
6. **Autopilot:** Toggle `AUTOPILOT ON` (with kill switch). Low-risk advisories auto-approve under policy; stop handoffs escalate to the dispatcher.
7. **Under the Hood:** Inspect the 5-stage Condense DAG, per-stage `TRANSFORM ms`, 9/9 Kafka topics, DLQ, and the last 20 Agent LLM calls.

---

## Agent Prompt to Build and Start the Project

Copy and paste this prompt into an AI coding agent (e.g., Antigravity, Claude Code, Cursor) opened at the repository root:

```text
Set up, verify, build, and start the ION Configure 2026 project in this workspace:
1. Check that `.env` exists (if missing, copy `.env.example` to `.env` and ask me for `KAFKA_PASSWORD` and `GROQ_API_KEY` before starting services).
2. Create `.venv` if needed and install Python dependencies from:
   - `services/simulator/requirements.txt`
   - `services/ws-bridge/requirements.txt`
   - `services/agent/requirements.txt`
   - `condense-transforms/requirements.txt`
3. Install frontend dependencies with `npm --prefix apps/web install`.
4. Run all verification tests and the frontend production build:
   - `condense-transforms/test_pipeline.py`
   - `services/simulator/test_simulator.py`
   - `services/ws-bridge/test_bridge.py`
   - `services/agent/test_agent.py`
   - `npm --prefix apps/web run build`
5. Start the 4 local services (`services/simulator/main.py` on :8001, `services/ws-bridge/main.py` on :8000, `services/agent/main.py` on :8002, and `apps/web` Vite dev server on :5173) or run `.\start-ion.ps1` on Windows.
6. Verify `/agent/health` on `:8002` returns `ok: true` and report the running URLs.
```

---

## Model Routing, Guardrails & Limitations

- **Model Routing (`services/agent/router.py`):**
  - Primary: `openai/gpt-oss-120b` (`reasoning_effort: "low"` for briefings/drafts/autopilot; `"medium"` for Ask ION).
  - Backup: `qwen/qwen3.8-27b` (auto-promoted at startup if primary is unavailable, or on `429`/5xx/timeout).
  - Circuit Breaker: Opens for 60s after 3 consecutive non-rate-limit primary failures.
  - Last Resort: Deterministic rule engine (`RULES · LLM offline`) so no panel is ever blank.
- **Autopilot Policy (Code-Enforced):** Auto-approves *only* when `action_type ∈ {ADVISORY, PARTIAL_CHARGE}`, `est_loss_inr ≤ 2000`, target charger is `VERIFIED`, and no stop handoff is involved.
- **Challenges & Limitations:**
  - Groq free-tier TPM (`8,000` TPM per model) required compacting `get_open_actions` payloads (capped to top 12), throttling background autopilot LLM calls (10s cooldown), and excluding `429` from tripping the 60s circuit breaker.
  - Telemetry, road hazards, and charger states are synthetic (`SANDBOX` mode) and not connected to live fleet hardware.
- **Next Steps:** Connect real OCPP charger webhooks and vehicle CAN adapters via Condense connectors, persist action audit logs to PostgreSQL/TimescaleDB, and expand corridor presets beyond Mumbai and Bengaluru.

---

## Declarations (Reused Code, Assets, Licenses & AI Tools)

- **Open-Source Libraries & Assets:**
  - Python: FastAPI, Uvicorn, Pydantic, HTTPX, OpenAI Python SDK, python-dotenv, `confluent-kafka`, `h3` (MIT / Apache-2.0 / BSD licenses).
  - Frontend: React 19, Vite, Tailwind CSS, Deck.gl, MapLibre GL, `h3-js`, Framer Motion, Lucide Icons (MIT / Apache-2.0 licenses).
  - Map data / corridor presets: Synthetic Mumbai & Bengaluru coordinates generated for this hackathon.
- **AI Tools Used (Disclosed per Configure 2026 Rules):**
  - **Antigravity / LLM coding assistants:** Used to scaffold boilerplate UI components, FastAPI endpoints, Groq routing/fallback logic, and documentation. All generated code was reviewed, edited, and verified locally against unit tests (`test_pipeline.py`, `test_simulator.py`, `test_bridge.py`, `test_agent.py`), `vite build`, and live service checks. No event credentials, personal data, or other teams' code were shared with external tools.
- **Outside Help:** None outside Team Tensors and official Configure 2026 starter resources.
