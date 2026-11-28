> PARTLY SUPERSEDED — see 05-AMENDMENT-v2.md

# ION — Frontend Design & Experience Specification

## 1. Visual Direction (STRICT ANTI-AI-SLOP)
Inspect `/docs/ui-refs/` first.
> **IMPORTANT:** The files inside `/docs/ui-refs/` demonstrate **mood, daylight lighting, warm matte paper surfaces, tactile pills, and restraint ONLY**. They are NOT wireframes and NOT layouts to copy 1:1. Do NOT cram everything onto one screen. If you need design references for `Charge Waves`, `Vehicle Twin`, or `Stream DAG`, STOP and ask the user with a description of the target look + search keywords.

### Design Tokens
- **Theme:** Architectural daylight diorama — **NO dark mode, NO neon glow, NO purple/cyan SaaS gradients, NO fake AI chat bubbles.**
- **Surfaces:**
  - Warm matte paper card: `#F5F4EF` (radius `18px`, subtle `1px solid rgba(24,26,24,0.08)`, soft diffused shadow).
  - Secondary stone inset tile: `#EAE9E2` (radius `14px`).
  - Frosted glass floating bars/rails: `rgba(248, 248, 245, 0.76)` with `backdrop-filter: blur(18px)`.
- **Palette:**
  - Primary Ink / Active Obsidian Pill: `#181A18`
  - Secondary Muted Ink: `#636661`
  - **Action Chartreuse (Reserved STRICTLY for live Condense interventions & CTAs):** `#DCF376`
  - **Terracotta Coral (Confirmed Hazards / Deficit / Ghost Chargers):** `#E46A4D`
  - **Periwinkle (Swarm Probes / Handoff Partners):** `#8D84F2`
  - **Muted Sage (Verified Healthy / Optimal Charger):** `#6E9E75`
- **Typography:**
  - Display & UI: `Instrument Sans` or `Plus Jakarta Sans` (light/regular weights for calm editorial headings—never heavy bold shouting).
  - Telemetry & Micro-labels: `JetBrains Mono` uppercase with `::` prefix (e.g., `:: LIVE DISPATCH`, `:: SWARM CONSENSUS`), mandatory `font-variant-numeric: tabular-nums`.
- **Whitespace Rule:** Keep >= 55–60% of viewport breathing on map and studio screens.

## 2. Navigation Shell
- **Slim frosted left icon rail** (city switcher: `BLR` / `MUM`, quick view icons, audio/pause toggle).
- **Top-left brand capsule:** `* :: ION` with live subtle green heartbeat dot.
- **Top-center floating frosted bar:** Active obsidian pill switching between 4 focused views + compact live Condense telemetry badge (`142 ev/s · 68ms · DLQ 0`).
- **Zero login screen.** App lands immediately on live `Live Map`.

## 3. Four Focused Views

### View 1: `Live Map` (Spatial Operations)
- **Full-bleed 3D daylight city map:** `MapLibre GL` custom warm-stone daylight style with extruded matte 3D buildings, soft sun shadows, pale horizon mist + `deck.gl` overlay layers.
- **On-Map Geometry:**
  - Sleek directional EV van markers gliding smoothly (interpolated at 60fps between WS ticks).
  - **Ephemeral H3 Hazards:** Softly extruded translucent terracotta hexagonal prisms rising from the road with vertical stem-pin + tiny floating white `TTL 02:10` pill.
  - **Charger Stem-Pins:** Rounded pastel icon caps (`60 kW` sage when verified; flips to terracotta crossed-out `GHOST` or amber `22 kW DERATED` when fleet audit overrides API).
  - **Action Arcs:** Crisp white dashed curved paths linking handoff vans or diverted charging routes with tiny floating white route pills (`4.2 km`, `11m · 61%`).
