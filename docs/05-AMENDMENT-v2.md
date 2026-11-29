> PARTLY SUPERSEDED — see 06

# ION — V2 AMENDMENT (a change order, not a rewrite)

Read /docs/00–04, then the images in /docs/ui-refs/. This brief wins on any conflict.

## FILE HANDLING
- Save this entire brief as /docs/05-AMENDMENT-v2.md.
- Add one banner line at the top of 03 and 04: "PARTLY SUPERSEDED — see 05-AMENDMENT-v2.md".
- Do not otherwise rewrite or delete docs 00–04.
- Docs 00–02 stay in force except where amended below: Condense owns all stream logic, formulas and schemas, sandbox only, secrets in .env, git push after every phase.

## DEADLINE
Submission closes tonight, Sun 29 Nov 2026, 11:59 PM IST. Check the system clock now.
- Feature freeze = 3 hours before the deadline. After the freeze: bug fixes, the backup recording and the README only.
- If under 5 hours remain at the start, skip everything marked [STRETCH]. Limit the secondary views to the token reskin.

## PRECEDENCE
1. 03 §1 (visual direction, including "no dark mode / frosted glass / light weights") is REPLACED by DESIGN V2 below. Keep 03's four views, per-view content and WS contract unless amended here.
2. 00 §3 escalation rule and 04 Phase 4 ("ask the user for references") are VOID. References are provided. Do not pause to ask for design input. Decide, and note the decision in the README.
3. 04's phases are REPLACED by EXECUTION ORDER below.
4. Kafka topic budget is raised from 8 to 9 (adds ion.actions.ack). Never exceed 9.

## STEP 0 — CREDIBILITY FIXES (first)
Rule for the whole app: every number on screen traces to a Kafka event or a measured computation. No seeded, hardcoded or placeholder values. Fix:
a. DLQ counter = real DLQ events consumed this session. The HUD and DLQ list must agree (list = "last 60 of N"). Row ages tick live from event_ts_ms (every row currently says 215s ago, and the HUD stays at 195).
b. Per-stage latency is measured. Each Condense stage stamps ts_in/ts_out. Show TRANSFORM ms per stage and END-TO-END (Kafka + network) separately. All four stages currently read exactly 1ms.
c. Downstream topics show 0.0/s while Gatekeeper shows 76/s (vehicle_twins should run about 1 update/s per van). Find the root cause (ws-bridge consumption, an idle Condense stage, or UI wiring), fix it, and report what it was.
d. Rename "MANIFEST DEFICIT" to "ENERGY MARGIN" (positive = surplus in sage, negative = deficit in terracotta). A +16.5 margin on a NOMINAL van is correct.
e. The driver aggression bar fills by score (0.40 = 40%).
f. Layout bugs:
   - The nav rail reserves its own gutter and never overlaps content.
   - Fix the clipped control at top right.
   - Lime is a FILL with ink text, never text on cream.
   - Text contrast must be at least 4.5:1.
g. All 18 vans per city are visible at default zoom (fit camera to corridor bounds, markers at least 14px with ink outline, short motion trails, no clustering).
h. Plain-language caption under every Chaos button (tooltip plus visible subtitle):
   - 1-Car Bump: a single spike is ignored.
   - Swarm Hazard: 3 vans confirm a road hazard.
   - Ghost Charger: a charger says available but is dead, and the fleet catches it.
   - 2 PM Cliff: a charging rush gets staggered.
   - Corrupt + Tunnel: bad and late data is quarantined.
   Add short captions for "manifest", "splash charge" and "wave".

