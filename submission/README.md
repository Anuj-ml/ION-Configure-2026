# ION — Architecture & System Diagram Pack (`tensors.zip`)

**Configure 2026 Hackathon Submission · Team Tensors**  
**Snapshot Date:** 2026-11-29 · **Git Commit:** `__COMMIT_HASH__`  
**Disclaimer:** All fleet telemetry, routes, deliveries, charger feeds, and dispatch interventions are **100% synthetic and sandbox-only**. ION performs zero real vehicle, charger, or hardware control.

---

## Recommended Reading Order (Under 3 Minutes)

Start with the 4 Tier-1 diagrams to understand the system end-to-end:

1. **`diagrams/01-architecture-diagram.png`** — Trust boundary (on Condense vs outside Condense), all 4 services, 9 Kafka topics, Groq copilot, and the closed human/policy-gated ack loop.
2. **`diagrams/02-condense-pipeline.png`** — All 5 Condense stages (`Gatekeeper`, `H3 Swarm Consensus`, `Vehicle Energy Twin`, `Charger Truth + Wave Engine`, `Decision Join`), DLQ reject reasons, state held, and exact thresholds from `condense-transforms/pipeline.py`.
3. **`diagrams/04-hazard-to-dispatch-sequence.png`** — End-to-end sequence from 3-van shock/ABS trigger to `LOCKED` hazard, twin deficit, `PROPOSED` action with `if_ignored`, human `APPROVE`, simulator compliance, and `RESOLVED` realized savings (plus 1-car bump rejection).
4. **`diagrams/06-agent-architecture.png`** — Read-only `AgentStateCache`, 6 read tools, 4 copilot surfaces (`Briefing`, `Ask ION`, `Comms Drafts`, `Autopilot`), Groq router (`openai/gpt-oss-120b` -> `qwen/qwen3.8-27b` -> `RULES`), circuit breaker, evidence verification, and code-enforced Autopilot policy gate.

### Tier 2 & Tier 3 Reference Diagrams

5. **`diagrams/03-kafka-topic-map.png`** — Table of all 9 Kafka topics (key, direction, producer, consumers, purpose, live rates).
6. **`diagrams/05-state-machines.png`** — Exact state transitions and thresholds for Hazards, Dispatch Actions, and Charger Truth.
7. **`diagrams/07-charger-truth-and-waves.png`** — Ghost-bay (`6s` 0 A dwell) and silent-derate (`8s` <65% rated kW) detection, minimum-viable splash-charge math (<=80% taper cap), and `UNPLUG_NOW`.
8. **`diagrams/08-energy-closure.png`** — Stage 3 physics `Wh/km` decomposition, manifest closure math, and a live-measured worked example from running `VAN-32` ("Dashboard 84.8 km vs Reality 48.4 km").
9. **`diagrams/09-dispatcher-flow.png`** — The shift dispatcher's four operational questions mapped to `apps/web/` React components.

Also included:
- **`ION-diagrams.pdf`** — All 9 diagrams combined in reading order.
- **`sources/`** — Standalone editable HTML/SVG sources (`01..09`) + `_theme.css` + bundled local fonts.
- **`screens/`** — 5 live `1920x1080` screenshots captured from the running app during live Chaos Bench scenarios (`Console`, `Chargers`, `Van Detail`, `Under the Hood`, `Ask ION`).

---

## Color Legend

| Color | Hex | Meaning |
|---|---|---|
| Chartreuse | `#DCF376` | Condense-owned pipeline stages & live interventions |
| Stone | `#EAE9E2` | Outside-Condense services (`simulator`, `ws-bridge`, `apps/web`) |
| Periwinkle | `#8D84F2` | ION AI Agent (`services/agent`, read-only mirror + gated ack) |
| Terracotta | `#E46A4D` | Hazards, DLQ quarantine, ghost chargers, energy deficits |
| Sage | `#6E9E75` | Verified chargers, healthy vans, approved/resolved actions |
| Amber | `#F2B544` | Derated/suspect chargers, pending hazards, fallback model |
| Ink (filled) | `#181A18` | Human dispatcher actions & override controls |
| Mono Pills | `#F5F4EF` | Kafka topics (`${TOPIC_PREFIX}ion.*`) |

---

## Code-vs-Docs Verification Notes

Every diagram was verified against the actual source code and running services:
- **Groq model order:** `services/agent/router.py` uses `openai/gpt-oss-120b` as primary and `qwen/qwen3.8-27b` as backup (with deterministic `RULES · LLM offline` fallback), superseding earlier `docs/06` order.
- **Topic budget:** 9 active topics (`9/10` cluster cap, `9/9` ION budget per `StreamDagView.tsx` & `docs/05`).
- **Omitted unshipped doc items:** 3D van cutaway (`@react-three/fiber`), battery cell thermal grid, and `/api/replay` scrubber did not ship in `apps/web` or `services/ws-bridge` and are omitted per truth rules.
- **Live measurements:** Bridge live run measured `76 ev/s` (`72/s` CAN) and `~302 ms` E2E Kafka+network latency; Groq fallback observed at `~2.5 s` on `qwen/qwen3.8-27b` after HTTP 429 on primary.
