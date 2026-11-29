# ION V3 — 2-Minute One-Take Demo Script

1. **Console Baseline (0:00–0:20)**
   - Show persistent header: `DISPATCHER CONSOLE · Mumbai EV fleet · 18 vans · Monsoon shift (synthetic data) · SANDBOX`.
   - Point to **Shift Briefing** (`17 of 18 vans on track`, `1 WATCH` item, zero action-card spam) and the **Fleet Board** below it.

2. **Swarm Hazard — Waterlogging (0:20–0:45)**
   - Open `DEMO CONTROLS` drawer (top-right, never covering the map) → select `waterlogging` → click **Swarm Hazard**.
   - Point out `Andheri Subway · WATERLOGGING · TTL` locking on the map from 3 probe vans, `VAN-32` pulsing, and Shift Briefing flipping to `ACTION` with a deadline.

3. **Queue Card, Marathi Draft & Approve (0:45–1:10)**
   - Read the `IF IGNORED` consequence line on `VAN-32`'s card (`strands ~X km short in ~Y min...`).
   - Click **DRAFT** → switch language to **मराठी** → show driver message ending `"follow only if safe"` + customer notices + ops log → click **SEND SIMULATED** (sandbox logged).
   - Click **APPROVE** → `VAN-32` reroutes on map (solid lime arc) and `SAVED TODAY ₹` + `SLA MIN SAVED` tick up.

4. **Ghost Charger + Ask ION (1:10–1:35)**
   - In `DEMO CONTROLS`, click **Ghost Charger** (`CHG-MUM-02` flips `GHOST` after 0 A probes).
   - Click bottom **Ask ION** dock → *"Which chargers can I trust right now?"*
   - Point out streaming **tool trace** (`checked 4 chargers...`), model chip (`QWEN3.8-27B`), and clickable **evidence chips** that fly the map.

5. **Autopilot & Kill Switch (1:35–1:48)**
   - Click **AUTOPILOT OFF** → **AUTOPILOT ON · STOP** (visible kill switch).
   - Switch right panel to **FEED** tab to show `Approved by ION Agent` for eligible low-risk actions vs `Escalated to dispatcher` for stop handoffs.

6. **Under the Hood + Condense + 429 Fallback (1:48–2:00)**
   - Open **Under the Hood** (`for judges / engineers`) beside the Condense console.
   - Show 5 Condense stages with live `TRANSFORM ms`, 9/9 Kafka topics, and **AGENT_TRACE** (click **SIMULATE 429 FALLBACK** → chip flips cleanly to `GPT-OSS-120B (FALLBACK)`).
