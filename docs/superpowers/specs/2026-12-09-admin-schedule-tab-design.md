# Admin Schedule Tab — Design

**Date:** 2026-12-09
**Status:** Awaiting approval

## Intent & why

Noam wants one scheduling view inside the admin console: see all jobs on a
calendar (day / week / month), filter by worker and by location, and
filter by job status. A standalone `calendar.html` already has day/week/
month views + worker + market filters, but it's a separate page and has no
status filter. This brings that capability into the admin console as a
"Schedule" tab and adds the status filters. It also becomes the single home
for filed jobs, so the separately-built "Filed jobs" tab is NOT shown as
its own tab (its code/logic is reused by the Schedule's status filters).

## Goals

- A **Schedule** tab in `admin.html` (alongside Open jobs, Payments,
  Workers, Revisions).
- **Day / Week / Month** views with prev/next/today navigation.
- Filter by **worker** (incl. unassigned) and **location/market**.
- **Status filters** (multi-select), narrowing to:
  - **Unassigned** — no worker yet.
  - **Open / upcoming** — assigned, not yet filed.
  - **Filed — all good** — filed, fully paid, no fix request, nothing
    owed, no unreviewed on-site change.
  - **Filed — needs attention** — filed AND (fix_request set OR money still
    owed OR an unreviewed revision exists).
- Click a job → open its details (reuse existing dashboard booking link or
  a drawer).

## Non-goals

- A separate visible "Filed jobs" tab (replaced by Schedule status filters).
- Editing jobs from the calendar (click-through to existing detail/edit).
- Keeping `calendar.html` as the primary entry (may stay as backup, not
  linked from admin).

## Anti-goals

- Slowing the admin console's existing tabs or changing their behavior.
- A calendar that silently drops filed jobs (it must show them, filterable).

## Approaches considered

1. **Port calendar logic into admin.html as a new tab (chosen).** Reuse the
   proven day/week/month rendering from calendar.html, adapt it to admin's
   data (`openJobs` + a filed-jobs load) and styles, add status chips. One
   page, consistent with the rest of the console.
2. **Embed calendar.html in an iframe.** Rejected — clumsy, two auth
   contexts, hard to share the worker/market/status state.
3. **Keep calendar.html separate, just link to it + add status filter
   there.** Rejected — Noam explicitly wants it as a tab inside admin.

## What gets built (in admin.html)

- New tab button: **Schedule**.
- State: `schedView` (day|week|month), `schedCursor` (date), and status
  filter set (reuse `wf` for worker lens, `fMarket`-style for location).
- Data: the Schedule needs ALL jobs (open + filed) in the visible range.
  Reuse `openJobs` (already loaded) + `filedJobs` (already loaded, all
  filed, newest 500). Merge for display; filter by the visible period.
- Render day/week/month grids (ported + restyled from calendar.html).
- Status chips (multi-select): Unassigned / Open-upcoming / Filed-all-good
  / Filed-needs-attention. "Needs attention" reuses: `fix_request` set, or
  `owedOf(j)>0`, or an unreviewed `job_revisions` row for that booking.
- Clicking a job opens `dashboard.html#booking=<id>` — the full job page,
  where assigning/editing already lives. (Decided with Noam.)

## Status-filter logic (precise)

For a job j:
- `unassigned`  = !j.assigned_worker_id && !j.filed_at
- `open`        = j.assigned_worker_id && !j.filed_at
- `filed_good`  = j.filed_at && owedOf(j)<=0 && !j.fix_request && no
                  unreviewed revision for j.id
- `filed_attn`  = j.filed_at && (j.fix_request || owedOf(j)>0 || has
                  unreviewed revision for j.id)

## Left to the builder

- Exact grid styling to match admin's look (port from calendar.html, adapt
  colors to admin's CSS variables).
- Whether month cells show counts vs. job chips when crowded.
- (Job detail = dashboard link, decided above.)
