# Admin Time Clock + Hourly Pay Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let office admins clock in/out from the admin page, pay them by an owner-set hourly rate, celebrate earnings at clock-out, and give the owner a secured hours-and-pay view with owed/paid tracking.

**Architecture:** Static single-page admin (`admin.html`) talking to Supabase via PostgREST. New `admin_shifts` table + an `admin_hourly_rate` column on `staff_phones`. Clock-out runs through a SECURITY DEFINER RPC so non-owners can never touch the pay record. Owner-only UI reuses the existing `iAmAdmin()` gate and `is_phone_admin()` RLS helper. No build step; verification is DB-level (SQL probes against RLS) plus `node --check` on the extracted scripts.

**Tech Stack:** HTML + vanilla JS (PostgREST fetch), Supabase Postgres (RLS, SQL functions), MCP tools for migrations/SQL.

**Spec:** `docs/superpowers/specs/2026-12-27-admin-time-clock-design.md`

## Global Constraints

- Supabase project ref: `qkgdobpazyoxesyiznus`. URL `https://qkgdobpazyoxesyiznus.supabase.co`.
- Publishable/anon key (in-page): `sb_publishable_cjaMPpEPhe-HxUd616SSRg_ShraAso2`. Staff access token in `localStorage.pk_staff_token`; `H()` (admin.html:520) builds auth headers.
- Owner = `is_phone_admin()` (deployed: `coalesce((select is_admin from staff_phones where user_id=auth.uid()), false)`). **Reuse it; do not create `is_office_admin()`.**
- Field worker = `is_worker()` (deployed: `exists(select 1 from workers where user_id=auth.uid())`). An admin is any authenticated user where `is_worker()` is false.
- Client-side owner gate helper already exists: `iAmAdmin()` (admin.html:3163) = `!!(myPhone() && myPhone().is_admin)`.
- A non-owner gets NO direct UPDATE on `admin_shifts`; clock-out is only via the `admin_clock_out()` RPC. This is the pay-record anti-goal, enforced in the DB.
- Week/day bucketing for the hours view is computed in `America/New_York`.
- Money shown with the existing `usd()` helper; HTML escaped with the existing `esc()` helper.
- Rate is a single all-year rate (this is the Pesach-season tool); no normal-vs-crunch split.
- Field workers' existing pay flow (`workers.hourly_rate`, `saveRates`) is untouched. The admin rate lives on `staff_phones.admin_hourly_rate` — a different table/column, no clash.
- Syntax-check rule before any commit that changes `admin.html`: extract inline scripts and run `node --check` on the **main** (non-module) and **module** (`type=module`) blocks SEPARATELY, then `getDiagnostics` (minSeverity Error). Extraction snippet is in Task 4.

## Review Focus

