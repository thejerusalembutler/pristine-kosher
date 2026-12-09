# Worker Filing, Pay, Revisions and Admin Console Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Workers file each job through a complete form (earning locked-in pay), can revise items on site with every change logged for review, and the office gets an admin console of open jobs, per-worker views and revisions.

**Architecture:** Static HTML pages (`worker.html`, new `admin.html`, existing `dashboard.html`) talk to Supabase. Anything that touches money, pay or protected job fields goes through two new edge functions (`job-revise`, `job-file`) that verify the worker's login and write with the service role; a database trigger stops workers editing those columns directly. Shared logic lives in `supabase/functions/_shared/`.

**Tech Stack:** Supabase (Postgres, RLS, Deno edge functions), Workiz v2 REST API, plain HTML/JS pages, Stripe (unchanged).

**Spec:** `docs/superpowers/specs/2026-12-09-worker-filing-and-pay-design.md`

## Global Constraints

- Kitchen rate = existing `workers.hourly_rate` (default 30); driving rate = new `workers.drive_rate` (default 25). Both editable per worker.
- Pay per filed job = `kitchenMin/60*kitchenRate + driveMin/60*driveRate + gas + tolls`, each part rounded to cents. Pay is saved on the booking at filing and never recomputed.
- Pay is added only when a job is filed; "Didn't pay yet" still files (and pays). Open jobs add nothing.
- Filing a job (`filed_at`) is separate from "Done in Workiz" (customer paid in full, existing `finalizeIfPaid`). Never mix them.
- Amount owed = `max(0, round(discountedEstimate + adjustment) - deposit_paid - balance_charged - offline_paid - cash_collected)`; never negative on screen.
- Workiz v2 only (Bearer `WORKIZ_API_TOKEN`); no v1 calls anywhere.
- Stripe stays in test mode; do not touch live keys.
- Owner rules: never commit, push, deploy the website, or delete anything without asking. In every task, the "Checkpoint" step means: show the owner, and commit only if they say so. Plain-English explanations for the owner.
- No Node/Deno/Docker is installed locally. Verification = scripted `curl` against the live Supabase project using rows whose customer name starts with `TEST`, plus the preview harness from Task 6 for pages.
- Scripts must read the Supabase secret key from the env var `SB_SECRET` (never hard-code it). The key the owner pasted in chat must be rotated before real use.

## Review Focus

1. A worker editing protected columns (`pay_total`, `estimate`, `paid_in_full`, `filed_at`) by calling the REST API directly: must be rejected (Task 1 test).
2. A worker filing or revising a job assigned to someone else: must be rejected (Tasks 4, 5 tests).
3. A revision that drops the total below what the customer already paid: owed shows `$0`, a refund-due amount is reported, nothing is refunded automatically (Task 4 test).
4. Double-clicking File or retrying: pay is added exactly once (Task 5 test).
5. Bad revisions: empty note, negative or non-numeric price, removing the same item twice, adding a price-matching item twice: rejected with a clear message (Task 4 tests). Also: if Workiz is unreachable, the revision is still saved and shows `workiz_sync = 'error'` in the admin list.

## File Structure

- Create `supabase/migrations/20261209010000_worker_pay_and_revisions.sql` — columns, `job_revisions`, RLS, protection trigger.
- Create `supabase/functions/_shared/pay.ts` — `computePay`.
- Create `supabase/functions/_shared/catalog.ts` — standard prices, labels, Workiz item ids (moved out of `workiz-push-job`).
- Create `supabase/functions/_shared/workiz.ts` — Workiz line-item helpers.
- Create `supabase/functions/_shared/finalize.ts` — `finalizeIfPaid` moved out of `workiz-push-payment`, now aware of `adjustment`.
- Create `supabase/functions/job-revise/index.ts`, `supabase/functions/job-file/index.ts`.
- Modify `supabase/functions/workiz-push-job/index.ts`, `workiz-push-payment/index.ts` to import the shared modules.
- Modify `worker.html` (form, views, revisions UI, celebration). Create `admin.html`. Modify `dashboard.html` (totals, badge, link).
- Create `scripts/verify/*.sh` (one per task) and `scripts/make_preview.py` (page preview with faked network).

---

### Task 1: Database changes and worker-column protection

**Files:**
- Create: `supabase/migrations/20261209010000_worker_pay_and_revisions.sql`
- Create: `scripts/verify/task1.sh`