- **Floating Chrome:**
  - Left airy editorial stack: Title (`Fleet Pulse` + city selector), search (`SEARCH VAN OR HEX`), compact pastel layer filter chips (`HAZARDS`, `DEFICITS`, `CHARGERS`, `HANDOFFS`), and 2 quiet stone KPI tiles (`ACTIVE VANS`, `LIVE HAZARDS`).
  - Bottom-center obsidian pill: `SIMULATE FAULT ▸` — expands sleek horizontal 5-button Chaos Bench tray calling the simulator's live Kafka endpoints.
  - Bottom-right **Chartreuse Spotlight Card (`#DCF376`):** Appears *only* when a live dispatch action fires (`:: LIVE DISPATCH`, crisp headline, saved SLA/cost tag, click to fly camera or open `Vehicle Twin`).

### View 2: `Charge Waves` (2 PM Cliff & Charger Truth Runway)
- Dedicated horizontal **Airport-Gate Style Charger Runway Timeline** (next 60 minutes) for all city hubs.
- Shows live bay occupancy, **Taper Zone Warning** (`>80% SOC` hatched band), scheduled **Splash-and-Dash** partial charge blocks (`24% -> 61% · 11m`), and `UNPLUG NOW` chartreuse pills when a van finishes its minimum viable kWh.
- Right rail: **Charger Truth Audit Table** comparing `API Claimed` vs `Fleet Verified` status & `Effective kW` with live probe evidence chips.
- Top summary strip: Queue wait avoided (min), active bays verified vs quarantined, avg partial-charge time.

### View 3: `Vehicle Twin` (Energy Closure & 3D Cutaway)
- **Left 58% — Daylight Studio 3D Cutaway (`React Three Fiber`):**
  - Clean matte clay + subtle technical wireframe EV van on warm `#ECECE6` studio plinth (soft shadow, smooth orbit).
  - Interactive battery pack floor showing live cell/module thermal shift (sage -> amber -> terracotta) + concentric ground rings comparing **Naive SOC Range** (dashed stone) vs **ION Effective Range** (solid ink/lime).
- **Right 42% — Frosted Editorial Telemetry Stack:**
  - `:: MANIFEST ENERGY CLOSURE` — Visual route stop bar showing each remaining stop in sequence; stops past live reachable range turn terracotta (`AT RISK`) and smoothly re-bind to sage when shed to a partner van.
  - `:: LIVE WH/KM BREAKDOWN` — Stacked horizontal proportion bar (`Base Drive` / `AC & Thermal` / `Traffic & Grade` / `Driver`) so ops see *why* range dropped.
  - `:: ELECTRICAL & THERMAL` — Crisp charcoal sparklines (`pack_temp_c`, `impedance_proxy_mohm`, `soc_pct`).
  - `:: ACTIVE DISPATCH` — Chartreuse action card if intervention active, with transparent formula breakdown.

### View 4: `Stream DAG` (Condense Proof & Lineage Room)
- **Top Half — Live Interactive Condense DAG Canvas:** Clean dotted stone canvas rendering the 5 Condense stages + 8 Kafka topics as rounded white nodes with live `msg/s` and stage latency (`ms`) pulsing along dashed connectors.
- **Bottom Split:**
  - Left (`:: CAUSAL TRACE LEDGER`): Clickable real-time event chains (`Swarm` -> `Closure` -> `Charger Truth` -> `Dispatch`). Clicking any chip reveals syntax-highlighted raw Kafka JSON.
  - Right (`:: DLQ & WATERMARK QUARANTINE`): Live feed of rejected frames with reason pills (`GPS_TELEPORT`, `PHYSICS_OOB`, `LATE_TUNNEL_BACKFILL`) + raw payload inspector.

## 4. WebSocket Contract (`services/ws-bridge/`)
Single multiplexed endpoint: `ws://localhost:8000/ws/stream?city=bengaluru`
Every frame emitted to browser:
```json
{
  "type": "TWIN_UPDATE | HAZARD_UPDATE | CHARGER_UPDATE | DISPATCH_ACTION | DLQ_EVENT | PIPELINE_METRICS",
  "ingest_ts_ms": 1764321003480,
  "e2e_latency_ms": 74,
  "payload": {}
}
```
Include `GET /api/snapshot?city=bengaluru` for instant hydration on page load so map never opens blank.
