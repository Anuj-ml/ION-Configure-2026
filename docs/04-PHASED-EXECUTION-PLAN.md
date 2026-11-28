> PARTLY SUPERSEDED — see 05-AMENDMENT-v2.md

# ION — Phased Execution Plan & Git Push Gates

Follow strictly in order. **Commit and `git push` to `origin` after every phase once its exit gate passes.**

## Phase 0: Discovery & Repo Scaffold
- Inspect Chrome `Configure` tab group for Condense workspace URL, Kafka credentials/bootstrap/prefix, and starter kit structure.
- Create monorepo layout:
  - `condense-transforms/` (Python transforms deployed to Condense)
  - `services/simulator/` (FastAPI road-graph simulator + Chaos Bench)
  - `services/ws-bridge/` (Thin Kafka-to-WebSocket fan-out)
  - `apps/web/` (Vite React TS frontend)
- Configure `.gitignore` (ignore `.env`, `node_modules`, `.venv`, `__pycache__`) and `.env.example`.
- **Exit Gate:** Kafka connectivity test succeeds (can produce & consume 1 test message within the 8-topic budget).
- **Action:** `git commit && git push`.

## Phase 1: Synthetic City Simulator + Chaos Bench
- Pre-fetch and cache real road corridor polylines for **Bengaluru** and **Mumbai** as static JSON assets under `services/simulator/data/`.
- Implement 36-van kinematic + realistic EV physics loop (AC draw, road grade, driver aggression, battery taper >80%, charging dwell) publishing to `ion.can.telemetry`, `ion.fleet.jobs`, and `ion.grid.chargers`.
- Implement all 5 `/chaos/*` HTTP endpoints.
- **Exit Gate:** Simulator streams steady events into Condense input topics; all 5 chaos endpoints visibly inject real fault payloads.
- **Action:** `git commit && git push`.

## Phase 2: Condense Streaming Pipeline (Core Differentiator)
- Implement and deploy all 5 stages inside the **Condense workspace** (connected via Git or Condense IDE + Connectors):
  1. Gatekeeper + DLQ + 15s Watermark
  2. H3 Swarm Consensus (3+ vans / 60s)
  3. Vehicle Energy Twin & Manifest Closure
  4. Passive Charger Truth (`GHOST` / `DERATED`) & 60-min Charge-Wave Deconflicter
  5. Multi-Stream Decision Join (`ion.actions.dispatch` with `causal_chain`)
- Build `services/ws-bridge/` consuming Condense output topics and serving `/ws/stream` + `/api/snapshot`.
- **Exit Gate:** End-to-end CLI/WebSocket verification of all 5 Chaos scenarios running 100% through Condense with zero local logic shortcuts and `<= 8` topics used.
- **Action:** `git commit && git push`.

## Phase 3: Frontend Foundation + `Live Map`
- Review `/docs/ui-refs/` for feel ONLY. Set up Tailwind tokens (`#F5F4EF`, `#DCF376`, `#E46A4D`, `#181A18`, `Instrument Sans`, `JetBrains Mono`).
- Build navigation shell (left frosted rail, top brand pill, top-center glass nav + live `ev/s · ms · DLQ` HUD).
- Build `Live Map` with daylight 3D `MapLibre` + `deck.gl` smooth interpolated vans, extruded terracotta H3 hazard prisms, stem-pin chargers (`VERIFIED`/`GHOST`/`DERATED`), white dashed dispatch arcs, Chaos Bench tray, and bottom-right chartreuse `:: LIVE DISPATCH` spotlight card.
- **Exit Gate:** Triggering every Chaos button on `Live Map` drives real Condense Kafka events and updates 3D map live at 60fps with zero console errors.
- **Action:** `git commit && git push`.

## Phase 4: `Charge Waves`, `Vehicle Twin`, and `Stream DAG`
- **Before coding these 3 views:** Ask the user if they want to provide extra feel references (include short description + Dribbble/Mobbin keywords) OR confirm proceeding with the established daylight editorial token system.
- Build `Charge Waves` (60-min runway timeline, taper warning band, splash-charge blocks, `UNPLUG NOW` pills, Charger Truth Audit table).
- Build `Vehicle Twin` (R3F daylight studio cutaway van, concentric Naive vs Effective range rings, Manifest Energy Closure stop bar, Wh/km stacked breakdown, live sparklines).
- Build `Stream DAG` (interactive live Condense pipeline diagram, clickable Causal Trace Ledger with raw JSON drawer, DLQ & Watermark Quarantine inspector).
- **Exit Gate:** Seamless switching across all 4 views + Bengaluru/Mumbai toggle; all live data strictly backed by Condense WebSocket streams.
- **Action:** `git commit && git push`.

## Phase 5: Stress Test, Polish & Demo Video Readiness
- Stress test simulator at `300+ ev/s` and verify e2e latency stays `< 200 ms`, UI stays crisp, and zero memory leaks on 10-min continuous run.
- Add subtle Framer Motion spring transitions, smooth `flyTo` camera easing on Chaos triggers, and clean `README.md` with architecture diagram + 2-minute demo script (side-by-side Condense observability + ION UI).
- **Exit Gate:** Full end-to-end 2-minute demo walkthrough runs flawlessly in one take without restarts.
- **Action:** `git commit && git push`.

## Phase 6 (Optional — Only If Time Permits After Demo Video)
- Evaluate lightweight deployment (Vercel for `apps/web`, Render/Railway for `services/simulator` + `services/ws-bridge`) and optional addition of extra Indian metro corridors (Delhi NCR / Hyderabad) if bundle & simulator load stay light.
- **Action:** `git commit && git push`.