## DESIGN V2: "paper labels on a night city"
Style language only. Do not copy layouts, illustrations (skulls), or kanji.
- Ref 1 (neo-brutalist bento): thick black outlines, rounded tiles, flat saturated fills, heavy display type, sticker badges.
- Ref 2 (dark spec-label cards): dark canvas, industrial tiles, big numerals, barcodes, tick gauges.
- Ref 3 (brutalist web elements): hard offset-shadow buttons, retro window chrome, mono type, acid-lime accents, dialogs.
Rules:
- Canvas: all four views share a near-black night canvas (#101211). All UI sits on it as paper panels.
- Tokens stay from 03, with new treatment. Add amber #F2B544 (stressed/derated):
  - ink #181A18, paper #F5F4EF, stone #EAE9E2
  - chartreuse #DCF376 (live interventions and CTAs, fill only)
  - terracotta #E46A4D (hazard/deficit/ghost)
  - periwinkle #8D84F2 (probes, handoff partners, proposed arcs)
  - sage #6E9E75 (verified/healthy)
- Surfaces: 2px ink outline. Tiles radius 16, buttons and chips radius 10. Hard offset shadow (4px 4px 0), ink on paper surfaces and #2B2E2A on the night canvas (verify visibility in screenshots). A 2–3% grain on paper.
- Type: Archivo Black for display and numerals. Archivo 400/500 for UI text. JetBrains Mono uppercase for telemetry with the `::` prefix and tabular-nums.
- Stickers for events only (SWARM ×3, GHOST, LOCKED, UNPLUG NOW): flat semantic fill, ink outline, rotated ±2–4°, drop-in with slight overshoot.
- System panels (Dispatch Queue, Swarm Proof, DLQ inspector) get window chrome: a mono title bar like DISPATCH_QUEUE with 3 small square controls.
- Motion is snappy (120–180ms). No blur, no backdrop-filter, no gradients, no glow, no neon.
- Map: MapLibre with CARTO Dark Matter style, desaturated.
  - Hide POI labels and most place labels. Keep attribution.
  - Subtle building extrusion.
  - Vans are paper dots with ink outline and a status-colored ring.
  - Hazards are terracotta hex prisms.
  - Proposed arcs are periwinkle dashes. Approved arcs are solid chartreuse.
  - Chargers are square badge caps.
- Keep four views, but put everything critical on Live Map. Keep whitespace generous. Queue and proof panels collapse.
- Views:
  - Vehicle Twin: spec-label layout, big numerals (SOC, range, margin), tick gauges, van-ID barcode, chunky segmented Wh/km bar, sparklines (pack temp, impedance, SOC), pack cell-grid thermal map, naive vs effective range rings. Build the 3D cutaway only if time allows [STRETCH].
  - Charge Waves: bay-by-time gantt, taper-zone hatch, ghost bays hatched with a sticker, UNPLUG NOW pills, truth audit table.
  - Stream DAG: five window boxes joined by arrows. Packets animate only when real events pass. Topic nodes. DLQ as stacked dialog cards. Clickable causal ledger opening raw JSON.

## FEATURES

### F1. Dispatch Action Queue (Live Map right panel, replaces the toast). The largest thing on screen.
- Condense Stage 5 adds an action lifecycle: PROPOSED → APPROVED | OVERRIDDEN | EXPIRED_UNACTIONED → RESOLVED.
- Dispatch schema deltas: status, decision_deadline_ts_ms (default created + 120s), skipped_ghost_charger_ids[], realized_sla_saved_min, realized_cost_avoided_inr, session_totals {actions, realized_inr, cost_of_inaction_inr, sla_min_saved, wasted_trips_avoided} (kept in Stage 5 state).
- New topic ion.actions.ack, keyed by action_id: {action_id, decision, reason, decided_ts_ms}.
- ws-bridge adds POST /api/actions/{id}/ack, a pure pass-through producer with no logic. Stage 5 consumes the ack.
- Card UI:
  - Summary plus 4 causal chips with measured ms.
  - Countdown ring.
  - Approve button.
  - Override with preset reasons (Driver unavailable, Charger known bad, Customer priority, Other).
  - Click flies the camera.
  - Proposed arcs are faint. Approve turns them solid.
- The simulator consumes APPROVED actions and complies (reroutes the van, moves stops via fleet.jobs). It is a simulated driver, labeled as such.
- Stage 3 then sees the margin recover, and Stage 5 emits RESOLVED with realized savings computed from the measured outcome.
- Estimates are labeled "estimate" until RESOLVED, then "realized (simulated)".
- EXPIRED_UNACTIONED adds to cost_of_inaction_inr.
- Top-right totals strip shows ₹ avoided, ₹ at risk, SLA min saved, wasted trips avoided.

### F2. Swarm Proof, hazard typing and names.
- Stage 2 emits PENDING hazard records (confidence = distinct vans / 3) on each change in distinct count. A PENDING record is not a geofence and is not counted in LIVE HAZARDS. It becomes EXPIRED_UNCONFIRMED after 60s.
- Add hazard fields: confidence, evidence[{vehicle_id, ts_ms, z_shock_g, abs_active}], clear_passes, hazard_type (POTHOLE | WATERLOGGING | BRAKE_ZONE), place_name.
- Classify from the confirming-frame mix:
  - Z-shock peaks with little speed drop = POTHOLE.
  - ABS active, speed drop of at least 30%, low shock = WATERLOGGING.
  - Harsh brake without ABS or shock = BRAKE_ZONE.
- Name hazards from a static places.json per city (about 15 real landmarks each, nearest within 1.5 km, else "Near <road>") shipped with the Condense transform. Include Andheri Subway and Kurla for Mumbai.
- Extend POST /chaos/swarm-hazard with an optional ?type=. The default for Mumbai is waterlogging.
- UI: a SWARM_PROOF window with:
  - A timeline tick per confirming van.
  - A confidence meter going 1/3 → 2/3 → 3/3, then a LOCKED sticker.
  - A TTL countdown.
  - Clear-pass ticks shrinking the TTL.
  - The hazard name and type sticker.
- On the map, PENDING is an outlined hex with a "1/3" pill. ACTIVE is an extruded prism.
- The 1-car bump demo visibly goes pending 1/3 then expires unconfirmed.
- [STRETCH] GET /api/hazards.geojson plus an "EXPORT FOR CIVIC FEED" button.

### F3. Charger Truth promoted.
- Charger pins show Verified status with "API: AVAILABLE" struck through on GHOST.
- Clicking a pin opens its evidence chips (probe vans, dwell seconds, 0 A).
- WASTED TRIPS AVOIDED comes from session_totals.
- Add a one-line explainer: "Fleet behavior overrides the charger's own API."

### F4. [STRETCH] Replay scrubber.
- GET /api/replay?city&from_ms&to_ms on ws-bridge uses Kafka offsets_for_times on the output topics (read-only).
- UI: a REPLAY mode scrubbing the last 10 minutes with a visible "REPLAY — NOT LIVE" banner.

## EXECUTION ORDER (git push after each)
A. Step 0 fixes.
B. Design V2 tokens, shell and base components (Window, Tile, Button, Sticker, Gauge, Barcode, Chip). Retheme Live Map chrome and the dark map.
C. (core) Condense Stage 2 and Stage 5 changes, ack topic, simulator compliance, ws-bridge ack, Action Queue and Swarm Proof UI. Run the demo path end to end. Then immediately screen-record a clean 2-minute run as a backup.
D. F3, then reskin Charge Waves, Vehicle Twin and Stream DAG.
E. README with architecture and demo script. Then F4 if time remains.

## DEMO PATH (must work in one take, 2 minutes)
1. Live fleet.
2. 1-car bump → pending 1/3 → expires.
3. Swarm hazard → proof timeline → LOCKED with name and type.
4. Queue card → Approve → arcs solidify and the van reroutes.
5. Savings tick up to the realized amount.
6. Ghost charger → caught → wasted trips avoided +1.
7. Stream DAG beside the Condense console.

## QA (after every phase)
- Run the full stack. Trigger every Chaos button. Screenshot all 4 views at 1440×900 and 1920×1080.
- Check overlap, clipping, contrast, console errors, and that no fabricated number exists. Fix before reporting done.
- Compare the feel against the refs. Report what changed, what was skipped, and any decisions made.
- If you can run parallel sub-agents or worktrees: lane 1 is Condense, simulator and ws-bridge; lane 2 is design system and views. Never have two lanes edit the same file.
