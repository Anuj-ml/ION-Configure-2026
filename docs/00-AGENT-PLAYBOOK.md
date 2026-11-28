# ION — Autonomous Agent Playbook

Read every file in `/docs/` before writing code:
1. `00-AGENT-PLAYBOOK.md` (this file — rules, constraints, discovery)
2. `01-ARCHITECTURE-AND-KAFKA.md` (stack, <=10 topic budget, JSON schemas)
3. `02-CONDENSE-PIPELINE-AND-PHYSICS.md` (Condense DAG math, simulator, Chaos Bench)
4. `03-FRONTEND-DESIGN-SPEC.md` (anti-slop design system, 4 views, WS contract)
5. `04-PHASED-EXECUTION-PLAN.md` (phased build + git push gates)

## 1. Environment Discovery (Run First)
The user has already logged into **Condense** and the **shared Kafka cluster** inside a Chrome tab group named **`Configure`**.
- Inspect the Chrome `Configure` tab group first to extract:
  1. Condense workspace URL, team ID / mandatory Kafka topic prefix (if any), and available connectors (Kafka Input/Output, HTTP Input/Output, Custom Applications).
  2. Kafka bootstrap server, SASL/SSL credentials, and existing starter topics.
- Store all secrets strictly in `.env` (gitignored). Never commit credentials.
- If a workspace action (creating topics, deploying a Condense Custom Transform, or enabling a connector) requires a click/approval you cannot perform via browser automation, pause with exact step-by-step instructions for the user, then resume.

## 2. Hard Hackathon Constraints (Non-Negotiable)
- **Condense owns the real-time backbone:** All ingestion, sanitization/DLQ routing, H3 swarm consensus, vehicle digital-twin state, charger truth auditing, and dispatch decision joins MUST execute inside the Condense workspace pipeline. Never bypass Condense by doing stream logic inside the local frontend or WebSocket bridge.
- **Kafka topic cap <= 10:** The cluster has a hard limit of 10 topics. ION is strictly budgeted to **8 topics max** (see `01-ARCHITECTURE-AND-KAFKA.md`). Do not create extra scratch topics.
- **True real-time only:** Zero batch/cron jobs. Every state update flows event-driven sub-second.
- **Sandbox only:** Use synthetic telemetry generators only. Never claim or simulate live hardware actuation (braking/steering control). ION outputs dispatch/routing directives only.
- **Priority:** Rock-solid live demo + recording on localhost first. Cloud deployment and extra metro cities beyond Mumbai & Bengaluru happen ONLY in Phase 6 if time permits.

## 3. Visual Reference & Anti-Slop Protocol
- Inspect `/docs/ui-refs/` before designing any frontend view.
- **CRITICAL:** The images in `/docs/ui-refs/` are **style, palette, lighting, typography, and tactile feel inspiration ONLY**. They are NOT wireframes, NOT UI layouts to replicate, and only reflect a single map-style screen—do not copy them literally or force all views into that layout.
- Never fall back to generic dark-mode neon-cyan/purple AI-slop dashboards.
- **Escalation rule:** Before building secondary screens (`Charge Waves`, `Vehicle Twin`, `Stream DAG`)—or whenever a layout lacks strong visual direction—STOP and ask the user for fresh UI references, providing:
  1. A short description of the exact screen/component feel needed.
  2. Specific Dribbble / Mobbin / Behance / Pinterest search keywords the user can use to grab references quickly.

## 4. Git & Push Discipline
- The repository is already linked to GitHub `origin`.
- After completing **every phase** (and any major working milestone), verify builds/tests pass, then run:
  `git add -A && git commit -m "phase-X: <concise summary>" && git push`
- Never leave completed work unpushed. Keep `.env`, `node_modules/`, `__pycache__/`, and local caches in `.gitignore`.
