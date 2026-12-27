# Admin time clock + hourly pay — design

**Date:** 2026-12-27
**Status:** Proposed (awaiting owner approval)

## Intent / why

Noam needs to pay office admins (secretaries) by the hour during the Pesach crunch.
Today admins have no rate and no time tracking at all — only field *workers* are paid
(per job, minutes × rate). This adds, for admins: an hourly rate Noam sets, a
clock-in/clock-out on the admin page, and an owner-only view of everyone's tracked
hours and pay. It is explicitly a Pesach-season tool, so there is one rate (no
separate "normal vs crunch" rate).

## Goals

- Each admin has one hourly rate, set by the owner only.
- An admin can clock in and clock out from the admin page they already use, with a
  live running timer while on the clock.
- Each recorded shift snapshots the rate in effect at clock-in, so later rate changes
  never rewrite past pay (same principle as worker job-pay).
- Owner sees everyone's shifts, hours, and pay, and can correct any shift's in/out
  times (this is how a forgotten clock-out is fixed).
- A regular admin sees only their own clocked time — never rates, never dollars,
  never anyone else's hours. (Exception: the clock-out celebration, below, shows that
  admin their *own* shift earnings at the moment they clock out.)
- When an admin clocks out, a short celebration shows what they just earned this shift
  ("🎉 You earned $48.40 — 2h 12m × $22/hr").
- Owner sees a running **amount owed** per admin and a grand total, and can mark
  shifts (or a whole balance) **paid**, so owed = unpaid shifts only and drops after
  payment.

## Non-goals

- No separate crunch vs normal rate (this is already the crunch tool).
- No auto-close of a forgotten shift — owner corrects times by hand.
- No admin self-editing of recorded shifts.
- No payroll export or electronic payout — "mark as paid" is a manual bookkeeping
  flag the owner sets after paying by their own means (Zelle/cash/etc.); the feature
  records hours, shows pay owed, and tracks what's been marked paid, but moves no
  money.
- Nothing changes for field workers; their existing pay flow is untouched.

## Anti-goals

- The pay record must not be silently tamperable by a non-owner admin. If an admin
  could edit their own recorded times or see/alter rates, the record is worthless.

## Constraints

- Static HTML + Supabase (PostgREST + RLS). No build step.
- Staff identity: `staff_phones` row keyed by `user_id` (= `auth.uid()`), with an
  existing `is_admin` flag. "Owner" for this feature = `is_admin = true`.
- `is_worker()` SECURITY DEFINER function already exists and distinguishes field
  workers from office staff; admins are staff who are NOT workers.
- Rate-snapshot pattern already established by worker job-pay (`rate_kitchen_used`
  etc.); mirror it.

## Resolved during builder review (2026-12-27)

These were open questions a reviewer raised; the owner's answers and the builder
calls are recorded here so the plan is unambiguous.