**Interfaces:**
- Produces: `workers.drive_rate integer not null default 25`; on `bookings`: `gas numeric(8,2) not null default 0`, `tolls numeric(8,2) not null default 0`, `filed_at timestamptz`, `pay_kitchen numeric(10,2)`, `pay_drive numeric(10,2)`, `pay_total numeric(10,2)`, `rate_kitchen_used numeric(8,2)`, `rate_drive_used numeric(8,2)`, `adjustment numeric(10,2) not null default 0`; table `job_revisions(id uuid pk default gen_random_uuid(), booking_id uuid not null references bookings(id) on delete cascade, worker_id uuid references workers(id), kind text check (kind in ('removed','added','repriced')), item_key text, item_label text, standard_price numeric, charged_price numeric, price_effect numeric, note text not null check (length(trim(note))>0), flagged boolean not null default false, workiz_sync text not null default 'pending' check (workiz_sync in ('pending','ok','error')), created_at timestamptz not null default now(), reviewed_at timestamptz, reviewed_by text)`.

- [ ] **Step 1: Create a test worker.** Using `supabase db query --linked`, insert a `workers` row named `TEST Worker` linked to the existing auth user `moshe.test@pristinekosher.com` (`user_id`), and set a throwaway password on that auth user through the admin API so a worker JWT can be obtained. Record both in `scripts/verify/README.txt` (no secrets in it).
- [ ] **Step 2: Write `scripts/verify/task1.sh`** asserting, using a worker JWT: (a) `PATCH bookings?id=eq.<test>` with `{"pay_total":999}` fails or changes nothing; (b) same for `estimate`, `paid_in_full`, `filed_at`; (c) `PATCH` of `arrival_status` still succeeds; (d) staff/service role can write all of them. Run it now: (a)-(b) should FAIL to be blocked (the hole exists), proving the test is real.
- [ ] **Step 3: Write the migration.** Adds the columns and table above; enables RLS on `job_revisions` with `NOT is_worker()` select/update policies for `authenticated`; adds `before update` trigger `bookings_protect_worker_columns` on `bookings` that, when `is_worker()` is true, raises an exception if any of these changed: `estimate, deposit_paid, deposit_status, balance_charged, offline_paid, offline_method, discount_type, discount_value, adjustment, gas, tolls, filed_at, pay_kitchen, pay_drive, pay_total, rate_kitchen_used, rate_drive_used, paid_in_full, completed, completed_at, status, work_minutes, drive_minutes, cash_collected, payment_method, items_done, worker_notes, assigned_worker_id, workiz_job_id, workiz_sync_status`. Workers keep only `arrival_status`, `arrival_status_at`.
- [ ] **Step 4: Apply only this migration** with `supabase db query --linked -f <file>` (not `db push`, which would also apply two unrelated unapplied migrations). Re-run `task1.sh`: all assertions pass.
- [ ] **Step 5: Checkpoint** — show the owner the result; commit only if they say so.

---

### Task 2: Shared pay and catalog modules

**Files:**
- Create: `supabase/functions/_shared/pay.ts`, `supabase/functions/_shared/catalog.ts`
- Modify: `supabase/functions/workiz-push-job/index.ts` (import catalog; delete its local `PRICE`, `ITEM`, `ADDON_LABEL`)
- Create: `scripts/verify/task2.sh`

**Interfaces:**
- Produces `computePay(i: {kitchenMin:number; driveMin:number; kitchenRate:number; driveRate:number; gas:number; tolls:number}): {payKitchen:number; payDrive:number; payTotal:number}`.
- Produces `catalog.ts`: `type CatalogItem = {key:string; label:string; price:number; itemId:string}`; `CATALOG: CatalogItem[]` with keys `counters:small|standard|large` (230/265/300), `sinks:1|2|3` (100/155/185), `island:small|large` (30/50), `addon:stovetop|warming|microwave|oven|lomi` (50/40/25/10/65); `findItem(key:string): CatalogItem|undefined`. Workiz ids are the 12 already mapped in `workiz-push-job` plus `addon:lomi` = `ITM-PWR9DGrOdWQz6ymw` (Lomi Electric Cooktop Mat).

