# Filed Jobs Views — Design

**Date:** 2026-12-09
**Status:** Awaiting approval

## Intent & why

Once a worker files (closes) a job, it disappears from the admin console's
main list (which only shows open jobs: `filed_at=is.null`). Noam has no
single place to find filed jobs, and workers can't pull up jobs they've
already done. This adds a "find closed jobs" capability on both ends, plus
a safe way for a worker to request a fix on a closed job without being able
to change it themselves.

## Goals

- **Admin:** one place ("Filed jobs" section) listing ALL filed jobs across
  every worker, newest first, click to see details.
- **Admin:** keep/surface the existing per-worker "Recently filed" list so a
  single worker's filed jobs are visible individually.
- **Worker app:** a "Closed jobs" view — the worker's own filed jobs,
  read-only, newest first (~last 40), across all dates.
- **Worker app:** a "request a fix" button on a closed job that records the
  request as a flag on the job (no self-editing).
- **Admin:** surface that fix-request flag in the Filed jobs section.

## Non-goals

- Workers editing filed jobs directly (money, items, prices stay locked).
- Immediate push/SMS when a fix is requested (deferred until notifications
  are built; the flag is the interim mechanism).
- Full searchable history (recent list is enough for now).

## Anti-goals (would make this a failure)

- A worker changing a filed job's total after the fact.
- The admin console getting slower or the existing open-jobs list changing
  behavior.

## Approaches considered

1. **Separate section/tab + flag-on-job (chosen).** Add a Filed jobs section
   to admin, a Closed jobs view to the worker app, and a `fix_request`
   column on bookings. Reuses existing query patterns and the existing
   filed-job card renderers. No new infrastructure.
2. **Reuse the "money owed" list.** Rejected — that list is a subset (only
   jobs still owing), not all filed jobs, and conflating the two would hide
   fully-paid filed jobs.
3. **Immediate notification on fix request.** Rejected for now — needs the
   push/notification system that isn't built yet. Chosen approach uses a
   flag so this ships without waiting.

## What gets built

### Admin ("Filed jobs" section) — FIRST
- New view/section in `admin.html` alongside the existing ones.
- Query: `bookings?select=<cols>,filed_at,assigned_worker_id,fix_request
  &filed_at=not.is.null&order=filed_at.desc&limit=500`.
- List newest first, showing customer/job#, date, worker name, pay total,
  pay method. Click a row → existing booking detail.
- Rows with a `fix_request` show a visible flag ("⚑ Fix requested: …").

### Admin (per-worker) — already exists
- The Workers section already shows "Recently filed (last 30)" per worker
  (admin.html line ~313). Keep it; raise the limit to 100. No rebuild.

### Worker app ("Closed jobs" view) — SECOND
- Add a third button to the view bar in `worker.html`.
- Query: `bookings?select=*&assigned_worker_id=eq.<me>&filed_at=not.is.null
  &order=filed_at.desc&limit=40`.
- Render read-only (reuse `filedCardHtml`), across all dates (not tied to
  the date picker the way "today" views are).
- Each closed job gets a "Something wrong? Request a fix" button → a small
  text box → PATCH the booking's `fix_request` field with the worker's note
  (+ timestamp). No other field is writable here.

### Database
- Add nullable text column `fix_request` to `bookings` (and a
  `fix_requested_at` timestamp). RLS: a worker may set `fix_request` only on
  their own filed jobs; staff can read/clear it.

## Left to the builder

- Exact button label/placement styling to match existing UI.
- Whether the admin flag is clearable by one click (propose: yes, clears
  `fix_request`).