- **Who can clock in (owner's call):** any authenticated non-worker can clock in — no
  separate "add admin" step. There is no positive "office staff" flag beyond "not a
  worker"; the page gate already works this way. A secretary who has never opened
  phone settings may have no `staff_phones` row yet — so clock-in must NOT depend on a
  `staff_phones` row existing. The shift's `rate_used` is read from that admin's
  `admin_hourly_rate` **if** a row exists, else null.
- **No rate set yet (owner's call):** a shift clocked before the owner sets a rate is
  recorded with its hours and `rate_used = null`, shown as "no rate set" (pay counts
  as $0 toward owed). After the owner sets a rate, they may edit the shift to apply it
  via the same owner edit path; nothing is lost.
- **Owner detection (builder call):** reuse the already-deployed `is_phone_admin()`
  SECURITY DEFINER function (identical check: `staff_phones.is_admin` for
  `auth.uid()`) everywhere the design said `is_office_admin()`. Do NOT add a redundant
  twin. Existing `staff_phones` RLS already uses it.
- **Tamper guard (builder call):** the non-owner's clock-out must not be a free-form
  UPDATE (that could write `paid_at`/`rate_used`/`clock_in`). Clock-out goes through a
  SECURITY DEFINER function `admin_clock_out()` that stamps `clock_out = now()` on the
  caller's own open shift and nothing else. Non-owners get NO direct UPDATE on
  `admin_shifts`; INSERT (own clock-in) and SELECT (own rows) only. The database, not
  review discipline, enforces the pay-record anti-goal.
- **Timezone (builder call):** week/day bucketing for the hours view is computed in US
  Eastern (`America/New_York`), since all staff are Eastern. A late-night shift lands
  on its real local day.

## Approaches considered

1. **Reuse `staff_phones` + a new `admin_shifts` table (chosen).** Add an
   `admin_hourly_rate` column to the existing `staff_phones` roster; record each
   clock-in as a row in a new `admin_shifts` table that snapshots the rate. Owner UI
   lives in the admin panel that already manages the staff roster. Fits every existing
   pattern; smallest new surface.
2. **A separate time-clock page + table.** Rejected: Noam chose the button on the
   admin page, and a second page is extra surface with no benefit here.
3. **Reuse the worker pay tables for admins too.** Rejected: worker pay is per-job
   (minutes × rate), not per-shift wall-clock time; forcing admins into it would
   distort both. A dedicated shift table is simpler and clearer.

## The design

### Data

- `staff_phones.admin_hourly_rate` — numeric, nullable (null = not set yet). Dollars
  per hour.
- New table `admin_shifts`:
  - `id` uuid pk
  - `user_id` uuid not null (the admin)
  - `staff_email` text (denormalized for display, like messages/calls do)
  - `clock_in` timestamptz not null default now()
  - `clock_out` timestamptz null (null = currently on the clock)
  - `rate_used` numeric null (snapshot of `admin_hourly_rate` at clock-in)
  - `edited_by` text null, `edited_at` timestamptz null (set when owner corrects times)
  - `paid_at` timestamptz null (null = unpaid; set when owner marks it paid)
  - `paid_by` text null (which owner marked it paid)
  - `created_at` timestamptz default now()
  - Partial unique index on `user_id WHERE clock_out IS NULL` → an admin can have at
    most one open shift at a time (prevents double clock-in).

### RLS on `admin_shifts`

- An admin (authenticated, not a worker) may `INSERT` a row only with their own
  `user_id` (`WITH CHECK user_id = auth.uid() AND NOT is_worker()`), and may `SELECT`
  only their own rows. They get **no direct UPDATE** — clock-out is done through the
  `admin_clock_out()` function below, so they can never write `paid_at`, `rate_used`,
  or `clock_in`.
- An owner (`is_phone_admin()`) may `SELECT` and `UPDATE` all rows → see everyone, fix
  times, and set/clear `paid_at`/`paid_by`. (No general DELETE; owner edits rather
  than deletes.)
- Anon: nothing.
- **Clock-out function:** `admin_clock_out()` — SECURITY DEFINER, sets
  `clock_out = now()` on the caller's own single open shift (where
  `user_id = auth.uid() AND clock_out IS NULL`) and returns that row; touches no other
  column and no other user's rows. Called via PostgREST RPC. This is the only way a
  non-owner closes a shift, so the tamper guard is in the database.
- **Owner detection:** reuse the existing deployed `is_phone_admin()` SECURITY DEFINER
  STABLE function. Do not create a new twin.

### Rate on clock-in

Clock-in reads the admin's own `admin_hourly_rate` and writes it into the new row's
`rate_used`. If no rate is set, `rate_used` is null and the owner view shows "no rate
set" rather than $0 — so a missing rate is visible, not silently free.

### UI — admin page (every admin)

A small clock card near the top of the admin page:

- Off: `⚪ Not clocked in   [ Clock In ]`
- On:  `🟢 On the clock since 9:02am · 2h 14m   [ Clock Out ]` — timer updates live
  (client-side, once a minute is enough; recompute from `clock_in` so it survives a
  refresh).
- If the admin's only open shift started on an earlier day:
  `⚠ Still clocked in since Wed 9:02am   [ Clock Out ]` — makes a forgotten clock-out
  obvious to the admin too.

On load, the page checks for this admin's own open shift (clock_out is null) and shows
the right state. Clock In inserts a row (reading `admin_hourly_rate` into `rate_used`
if the admin has a `staff_phones` row, else null). Clock Out calls the
`admin_clock_out()` RPC, which returns the just-closed row for the celebration below.

**Clock-out celebration.** Right after a successful clock-out, a short celebratory
message pops up showing *that shift's* earnings, computed client-side from the row's
`clock_in`/`clock_out`/`rate_used`:

> 🎉 Nice work! You earned **$48.40** this shift — 2h 12m × $22/hr.

It dismisses on click/tap or after a few seconds. This is the one place a non-owner
admin sees their own dollars — their own single shift, never a rate they can change
and never anyone else's numbers. If `rate_used` is null (no rate set), the celebration
instead thanks them for the time worked without a dollar figure.

### UI — owner-only hours view

In the existing owner-only staff/roster panel (gated by `iAmAdmin()`):

- Each admin roster row gains a **rate field** (`$/hr`) with a Save, owner-only.
  Because a secretary may not have a `staff_phones` row yet, the owner view lists
  anyone who has clocked a shift (distinct `user_id`/`staff_email` from
  `admin_shifts`) even if they have no roster row; saving a rate for such a person
  upserts their `staff_phones` row (keyed by `user_id`) with the rate. So the owner
  can always set a rate for anyone who has worked.
- A **"Hours & pay"** section: a table of shifts, defaulting to the current week
  (Sun–Sat), grouped by admin:
  - columns: day, clock-in, clock-out, hours, pay (hours × rate_used), paid?
  - an open shift shows "— (open) ⚠"
  - a shift with no rate_used shows "no rate set" in the pay column
  - per-admin total hours + total pay for the range
  - a week back/forward control (reuse the existing date-shift pattern)
  - an **Edit** control per shift → lets the owner set clock-in / clock-out
    date+time; saving stamps `edited_by`/`edited_at`.
- An **"Amount owed"** summary at the top of the section, independent of the week
  filter — for each admin: **owed now** = sum of pay over all unpaid, closed shifts
  (`paid_at` is null, `clock_out` not null), plus **paid to date**, plus a **grand
  total owed** across all admins. Each shift row has a **Mark paid** control, and each
  admin has a **Mark all paid** button that stamps `paid_at = now()` / `paid_by` on
  that admin's unpaid closed shifts. Marking paid lowers "owed now"; it is reversible
  by the owner (an **Unmark** sets `paid_at` back to null). Open shifts are never
  markable as paid.

A regular (non-owner) admin never sees the rate field or the hours/pay table — the
whole section is inside the `iAmAdmin()` gate, and RLS backs that up so it can't be
read even by hand.

## Left to the builder

- Exact placement of the clock card on the admin page (top of the shell, near the
  existing crumb/header).
- Whether the live timer ticks every 1s or every 30–60s (either is fine; recompute
  from `clock_in`, don't accumulate).
- Reuse of existing date-range/week-shift helpers for the hours view.
- Phrasing of the "no rate set" and "still open" states, matching existing copy tone.
```