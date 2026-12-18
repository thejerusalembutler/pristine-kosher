# Unified Admin Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a single-page admin (`admin2.html` preview) that opens on Today, has an always-visible Create-booking button, and lets staff open and fully edit any job or worker in place — no page-bouncing — reusing proven logic from `admin.html` and `dashboard.html`.

**Architecture:** One static HTML page, no framework. It keeps `admin.html`'s existing render functions (schedule, open jobs, payments, customers, phone booking, import) and brings in `dashboard.html`'s booking drawer + edit actions (assign worker, discount, record/charge payment) and the Workers & logins roster. A shared right-side **drawer** renders either a Job editor or a Worker editor. Built as a separate file so the live admin is never touched until Noam approves a swap.

**Tech Stack:** HTML + vanilla JS + Supabase REST + existing edge functions (`delete-job`, `stripe-pay`, `send-email`, `workiz-push-job`, `worker-login-status`, `create-worker-login`). Brand CSS variables (`--teal #20A59F`, `--ink`, `--line`, `--card`, `--muted`).

**Spec:** docs/superpowers/specs/2026-12-15-unified-admin-redesign-design.md

## Global Constraints

- **Preview-first:** all work lands in `admin2.html` (new file). Never modify the
  live `admin.html` or `dashboard.html` in this plan. The swap is a separate,
  Noam-approved step after the preview is approved — out of scope here.
- **No schema changes, no new edge functions.** Reuse existing tables, functions,
  pricing logic, Stripe, Workiz sync exactly as they are.
- **Reuse, don't reinvent:** copy proven functions from the two pages rather than
  rewriting their behavior. Keep their Supabase auth pattern
  (`Authorization: Bearer ${localStorage 'pk_staff_token' || SUPABASE_KEY}`,
  `apikey: SUPABASE_KEY`).
- **Staff-only:** keep the existing `is_worker()` gate that blocks workers.
- **Brand:** same teal/black palette and CSS variables; modern refresh, not a
  rebrand.
- **No feature regression:** every capability present today (list in the spec's
  Reuse map) must be reachable in `admin2.html`.
- House rules: small/simple/working; nothing committed or pushed without Noam's
  explicit OK (the plan builds locally; a human gate covers any push).

## Review Focus

- **Staff-token expiry mid-session:** an edit (assign, discount, PATCH) fired
  after the staff token expires must fail visibly, not silently corrupt the UI.
  Test: a PATCH that returns 401 shows an error and reverts the optimistic change.
- **Worker filter / lens applied while editing a job:** opening and editing a job
  while a worker lens is active must not lose the edit or show the wrong job.
  Test: with a lens set, the job drawer edits the correct booking id.
- **Off-season vs Pesach pricing on an existing job edit:** editing items on a job
  whose date is off-season must use flat pricing, and switching its date across
  the Pesach boundary must recompute correctly. Test: `pbPrice`-equivalent on an
  edited existing job matches the website rule for both seasons.
- **A job with no assigned worker / no email:** the Today schedule and Job drawer
  must render without crashing when `assigned_worker_id`, `email`, or
  `time_slot` are null. Test: render Today + open such a job, no exception.
- **Empty states:** Today with no jobs, Workers with no workers, Payments with
  nothing owed must each show a friendly empty message, not a blank panel or
  error. Test: render each section against empty data.

---

### Task 1: Scaffold `admin2.html` — shell, brand, tabs, sticky header, Create-booking button

**Files:**
- Create: `admin2.html`

**Interfaces:**
- Produces: the page shell with element ids the later tasks target:
  `#view` (section render target), `#drawer` + `#scrim` (right-side editor),
  tab buttons with `data-tab` in {`today`,`jobs`,`pay`,`customers`,`workers`},
  a sticky `#createBooking` button, and the brand CSS variables block.
  A global `tab` string and a `render()` dispatcher that calls per-section
  render functions (stubs in this task).

- [ ] **Step 1: Create `admin2.html` by copying the `<head>`, brand CSS variables, top-nav, and staff-gate markup from `admin.html`**, then replace its body with: a sticky header containing the brand, section tabs (`Today / Jobs / Payments / Customers / Workers`) and a right-aligned `#createBooking` button labeled "+ Create booking"; a `#view` div; and an empty `#drawer`/`#scrim` pair (copy the drawer open/close CSS + helpers from `dashboard.html`).

- [ ] **Step 2: Add a `render()` dispatcher** that reads global `tab` (default `'today'`), toggles the active tab button, and calls `renderToday()/renderJobs()/renderPay()/renderCustomers()/renderWorkers()` — each a stub that writes its own name into `#view` for now. Wire tab clicks to set `tab` and call `render()`. Wire `#createBooking` to a stub.