- [ ] **Step 1: Write `task2.sh`** that pushes a new TEST booking (counters standard + island large + stovetop + oven, estimate 375) through `workiz-push-job` and expects `lineItems.count == 4` and `unmapped == []` (regression guard for the refactor).
- [ ] **Step 2: Implement `computePay`** in `pay.ts`: each part `Math.round(min/60*rate*100)/100`; total is the sum rounded to cents. Add the worked example as a header comment: 60 kitchen min @30 + 15 drive min @25 + gas 10 + tolls 5 = 51.25.
- [ ] **Step 3: Implement `catalog.ts`** and switch `workiz-push-job` to `findItem`; deploy `workiz-push-job`; run `task2.sh`: passes.
- [ ] **Step 4: Checkpoint.**

---

### Task 3: Workiz line-item helpers

**Files:**
- Create: `supabase/functions/_shared/workiz.ts`

**Interfaces:**
- Produces: `getJob(jobId:string): Promise<any>` (GET `/jobs/{id}`; has `lineItems[]` with `id` `JLI-…`, `name`, `price`); `addLineItem(jobId:string, itemId:string, name:string, price:number): Promise<boolean>`; `removeLineItem(jobId:string, lineItemId:string): Promise<boolean>` (DELETE `/jobs/{jobId}/items/{lineItemId}`); `setLineItemPrice(jobId:string, lineItemId:string, price:number): Promise<boolean>`.

- [ ] **Step 1: Spike — read the spec for `UpdateJobLineItemV2Dto`** (`https://developer.workiz.com/openapi.json`) and record the exact body field names for changing a price. Do not guess them.
- [ ] **Step 2: Implement the four helpers** (Bearer token, base `https://api.workiz.com/crm/api/v2`), returning `true` only on `res.ok`.
- [ ] **Step 3: Verify against the test job `JOB-BMyDYBe7wWWorNzW`** via a throwaway call: add a line item, read it back with `getJob`, change its price, remove it; confirm each result with `getJob`. Delete the throwaway.
- [ ] **Step 4: Checkpoint.**

---

### Task 4: `job-revise` function (remove / add / reprice with notes)

**Files:**
- Create: `supabase/functions/job-revise/index.ts`, `scripts/verify/task4.sh`

**Interfaces:**
- Consumes: `findItem`, `CATALOG` (Task 2); Workiz helpers (Task 3); table `job_revisions` and `bookings.adjustment` (Task 1).
- Produces: `POST /functions/v1/job-revise` with header `Authorization: Bearer <worker JWT>` and body `{booking_id:string; kind:'removed'|'added'|'repriced'; item_key:string; charged_price?:number; note:string}` returning `{ok:true; adjustment:number; owed:number; refundDue:number; flagged:boolean; workiz_sync:'ok'|'error'}` or `{ok:false; error:string}` (HTTP 400/403).
  Rules: JWT must map to a `workers` row whose id equals the booking's `assigned_worker_id`, else 403. `note` required (trimmed, non-empty). `removed`: item must exist on the booking (from `base/size/sink_count/island/addons`) and not already be removed; price effect = `-standardPrice`. `added`: effect = `+charged_price` (default standard price); `flagged` when `charged_price` differs from standard. `repriced`: effect = `charged_price - currentPrice`, always flagged. `charged_price` must be a finite number `>= 0` and `<= 5000`. After saving the revision, update `bookings.adjustment` (sum of effects) and sync Workiz (`removeLineItem` / `addLineItem` / `setLineItemPrice`); on Workiz failure save `workiz_sync='error'` and still return `ok:true`. `refundDue = max(0, paidSoFar - newTotal)`, `owed = max(0, newTotal - paidSoFar)`.

- [ ] **Step 1: Write `task4.sh`** (worker JWT from Task 1) with assertions: removing stovetop with a note reduces `owed` by 50 and logs one revision; empty note → 400; price `-5` and `abc` → 400; removing stovetop twice → 400; revising another worker's job → 403; a revision dropping the total below the deposit returns `refundDue > 0` and `owed == 0`; an added item at a non-standard price returns `flagged:true`. Run: all fail (function missing).
- [ ] **Step 2: Implement `job-revise`** to the contract above (service-role client for writes; `auth.getUser(token)` for the caller).
- [ ] **Step 3: Deploy and run `task4.sh`: all pass.** Also confirm in Workiz (`getJob`) that the removed line item is gone and the Workiz amount due matches.
- [ ] **Step 4: Checkpoint.**

---

### Task 5: `job-file` function (file / undo) and shared `finalizeIfPaid`

