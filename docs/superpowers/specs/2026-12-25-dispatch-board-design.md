# Dispatch Board — Design

**Date:** 2026-12-25
**Owner:** Noam (Pristine Kosher)
**Status:** Approved design (build in layers)

## Intent & the why

Pesach week brings a flood of jobs — on the order of 50+ a day — spread across many
areas (Monsey, Lakewood, North Jersey, Bronx, Manhattan, Brooklyn, plus outliers).
Today there is no way to lay a whole day out, split the jobs across the workers who
are actually working, and see each worker's route. It has to be done in Noam's head
and in Workiz, one job at a time.

The goal is a **dispatch board**: a single day-wide plan Noam builds up **area by
area**. For each pass he filters to the locations he wants to tackle, tells the system
which workers he has, and the system proposes a split — tight, back-to-back routes per
worker — which he then adjusts by dragging. The deeper goal is to **save money**:
minimize driving, keep every worker packed with consecutive jobs (never one job then
idle), honor the customer's promised time slot wherever possible, and use the right
worker for the right cluster.

This is not a one-area tool. Later areas must stay coordinated with earlier ones: a
worker finishing in Monsey may be the right person to catch an outlier near Lakewood,
and at the end Noam wants to point at a stuck job and ask "who can take this without
wrecking the day?"

## Goals

- Lay out one day's jobs across the working crew on one screen, a column per worker.
- Filter the day's jobs by location so Noam can dispatch one area at a time, adding to
  a single running day plan.
- Propose a first-draft split automatically (tight clusters, back-to-back runs), then
  let Noam drag jobs between workers to fix it.
- Respect **hard worker limits** (max jobs, availability window, slow/last-resort,
  area-based vs flex) set as saved per-worker defaults, overridable for the day.
- Keep customers in their requested time slot by default; allow a ±1-hour nudge, and
  let the AI *suggest* nudges that improve the day, which Noam approves and which then
  text the affected customers.
- Show each worker's optimized driving route (order + drive time + total), reusing the
  existing route optimizer.
- Save assignments only when Noam confirms — nothing fires to workers/Workiz mid-arrange.
- Eventually: a cross-area coordinator that answers "who should I send for this stuck
  job?" by reasoning over the whole day plan and the workers' limits.

## Non-goals

- Replacing Workiz as the system of record. The board reads/writes `bookings`; Workiz
  sync stays as it is today (on filing/payment).
- Multi-day planning. One service date at a time.
- Automatically parsing customer text replies to move appointments (Layer 4 sends the
  text; the reply lands in the normal Messages inbox and Noam makes the move himself).
- Worker-facing changes. Workers still use `worker.html` / `route.html`; this is a
  dispatcher tool for the office.

## Anti-goals (would make this a failure even if it "works")

- A board that silently fires worker notifications or Workiz changes while Noam is
  still arranging. Commit must be explicit.
- An auto-split Noam can't trust or override — if the first draft is a black box he
  can't correct, it's worse than placing by hand.
- Running up Google Maps cost on every drag.
- Breaking the existing admin. The board is a separate page.

## Constraints

- **Stack:** static HTML + vanilla JS (matches the rest of the site), Supabase REST for
  data, existing edge functions where possible. Deployed via Vercel on push to GitHub.
- **Supabase project:** `qkgdobpazyoxesyiznus`. Anon/publishable key is already embedded
  in the sibling pages; staff token via `localStorage.pk_staff_token`.
- **Auth:** gated by `auth-gate.js` / `PKAuth.protect`, same as `route.html`.
- **Google Maps:** key already in use on `route.html` and the `optimize-routes` function.
  Costs money per Directions call — optimization is a deliberate button, not per-drag.
- **Existing data the board builds on:**
  - `bookings`: `assigned_worker_id`, `service_date`, `time_slot`, `lat`, `lng`,
    `area_id`, `city`, `customer_name`, `address`, size/price fields. Future jobs are
    already geocoded.
  - `workers`: `home_base`, `lat`, `lng` (currently **null for all workers** — see
    Known gaps), `has_car`, `status`, `travel_flexibility`, `availability`,
    `hourly_rate`, `drive_rate`. Workers state a desired area at application time.
  - `service_areas` (7 rows) + `area_city_rules` (city → area mapping).
  - `routes` table: `worker_id`, `service_date`, `stop_order` (array of booking ids),
    `total_minutes`, `total_miles`, `locked`, `optimized_at`. Written by the
    `optimize-routes` cron and `route.html`.
  - `optimize-routes` edge function: given a worker+date, calls Google Directions with
    `optimize:true`, saves the best order to `routes`.

## Known gaps to address during the build

1. **Workers are not geocoded** (no lat/lng). Routes currently fall back to starting at
   the first job instead of the worker's home. Layer 3 needs a one-time geocode of
   worker home addresses (reuse the geocoding approach already used for bookings) so
   "from home" routes are real. Flagged to Noam already.
2. **No per-worker dispatch limits** exist yet (max jobs, slow flag, area/flex). Layer 2
   adds these fields.
3. The existing `optimize-routes` function optimizes order for an *already-assigned*
   worker+date. It does **not** split jobs across workers — that clustering is new
   (Layer 3), and is the genuinely hard part of this project.

## Approaches considered (for the system as a whole)

Three ways to build the auto-split brain, which is the defining technical choice:

1. **Geographic clusters + existing optimizer** *(chosen for Layer 3)*. Group the
   filtered jobs into K tight clusters (K = number of workers), one per worker, honoring
   hard limits, then run the existing Google optimizer per worker for the order. Simple,
   predictable, reuses working code, and compact clusters naturally produce back-to-back
   runs. Noam fixes the rest by dragging. **Trade-off:** doesn't globally balance hours
   or time windows in one solve — but Noam's workflow (adjust by hand, nudge times
   explicitly) covers that, and it's trustworthy and shippable.

2. **Area-first then flex overflow.** Fill area workers with their home cluster, push
   leftovers to flex workers. Closer to Noam's words, folded **into** approach 1 as the
   cluster-assignment rule (area workers are seeded on their area's jobs first; flex
   workers absorb outliers) rather than a separate engine.

3. **Full vehicle-routing solver** (balance hours + time windows + drive, one solve).
   Most "perfect," but much bigger, slower, a black box Noam can't easily correct, and
   it fights the "I arrange by hand" workflow. **Rejected** for now; the chosen approach
   leaves room to revisit if the simple version proves insufficient.

**Decision:** approach 1, with approach 2's area/flex seeding as its assignment rule.
Human-in-the-loop by design: the system proposes, Noam disposes.

## How it gets built — five layers, each usable on its own

Noam approved building in this order. Each layer ships and is tested before the next.

### Layer 1 — The board (the canvas)
A new standalone **`dispatch.html`**, linked in the admin sidebar under "Pages" next to
Routes. Pick a service date → all that day's jobs load. Location filter (checkboxes by
area/city) narrows the visible jobs. Add the workers for this run → a column each, plus
an "Unassigned" pile. Drag a job from the pile or between columns; the move is instant
and free (no Google call). Nothing is saved until **Confirm**. This is the surface
everything else attaches to.

**Layer 1 is manual-only.** No auto-split in Layer 1 — the proposed-split behaviour in
Intent/Goals is Layer 3. In Layer 1, Noam places every job by hand.

**Builder-decided calls (settled during design review, Noam can override):**
- **What Confirm writes:** for every job whose worker changed, one `bookings` update
  setting `assigned_worker_id` (and clearing it for jobs dragged back to Unassigned).
  Confirm does **not** touch Workiz (sync stays on filing/payment, per Non-goals) and
  does **not** write the `routes` table in Layer 1. Column order is ephemeral (held in
  memory / DOM only) until Layer 3 fills `routes.stop_order`; Layer 1 must not bake job
  order into any `bookings` field.
- **Which workers can be added:** the "add workers" list shows `workers` rows with
  `status='active'`. (Builder to confirm the active value when planning.)
- **In-memory model:** the board keeps one full-day model of all that date's jobs; the
  location filter is a *view* (show/hide) over it, never a reload — so later layers can
  tell "this area's pass" from "the whole day." Each column carries a worker *object*
  (not a dumb list), so Layer 2 limits/badges attach without a rewrite.
- **Jobs missing `area_id`/`lat`/`lng`:** still shown, in the Unassigned pile under an
  "Unknown area" bucket, so nothing silently disappears from a day. No "from home"
  distances rendered in Layer 1 (workers aren't geocoded yet).

**On load (settled with Noam):** jobs already assigned to a worker (from Workiz or a
prior pass that day) load **pre-placed in that worker's column**, so each area pass
builds on the finished ones. Their worker is auto-added as a column. They remain
draggable. Unassigned jobs start in the Unassigned pile.

### Layer 2 — Worker limits
Saved per-worker defaults (new `workers` fields): max jobs/day, availability window
(e.g. "from 12:00"), "slow / last-resort" flag, home area, and area-vs-flex. They load
automatically onto the board each day and can be overridden for that day without
changing the saved default. The board shows and respects them (e.g. a column at its max
visibly refuses more; a last-resort worker stays empty unless needed).

### Layer 3 — Auto-split + routes
An "Auto-assign" button: cluster the filtered, unassigned jobs into the workers'
columns (approach 1 + area/flex seeding), honoring Layer 2 limits and keeping runs
back-to-back. Then an "Optimize routes" button computes each column's best driving
order via the existing optimizer and shows order + per-leg drive time + column total.
Requires worker geocoding (gap #1). Drag still overrides everything.

### Layer 4 — Time-slot nudges + texts
Default keeps every customer in their asked slot. The system can flag where a ±1-hour
nudge would materially improve the day ("move one 9:00 → 8:00"). Noam approves; a button
sends those customers a text asking about flexibility (reuse `send-sms`). Replies land
in the normal Messages inbox; Noam makes the move himself on the board. No auto-parsing
of replies.

### Layer 5 — Cross-area coordinator
Point at a stuck job and ask "who should I send without wrecking the day?" The system
reasons over the whole day plan + worker limits + drive costs and recommends a worker
(or says none fits cleanly and why). Plain-language constraint entry ("this guy ends
near Brooklyn") feeds this layer. Built last, on a board that already works.

## What's left to the builder

- Exact new `workers` columns and their types (Layer 2) — named in the Layer 2 plan.
- Clustering algorithm specifics for Layer 3 (e.g. k-means on lat/lng seeded by area,
  with a capacity/limit pass) — the plan fixes the approach; the builder picks the
  concrete method and tunes it against real/last-year data.
- Whether Layer 3's optimize step calls the existing `optimize-routes` function per
  worker or a new board-specific endpoint — builder's call, with the constraint that it
  reuses the existing Google integration and the `routes` table.
- Layer 5's reasoning implementation (prompt/endpoint vs rules) — designed when we get
  there; explicitly out of scope for the first plans.

Each layer gets its own implementation plan (via writing-plans) and its own approval
before code.