- [ ] **Step 3: Open `admin2.html` in a browser (file:// or deployed preview) and verify** the header, five tabs, and Create-booking button show in brand style; clicking each tab swaps the stub text in `#view`; the staff gate still blocks non-staff.
Run: load the page, click each tab.
Expected: five sections switch; Create-booking button visible and sticky; no console errors.

- [ ] **Step 4: Commit**
```bash
git add admin2.html
git commit -m "admin2: page shell, tabs, sticky header, create-booking button"
```

---

### Task 2: Data loading + the "Today" home

**Files:**
- Modify: `admin2.html`

**Interfaces:**
- Consumes: Task 1's `render()` and `#view`.
- Produces: `loadAll()` (bookings/workers/revisions/filed — reuse `admin.html`'s
  `loadAll` query + `H()` header helper and column list), the global arrays it
  fills, and `renderToday()` rendering today's schedule + a "Needs your
  attention" panel. Produces `openJob(id)` / `openWorker(id)` stubs the Today
  items call.

- [ ] **Step 1: Port `loadAll()`, `H()`, the booking column list, and the shared helpers** (`cap`, `esc`, `tlabel`, `dlabel`, `bucket`, `svc`, `jobTotal`, `owedOf`, `workerName`, `pbPrice` + pricing constants) from `admin.html` into `admin2.html`. Call `loadAll()` on start, then `render()`.

- [ ] **Step 2: Write `renderToday()`** — two panels: (a) **Today's schedule**: jobs where `service_date === todayStr()`, sorted by `time_slot`, each row showing time, customer, service summary, and assigned worker (or "Unassigned"); clicking a row calls `openJob(j.id)`. (b) **Needs your attention**: counts + lists for New bookings (status new/unassigned), Worker applications (from `applications` table, pending), and Revisions to review (unreviewed) — each item clickable to its drawer. Each sub-panel shows a friendly empty state when nothing applies.

- [ ] **Step 3: Verify in browser** with real staff login (deployed preview): Today shows today's jobs and the attention panel; empty states render when a category is empty; no crash when a job has null worker/time.
Run: load `admin2.html` as staff, view Today.
Expected: today's jobs listed; attention counts match; empty categories show a message; no console errors.

- [ ] **Step 4: Commit**
```bash
git add admin2.html
git commit -m "admin2: data loading + Today home (schedule + needs-attention)"
```

---

### Task 3: Jobs, Payments, Customers sections (reuse existing renders)

**Files:**
- Modify: `admin2.html`

**Interfaces:**
- Consumes: Task 2's data arrays, helpers, `render()`.
- Produces: `renderJobs()` (open-jobs list, rows call `openJob`), `renderPay()`
  (reuse `renderCollect` from `admin.html`), `renderCustomers()` (reuse
  `renderCustomers`/`drawCustList` + the phone-booking screen + Import button).

- [ ] **Step 1: Port `renderOpen` → `renderJobs()`** (open-jobs list), making each job row open the Job drawer via `openJob(j.id)` instead of linking to `dashboard.html`. Port `renderCollect` → `renderPay()` as-is. Port `renderCustomers`/`drawCustList`, `renderPhoneBooking` and its handlers, and the `importWorkiz` loop into `admin2.html`.

- [ ] **Step 2: Wire `#createBooking`** to switch to the phone-booking screen (set a state flag and render it in `#view`, or open it as the Customers section's "new booking" view).

- [ ] **Step 3: Verify in browser:** Jobs lists all open jobs and clicking a row opens the (stub or real) drawer for the right id; Payments shows amounts owed; Customers shows the directory, phone booking works end-to-end (creates booking, shows the on-page pay link), Import button runs.
Run: click Jobs, Payments, Customers; create a test phone booking.
Expected: each section renders; phone booking still produces a booking + pay link; Import still works.

- [ ] **Step 4: Commit**
```bash
git add admin2.html
git commit -m "admin2: Jobs, Payments, Customers sections (reused renders)"
```

---

### Task 4: The Job drawer — edit worker, date/time, items & price, customer & address

**Files:**
- Modify: `admin2.html`

**Interfaces:**
- Consumes: Task 2/3 data + `openJob(id)` call sites; existing edge functions.
- Produces: `openJob(id)` opening a drawer with full edit controls, plus the
  ported edit actions: `assignWorker`/`unassign`, `applyDiscount`,
  `recordOffline`, `chargeBalance`, `patchBooking`, `saveOk`, `discountedTotal`
  (from `dashboard.html`), and NEW `saveJobBasics(id, {service_date,time_slot,
  customer_name,phone,email,address})` and `saveJobItems(id, itemState)` that
  PATCH `bookings` and re-render.

- [ ] **Step 1 (test first): Write a failing check for `saveJobBasics` payload shape** — a small pure helper `jobBasicsPayload(form)` that maps drawer fields to the exact `bookings` columns (`service_date,time_slot,customer_name,phone,email,address`), dropping blanks. Assert it produces those keys and omits empty ones. (Put the helper + a tiny inline test harness in the scratchpad mirror, mirroring `pbPrice` verification style.)
Run: the scratchpad test.
Expected: FAIL (helper not defined).

- [ ] **Step 2: Port the drawer + edit actions** from `dashboard.html` (`openBooking`→`openJob`, `assignmentSection`, `assignWorker`, `unassign`, `applyDiscount`, `recordOffline`, `chargeBalance`, `patchBooking`, `saveOk`, `discountedTotal`) into `admin2.html`, adapting ids to `#drawer`/`#scrim`.

- [ ] **Step 3: Add the missing edit sections to the Job drawer:** (a) **Date & time** inputs → `saveJobBasics`; (b) **Items & price** reusing the phone-booking item pickers bound to this booking's current values → `saveJobItems` (recompute total with `pbPrice`, honoring season by the job's date) + the existing `$ off` discount; (c) **Customer & address** inputs → `saveJobBasics`. Implement `jobBasicsPayload`, `saveJobBasics`, `saveJobItems` (PATCH via `saveOk`, optimistic update with revert on failure).

- [ ] **Step 4: Run the scratchpad test again.**
Run: the scratchpad test.
Expected: PASS.

- [ ] **Step 5: Verify in browser (deployed preview, staff login):** open a job; switch its worker (persists); change date/time (persists); change items and watch the total recompute, apply a discount; edit the address; record an offline payment. Reload — all changes stuck. Force a 401 (e.g. expired token) → an edit shows an error and reverts.
Run: open a test job; perform each edit; reload.
Expected: every edit persists after reload; a failed save reverts and shows an error; no console errors.

- [ ] **Step 6: Commit**
```bash
git add admin2.html
git commit -m "admin2: job drawer — edit worker, date/time, items, price, customer, address"
```

---

### Task 5: Workers section + Worker drawer (markets, login status, resend invite)

**Files:**
- Modify: `admin2.html`

**Interfaces:**
- Consumes: workers data; `worker-login-status` and `create-worker-login`
  functions; `worker_markets` table.
- Produces: `renderWorkers()` (roster with login badges — port the dashboard
  roster + `loadLoginStatuses`), `openWorker(id)` drawer with market add/remove
  (`worker_markets` insert/delete) and a "Resend login invite" button, and the
  applications list with approve/decline (port from `dashboard.html`).

- [ ] **Step 1: Port the Workers & logins roster** (`loadLoginStatuses`, `renderWorkerRoster`→`renderWorkers`) and the worker **totals** and **applications** (approve/decline) from `dashboard.html` into `admin2.html`, each worker/app row clickable.

- [ ] **Step 2: Build `openWorker(id)`** drawer: show name/contact/login status; **Markets** editor that adds/removes `worker_markets` rows (PATCH/POST/DELETE via `saveOk`), re-rendering on change; a **Resend login invite** button calling `create-worker-login` with the worker's email.

- [ ] **Step 3: Verify in browser (staff):** Workers shows the roster with correct login badges (reusing already-live function); open a worker, add and remove a market (persists on reload); resend invite returns success; approve/decline an application updates it.
Run: open Workers; edit a worker's markets; resend an invite; action an application.
Expected: markets persist; invite call succeeds; application status changes; no console errors.

- [ ] **Step 4: Commit**
```bash
git add admin2.html
git commit -m "admin2: Workers section + worker drawer (markets, login, resend invite)"
```

---

### Task 6: Polish, calendar link, regression pass

**Files:**
- Modify: `admin2.html`

**Interfaces:**
- Consumes: all prior tasks.
- Produces: the finished preview — Calendar link in nav, consistent drawer
  behavior (Esc/scrim close, focus), tab badges (counts), and a final
  no-regression check against the spec's Reuse map.

- [ ] **Step 1: Add the Calendar link** to the nav (out to `calendar.html`), tab badge counts (open jobs, payments, revisions, attention), and consistent drawer close (scrim click + Esc) copied from `dashboard.html`.

- [ ] **Step 2: Walk the spec's Reuse map** and confirm each capability is reachable in `admin2.html`: schedule, open jobs, payments-to-collect, customers directory, phone booking, import, booking edit (assign/discount/payment + date/time/items/address), delete job, deposit link + email, worker roster + logins + applications + markets. Fix any gap.

- [ ] **Step 3: Verify in browser (full walkthrough, staff login):** start on Today; create a booking; open a job and edit every field; take a payment; open a worker and edit markets; action an application; switch every tab. Compare against the live `admin.html`/`dashboard.html` to confirm nothing is missing.
Run: full click-through of `admin2.html`.
Expected: every task above completes on one page with no bounce to another page; no console errors; no missing feature.

- [ ] **Step 4: Commit**
```bash
git add admin2.html
git commit -m "admin2: polish, calendar link, badges, regression pass"
```

---

## Notes for the executor

- `admin2.html` is a **preview**; do not touch `admin.html`/`dashboard.html`.
- There is **no node/deno runtime** on this machine, so JS "tests" are
  scratchpad mirror-checks (like the existing `test_phoneprice.py` pattern) plus
  careful browser verification on the **deployed** preview (staff login is
  required because RLS blocks anon reads — CLI/curl cannot verify row-level
  behavior).
- Pushing the preview to see it live is a **human-gated** step (house rule):
  ask Noam before any commit is pushed/merged.
- After all tasks: one whole-file review (fresh reviewer if available), then
  Noam tries the preview and decides on the swap (separate from this plan).