**Files:**
- Create: `supabase/functions/job-file/index.ts`, `supabase/functions/_shared/finalize.ts`, `scripts/verify/task5.sh`
- Modify: `supabase/functions/workiz-push-payment/index.ts` (import `finalizeIfPaid` from `_shared/finalize.ts`)

**Interfaces:**
- Consumes: `computePay` (Task 2); `bookings.adjustment` and pay columns (Task 1); `job_revisions` (Task 4).
- Produces `finalizeIfPaid(bookingId:string, jobId:string): Promise<object>` — same behavior as today but total = `max(0, round(discountedEstimate + adjustment))`.
- Produces `POST /functions/v1/job-file` (worker JWT) with `{booking_id:string; action:'file'|'undo'; form?:{items_done:string[]; kitchen_min:number; drive_min:number; gas:number; tolls:number; cash_received:number; pay_method:'zelle'|'cash'|'check'|'unpaid'; worker_notes?:string}}` returning on file `{ok:true; pay:{payKitchen:number; payDrive:number; payTotal:number}; earnedTotal:number; alreadyFiled?:true}`; on incomplete form `{ok:false; missing:string[]}` (HTTP 400). Completeness (server-side): every non-removed item key present in `items_done`; `kitchen_min > 0`; `drive_min` a number `>= 0`; `gas` and `tolls` numbers `>= 0` (blank = 0); `pay_method` provided; unless `unpaid`, `cash_received + deposit_paid + balance_charged + offline_paid >= newTotal`. `earnedTotal` = sum of the worker's `pay_total` where `filed_at is not null`.

- [ ] **Step 1: Move `finalizeIfPaid`** from `workiz-push-payment` into `_shared/finalize.ts`, adding `adjustment` to the total; redeploy `workiz-push-payment`; re-run the earlier regression (pay a TEST job in full → Workiz `Done`).
- [ ] **Step 2: Write `task5.sh`** with assertions: with $30/$25 rates, a form of 60 kitchen min, 15 drive min, gas 10, tolls 5 → `payTotal == 51.25` and `earnedTotal` rises by exactly that; filing again → `alreadyFiled:true`, `earnedTotal` unchanged; missing kitchen minutes → 400 with `missing` containing `kitchen_min`; `pay_method:'unpaid'` with a balance still owed → files and pays; another worker's job → 403; `undo` clears pay and `filed_at` (`earnedTotal` drops back); changing the worker's rate afterwards does not change an already filed job's `pay_total`. Run: fail.
- [ ] **Step 3: Implement `job-file`** to the contract. On file, in one update set `completed, completed_at, filed_at, payment_method, work_minutes, drive_minutes, gas, tolls, cash_collected, items_done, worker_notes, pay_kitchen, pay_drive, pay_total, rate_kitchen_used, rate_drive_used, paid_in_full`; if `cash_received > 0` call `workiz-push-payment` (`event:'offline'`, `method:pay_method`). Idempotent via `filed_at`.
- [ ] **Step 4: Deploy; run `task5.sh`: all pass.**
- [ ] **Step 5: Checkpoint.**

---

### Task 6: Worker page — form, two views, earnings, celebration

**Files:**
- Modify: `worker.html`
- Create: `scripts/make_preview.py`

**Interfaces:**
- Consumes: `job-file` (Task 5). Earned total read from the worker's own `bookings` rows (RLS already allows).
- Produces `scripts/make_preview.py <page.html> <fixture.json> <out.html>` — injects fixture jobs and stubs `fetch`, so any page can be previewed without a login or network.

- [ ] **Step 1: Write `make_preview.py`** (generalizing the preview built earlier this session) and a fixture with three jobs (one open with a $100 deposit, one with sinks, one already filed with `pay_total: 51.25`).
- [ ] **Step 2: Add the view toggle** ("All jobs today" / "One job at a time" with Next/Previous) persisted in `localStorage`.
- [ ] **Step 3: Add `gas` and `tolls` boxes**, keep "Money received — not including tip" and the "Driving to this job" label; replace `markDone` with a call to `job-file` (`action:'file'`); show the server's `missing` list under the button; the File button stays disabled until the form is locally complete (same rules as Task 5). Replace the direct `PATCH` and the Workiz call in `markDone`; `undo` calls `job-file` with `action:'undo'`.
- [ ] **Step 4: Add the header "Earned: $X"** and the celebration overlay shown on a successful file: balloons/confetti, "You earned $<payTotal> on this job!", "You're now owed $<earnedTotal> in total" with a count-up; dismiss on tap.
- [ ] **Step 5: Verify in the preview:** incomplete form → File disabled, with a clear reason; complete form → enabled; stubbed success response → celebration shows the right numbers. Then verify live with the test worker JWT against a TEST job (file → earnings header updates).
- [ ] **Step 6: Checkpoint** — open the preview for the owner.