- **Non-owner tamper:** a logged-in non-owner admin must not be able to UPDATE `admin_shifts` directly (set `paid_at`, change `rate_used` or `clock_in`), nor read/close another user's shift. Covered by Task 2 RLS probes, but re-verify at review that no direct non-owner UPDATE policy exists.
- **Double clock-in:** clocking in while already on the clock must not create a second open shift. Covered by the partial unique index (Task 1) + Task 3 probe.
- **Clock-out with no open shift / someone else's shift:** `admin_clock_out()` must close only the caller's own open shift and no-op (or error cleanly) otherwise. Covered by Task 2 probe.
- **No rate set:** a shift with `rate_used = null` must record hours, count $0 toward owed, and show "no rate set" — never crash the owner totals or the celebration. Covered by Task 3 (celebration) + Task 5 (owed math) probes.
- **Open shift in pay math:** an open shift (`clock_out IS NULL`) must be excluded from hours totals, pay, and owed (you can't pay time not yet ended), and must not be markable paid. Covered by Task 5.

---

## Task 1: Schema — `admin_hourly_rate` column + `admin_shifts` table

**Files:**
- Migration (via `mcp__supabase__apply_migration`), name `admin_time_clock_schema`.

**Interfaces:**
- Produces: table `public.admin_shifts(id uuid pk default gen_random_uuid(), user_id uuid not null, staff_email text, clock_in timestamptz not null default now(), clock_out timestamptz, rate_used numeric, edited_by text, edited_at timestamptz, paid_at timestamptz, paid_by text, created_at timestamptz default now())`; partial unique index `admin_shifts_one_open` on `(user_id) where clock_out is null`; column `public.staff_phones.admin_hourly_rate numeric`.

- [ ] **Step 1: Apply the migration**

Create the column (idempotent) and table:
```sql
alter table public.staff_phones add column if not exists admin_hourly_rate numeric;

create table if not exists public.admin_shifts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  staff_email text,
  clock_in timestamptz not null default now(),
  clock_out timestamptz,
  rate_used numeric,
  edited_by text,
  edited_at timestamptz,
  paid_at timestamptz,
  paid_by text,
  created_at timestamptz default now()
);
create unique index if not exists admin_shifts_one_open
  on public.admin_shifts (user_id) where clock_out is null;
alter table public.admin_shifts enable row level security;
```

- [ ] **Step 2: Verify structure**

Run (via `execute_sql`):
```sql
select column_name,data_type from information_schema.columns
where table_name='admin_shifts' order by ordinal_position;
select indexdef from pg_indexes where indexname='admin_shifts_one_open';
select column_name from information_schema.columns
where table_name='staff_phones' and column_name='admin_hourly_rate';
```
Expected: all 11 `admin_shifts` columns listed; the partial unique index definition contains `WHERE (clock_out IS NULL)`; `admin_hourly_rate` row present.

- [ ] **Step 3: Commit**
```bash
git add docs/superpowers/plans/2026-12-27-admin-time-clock.md docs/superpowers/specs/2026-12-27-admin-time-clock-design.md
git commit -m "Admin time clock: schema (admin_shifts + admin_hourly_rate)"
```
(Migration already lives in Supabase; this commit records the plan/spec. The DB object is the deliverable, verified in Step 2.)

---

## Task 2: RLS policies + `admin_clock_out()` function

**Files:**
- Migration (via `apply_migration`), name `admin_time_clock_rls`.

**Interfaces:**
- Consumes: `admin_shifts` (Task 1), `is_worker()`, `is_phone_admin()`.
- Produces: RPC `public.admin_clock_out() returns public.admin_shifts` (SECURITY DEFINER) — closes the caller's own open shift; policies: non-owner INSERT-own + SELECT-own, owner SELECT-all + UPDATE-all.

- [ ] **Step 1: Apply the migration**
```sql
-- Non-owner admin: insert only own rows, while not a worker.
create policy admin_shifts_ins_own on public.admin_shifts
  for insert to authenticated
  with check (user_id = auth.uid() and not public.is_worker());

-- Read: own rows, OR everything if owner.
create policy admin_shifts_sel on public.admin_shifts
  for select to authenticated
  using (user_id = auth.uid() or public.is_phone_admin());

-- Update: OWNER ONLY (fix times, set/clear paid_at). No non-owner update policy exists.
create policy admin_shifts_upd_owner on public.admin_shifts
  for update to authenticated
  using (public.is_phone_admin()) with check (public.is_phone_admin());

-- Clock-out path for non-owners: SECURITY DEFINER, touches only clock_out on caller's own open shift.
create or replace function public.admin_clock_out()
  returns public.admin_shifts
  language sql security definer set search_path to 'public' as $$
  update public.admin_shifts
     set clock_out = now()
   where user_id = auth.uid() and clock_out is null
  returning *;
$$;
revoke all on function public.admin_clock_out() from public;
grant execute on function public.admin_clock_out() to authenticated;
```

- [ ] **Step 2: Verify policies + function exist**
```sql
select policyname, cmd from pg_policies where tablename='admin_shifts' order by policyname;
select proname, prosecdef from pg_proc where proname='admin_clock_out';
```
Expected: three policies — `admin_shifts_ins_own` (INSERT), `admin_shifts_sel` (SELECT), `admin_shifts_upd_owner` (UPDATE); NO non-owner UPDATE policy. `admin_clock_out` present with `prosecdef = true`.

- [ ] **Step 3: Behavioral probe — clock-out closes only the caller's own open shift**

Simulate with an explicit user id (no auth context needed for the logic check): insert two open shifts for two fake user ids, then run the function body scoped to one of them, confirm only that one closes. Run:
```sql
begin;
insert into public.admin_shifts(user_id, staff_email) values
  ('00000000-0000-0000-0000-00000000aaaa','a@test'),
  ('00000000-0000-0000-0000-00000000bbbb','b@test');
-- emulate admin_clock_out() for user aaaa:
update public.admin_shifts set clock_out = now()
 where user_id='00000000-0000-0000-0000-00000000aaaa' and clock_out is null;
select user_id, (clock_out is null) as still_open from public.admin_shifts
 where staff_email in ('a@test','b@test') order by staff_email;
rollback;
```
Expected: `a@test` row `still_open=false`, `b@test` row `still_open=true`. (Rollback leaves no test data.)

- [ ] **Step 4: Commit**
```bash
git add docs/superpowers/plans/2026-12-27-admin-time-clock.md
git commit -m "Admin time clock: RLS + admin_clock_out() (pay record locked to owner)"
```

---

## Task 3: Clock card on the admin page (clock in / out + live timer + celebration)

**Files:**
- Modify: `admin.html` — add state + helpers near the settings helpers (around admin.html:597), a clock card element near the shell top (after `<div class="crumb">Admin</div>`, admin.html:419, or at the top of `#view`'s header — builder picks a spot that renders on every tab), wire into `start()` (admin.html:4431) load.
- Test: `/private/tmp/claude-501/s/076291293571/scratchpad/clock_calc.test.mjs` (pure-function node test for the earnings/elapsed math).

**Interfaces:**
- Consumes: `H()`, `SUPABASE_URL`, `staffUserId`, `staffEmail`, `myPhone()`, `usd()`, `esc()`; `admin_shifts` + `admin_clock_out()` (Tasks 1–2).
- Produces: `shiftElapsedMs(clockIn, clockOut, now)` → number; `shiftEarnings(clockIn, clockOut, rate)` → number (dollars, 0 when rate null); `fmtDur(ms)` → "2h 14m"; `loadMyShift()`, `clockIn()`, `clockOut()`, `renderClockCard()`, `showEarningsCelebration(row)`.

- [ ] **Step 1: Write the failing test for the pure math**
```js
import assert from 'node:assert';
import { shiftElapsedMs, shiftEarnings, fmtDur } from '../clock_calc.mjs';
const t0='2026-12-27T09:02:00-05:00', t1='2026-12-27T11:14:00-05:00';
assert.equal(shiftElapsedMs(t0,t1), (2*60+12)*60*1000);
assert.equal(fmtDur((2*60+12)*60*1000),'2h 12m');
assert.equal(Math.round(shiftEarnings(t0,t1,22)*100)/100, 48.40); // 2.2h*22
assert.equal(shiftEarnings(t0,t1,null), 0);          // no rate set
assert.equal(shiftEarnings(t0,null,22), 0);          // open shift earns 0 until closed
console.log('clock_calc OK');
```

- [ ] **Step 2: Run it, verify it fails**

Run: `node /private/tmp/claude-501/s/076291293571/scratchpad/clock_calc.test.mjs`
Expected: FAIL (module `clock_calc.mjs` not found).

- [ ] **Step 3: Implement the three pure functions**

Write `clock_calc.mjs` in the scratchpad exporting `shiftElapsedMs`, `shiftEarnings`, `fmtDur` with the behavior the test pins (open shift → 0 earnings; null rate → 0; `fmtDur` floors to whole minutes as `<h>h <m>m`, or `<m>m` under an hour). These are the exact bodies that will be inlined into `admin.html`; the scratchpad copy exists only to test them.

- [ ] **Step 4: Run it, verify it passes**

Run: `node /private/tmp/claude-501/s/076291293571/scratchpad/clock_calc.test.mjs`
Expected: `clock_calc OK`.

- [ ] **Step 5: Add the clock card + helpers to admin.html**

Inline the three tested functions. Add:
- `let myShift=null;` state (the caller's open shift row, or null).
- `loadMyShift()` → `GET admin_shifts?user_id=eq.<id>&clock_out=is.null&limit=1` with `H()`; sets `myShift`.
- `clockIn()` → `POST admin_shifts` with `{user_id:staffUserId, staff_email:staffEmail, rate_used: myPhone()?.admin_hourly_rate ?? null}` (Prefer `return=representation`); set `myShift` to the created row; `renderClockCard()`; start the ticking interval.
- `clockOut()` → `POST rpc/admin_clock_out` (empty body); take the returned row; `showEarningsCelebration(row)`; clear `myShift`; `renderClockCard()`.
- `renderClockCard()` → off state `⚪ Not clocked in [Clock In]`; on state `🟢 On the clock since <h:mm am> · <fmtDur> [Clock Out]`, and if `clock_in` is before today (America/New_York) prefix `⚠ Still clocked in since <Day h:mm am>`. A once-a-minute interval re-renders the elapsed text while on the clock (recompute from `clock_in`, never accumulate); clear it on clock-out.
- `showEarningsCelebration(row)` → a dismissible overlay: `🎉 Nice work! You earned <usd(shiftEarnings(...))> this shift — <fmtDur> × $<rate>/hr`; when `rate_used` is null, show `🎉 Thanks for the <fmtDur> — ask the office to set your rate.` Dismiss on click or after ~5s.
- Wire Clock In / Clock Out buttons into the existing central click handler (the one near admin.html:4054) by element id, mirroring the `savePesach`/`addAreaBtn` pattern.
- In `start()` (admin.html:4431), after `staffUserId` is set, call `await loadMyShift();` and render the card.

- [ ] **Step 6: Syntax-check (both script blocks) + diagnostics**

Run the extraction + `node --check` from Task 4's Step-1 snippet, then `getDiagnostics` (Error). Expected: `MAIN OK`, `MODULE OK`, zero error diagnostics.

- [ ] **Step 7: Commit**
```bash
git add admin.html docs/superpowers/plans/2026-12-27-admin-time-clock.md
git commit -m "Admin time clock: clock in/out card with live timer + earnings celebration"
```

---

## Task 4: Owner — set each admin's hourly rate

**Files:**
- Modify: `admin.html` — load `admin_hourly_rate` in `loadStaffPhones()` (admin.html:3158 select list); add a rate field + Save per admin row in the owner roster panel (the `iAmAdmin()` block around admin.html:3264); add a `saveAdminRate(userId)` helper and wire its button; include anyone who has clocked a shift but has no roster row.

**Interfaces:**
- Consumes: `staffPhones`, `iAmAdmin()`, `H()`, `loadStaffPhones()`, `admin_shifts` (for distinct workers), `staff_phones.admin_hourly_rate`.
- Produces: `saveAdminRate(userId, rate)` → upserts `staff_phones` (on_conflict `user_id`) with `admin_hourly_rate`; `rosterPeople()` → merged list of staff_phones rows + any distinct `admin_shifts` user not already in the roster.

- [ ] **Step 1: Extend the roster load**

Add `admin_hourly_rate` to the `staff_phones` select at admin.html:3158 (`...is_admin,admin_hourly_rate`).

- [ ] **Step 2: Add rate UI + save, owner-only**

In the `iAmAdmin()` roster panel, render per person a `$/hr` number input (value `admin_hourly_rate ?? ''`, placeholder "no rate") + a Save button `data-adminrate="<user_id>"`. Build the people list from `rosterPeople()`: all `staffPhones` plus any `user_id` seen in a one-shot `GET admin_shifts?select=user_id,staff_email` that isn't already in `staffPhones` (so the owner can rate someone who has clocked a shift but never set phone prefs). `saveAdminRate(userId, rate)` → `POST staff_phones?on_conflict=user_id` with `{user_id, admin_hourly_rate:rate, updated_at:now}` Prefer merge-duplicates; on success refresh `loadStaffPhones()` and re-render. Validate `0 ≤ rate ≤ 500`; blank clears to null. Wire the Save button in the central click handler.

- [ ] **Step 3: Syntax-check + diagnostics**

Extraction snippet (run from repo root):
```js
node -e 'const fs=require("fs");const h=fs.readFileSync("admin.html","utf8");const re=/<script\b([^>]*)>([\s\S]*?)<\/script>/gi;let m,main="",mod="";while((m=re.exec(h))){const a=m[1]||"",b=m[2]||"";if(/\bsrc\s*=/.test(a))continue;if(/type\s*=\s*["\x27]module["\x27]/.test(a))mod+="\n"+b;else main+="\n"+b;}fs.writeFileSync("/private/tmp/claude-501/s/076291293571/scratchpad/admin_main.js",main);fs.writeFileSync("/private/tmp/claude-501/s/076291293571/scratchpad/admin_mod.mjs",mod);console.log("extracted")'
node --check /private/tmp/claude-501/s/076291293571/scratchpad/admin_main.js && echo MAIN OK
node --check /private/tmp/claude-501/s/076291293571/scratchpad/admin_mod.mjs && echo MODULE OK
```
Then `getDiagnostics` (Error). Expected: `MAIN OK`, `MODULE OK`, zero errors.

- [ ] **Step 4: Commit**
```bash
git add admin.html docs/superpowers/plans/2026-12-27-admin-time-clock.md
git commit -m "Admin time clock: owner sets each admin's hourly rate"
```

---

## Task 5: Owner — hours & pay view (week table, edit times, owed/paid)

**Files:**
- Modify: `admin.html` — an owner-only "Hours & pay" section (inside `iAmAdmin()`), rendered where the roster panel lives; week back/forward reusing the `schedShift` date-shift pattern (admin.html:1239); edit-shift and mark-paid helpers + their click wiring.
- Test: `/private/tmp/claude-501/s/076291293571/scratchpad/owed_calc.test.mjs` (pure-function node test for week bucketing + owed math).

**Interfaces:**
- Consumes: `admin_shifts` (owner reads all via RLS), `is_phone_admin()`, `usd()`, `esc()`, `shiftElapsedMs`/`shiftEarnings` (Task 3).
- Produces: `weekRangeET(anchorDate)` → `{start,end}` covering Sun–Sat in America/New_York; `owedForPerson(shifts)` → `{owedNow, paidToDate}` (closed shifts only; owed = unpaid, paid = `paid_at` set); `markShiftPaid(id, paid)`; `saveShiftTimes(id, clockIn, clockOut)`.

- [ ] **Step 1: Write the failing test**
```js
import assert from 'node:assert';
import { weekRangeET, owedForPerson } from '../owed_calc.mjs';
// Sun–Sat week containing Wed 2026-12-30 (ET) is Dec 27 00:00 .. Jan 3 00:00 ET
const w=weekRangeET('2026-12-30');
assert.equal(w.start,'2026-12-27'); assert.equal(w.end,'2027-01-03');
const shifts=[
  {clock_in:'2026-12-27T09:00-05:00',clock_out:'2026-12-27T14:00-05:00',rate_used:20,paid_at:null},   // owed 100
  {clock_in:'2026-12-28T09:00-05:00',clock_out:'2026-12-28T12:00-05:00',rate_used:20,paid_at:'x'},     // paid 60
  {clock_in:'2026-12-29T09:00-05:00',clock_out:null,rate_used:20,paid_at:null},                        // open -> 0, not owed
  {clock_in:'2026-12-29T09:00-05:00',clock_out:'2026-12-29T10:00-05:00',rate_used:null,paid_at:null},  // no rate -> 0
];
const r=owedForPerson(shifts);
assert.equal(r.owedNow,100); assert.equal(r.paidToDate,60);
console.log('owed_calc OK');
```

- [ ] **Step 2: Run it, verify it fails**

Run: `node /private/tmp/claude-501/s/076291293571/scratchpad/owed_calc.test.mjs`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `weekRangeET` + `owedForPerson`**

`weekRangeET(anchorDateStr)` returns the Sun–Sat window as `YYYY-MM-DD` strings in America/New_York. `owedForPerson(shifts)`: over **closed** shifts only (`clock_out` set), `owedNow` = sum of `shiftEarnings` where `paid_at` null, `paidToDate` = sum where `paid_at` set; open shifts and null-rate shifts contribute 0. Inline the same bodies into admin.html after testing.

- [ ] **Step 4: Run it, verify it passes**

Run: `node /private/tmp/claude-501/s/076291293571/scratchpad/owed_calc.test.mjs`
Expected: `owed_calc OK`.

- [ ] **Step 5: Build the owner Hours & pay UI**

Inside the `iAmAdmin()` area, add a section that:
- Loads all shifts once (`GET admin_shifts?select=*&order=clock_in.desc`, owner RLS returns all).
- **Amount owed summary** (ignores the week filter): per person `owedNow` / `paidToDate` from `owedForPerson`, a **Mark all paid** button (`PATCH admin_shifts?user_id=eq.<id>&clock_out=not.is.null&paid_at=is.null` → set `paid_at=now,paid_by=staffEmail`), and a **grand total owed**.
- **Week table** (default this week via `weekRangeET(todayStr())`, with ◀/▶ controls that shift the anchor by 7 days, reusing the `schedShift` pattern): rows grouped by person — day (ET), clock-in, clock-out (`— (open) ⚠` when null), hours (`fmtDur`), pay (`usd(shiftEarnings)` or `no rate set` when `rate_used` null), and a paid cell: **Mark paid**/**Unmark** per closed shift (`PATCH` that shift's `paid_at`). Per-person totals for the range.
- **Edit times:** an edit control per shift opens date+time inputs for clock-in/clock-out; Save → `PATCH admin_shifts?id=eq.<id>` with the new timestamps + `edited_by=staffEmail, edited_at=now`. Open shifts: editing may set a clock_out (this is the forgotten-clock-out fix).
- Wire every button (mark paid, unmark, mark all paid, edit, save edit, week ◀/▶) into the central click handler by data-attribute.

- [ ] **Step 6: Syntax-check + diagnostics**

Run the Task 4 Step-3 extraction snippet + `node --check` both blocks, then `getDiagnostics` (Error). Expected: `MAIN OK`, `MODULE OK`, zero errors.

- [ ] **Step 7: End-to-end RLS probe (owner vs non-owner), then clean up**

With real tokens if available, or by SQL reasoning against the policies: confirm (a) a non-owner cannot `PATCH admin_shifts` directly (no UPDATE policy for them), (b) `admin_clock_out()` closes only own shift, (c) owner can PATCH any shift's `paid_at`/times. Delete any probe rows created. Expected: non-owner direct update blocked; owner update allowed; no leftover test rows (`select count(*) from admin_shifts where staff_email like '%test%'` → 0).

- [ ] **Step 8: Commit**
```bash
git add admin.html docs/superpowers/plans/2026-12-27-admin-time-clock.md
git commit -m "Admin time clock: owner hours & pay view with owed/paid + time edits"
```

---

## Notes for the executor

- This is one artifact (`admin.html`) plus DB objects; tasks are mostly independent but UI Tasks 3–5 share the central click handler and the `iAmAdmin()` panel — read the live file region before each edit; the file changes across tasks.
- Do NOT commit/push without the owner's OK beyond the per-task commits the plan lists being staged locally; the owner has standing permission to push but still asks before merge/delete. Confirm with the owner before the first push.
- The earlier uncommitted Pesach-panel change in `admin.html` is unrelated work in progress; keep it intact (do not revert) and do not fold it into these commits unless the owner says so.