---

### Task 7: Worker page — on-site revisions UI

**Files:**
- Modify: `worker.html`

**Interfaces:**
- Consumes: `job-revise` (Task 4), `CATALOG` prices (embedded in the page as a constant that must equal `catalog.ts`; add a comment pointing to it).

- [ ] **Step 1: Per item, add "Didn't do this"** (note required, then call `job-revise` with `kind:'removed'`); show the item struck through with its note; the "to collect" amount updates from the response `owed`.
- [ ] **Step 2: Add an "Add item" dropdown** of every `CATALOG` entry with an editable price field and a required note (`kind:'added'`); an "Edit price" action on existing items with a required note (`kind:'repriced'`). Show a "refund due $X — office will handle it" line when the response has `refundDue > 0`.
- [ ] **Step 3: Verify in the preview** with a stubbed `job-revise`, then live with the test worker JWT: remove stovetop → owed drops by 50; empty note blocked in the page before calling.
- [ ] **Step 4: Checkpoint.**

---

### Task 8: Admin console (`admin.html`)

**Files:**
- Create: `admin.html`

**Interfaces:**
- Consumes: staff login/token pattern from `dashboard.html` (`pk_staff_token`); tables `bookings`, `workers`, `job_revisions`.

- [ ] **Step 1: Staff login gate** copied from the dashboard pattern (same token key); nothing loads without a valid staff token.
- [ ] **Step 2: Open jobs screen:** all bookings with `filed_at is null`, status not `declined`, assigned or not; chips for Overdue (service date before today), Today, Upcoming, Unassigned; grouped by worker with counts; each row links to the dashboard booking.
- [ ] **Step 3: Worker view:** choose a worker to see their jobs for a chosen date as they'd see them, their filed jobs, `earnedTotal`, and editable `hourly_rate` / `drive_rate` (saved with a staff `PATCH` on `workers`).
- [ ] **Step 4: Revisions to review:** all `job_revisions`, newest first, with flagged ones highlighted, the worker's note, price effect and `workiz_sync` status; a "Reviewed" button sets `reviewed_at`/`reviewed_by`; a filter for unreviewed.
- [ ] **Step 5: Verify** in the preview with fixtures, then live: after Task 4/5 test runs, the revision and the filed job appear with correct numbers; a worker login cannot open the data (page shows login/blocked).
- [ ] **Step 6: Checkpoint.**

---

### Task 9: Dashboard integration

**Files:**
- Modify: `dashboard.html`

- [ ] **Step 1: Include `adjustment` in `discountedTotal(r)`** so remaining balance and the pre-filled "Charge card" amount match what the worker sees.
- [ ] **Step 2: Show a refund-due flag** in the payment section when paid-so-far exceeds the new total (no charge button, no automatic refund).
- [ ] **Step 3: Add a count badge** of unreviewed revisions linking to `admin.html`, and a link to the admin console in the menu.
- [ ] **Step 4: Verify** with a TEST job that has a removal: dashboard remaining equals the worker's `owed`, and charging the remaining amount takes the job to `Done` in Workiz.
- [ ] **Step 5: Checkpoint.**

---

### Task 10: Rollout and cleanup (needs the owner's explicit OK at each step)

- [ ] **Step 1: Create real worker records and logins** (existing `create-worker-login` function; one `workers` row per person with rates left at 30/25 unless told otherwise).
- [ ] **Step 2: Put the website changes live** (all local page edits from this project: `index.html`, `dashboard.html`, `worker.html`, `admin.html`) — only when the owner says go; confirm the hosting method with them first.
- [ ] **Step 3: Delete test data** (TEST bookings and their Workiz jobs, the TEST worker, `job_revisions` test rows) and the temporary functions `workiz-list-items`, `stripe-check`.
- [ ] **Step 4: Rotate the Supabase secret key** pasted in chat; update `SB_SECRET` usage.
- [ ] **Step 5: Commit the work** in sensible chunks, only if the owner asks.
