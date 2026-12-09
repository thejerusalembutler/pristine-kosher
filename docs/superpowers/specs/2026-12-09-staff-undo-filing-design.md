# Staff Undo Filing — Design (small change)

**Date:** 2026-12-09
**Status:** Awaiting approval

## Intent & why

Today only the worker can un-file a job (worker.html "undo" button →
`job-file` function, which is worker-only and refuses jobs not assigned to
that worker). Noam wants to un-file a job from the admin side too, so he's
not dependent on the worker doing it (e.g. a job filed by mistake).

## Goals

- An **"Undo filing"** button on the job's dashboard page (dashboard.html),
  shown only when the job is filed.
- Clicking it returns the job to **open** (not filed) and clears the locked
  pay, exactly like the worker's undo.
- Staff-only: must be a logged-in staff user (not a worker).

## Both keep undo

The worker's existing "undo" button in the worker app is NOT removed or
changed. This adds a SECOND, independent undo for the admin. After this,
both the admin AND the assigned worker can un-file a job.

## Non-goals

- Changing the worker's own undo flow.
- Re-computing or preserving pay (undo clears it, same as worker undo; a
  re-file recomputes it).
- Workiz changes on undo (the worker undo doesn't touch Workiz either;
  parity is intentional — filing never pushed pay to Workiz).

## Anti-goals

- A worker being able to hit this staff endpoint.
- Undo silently failing and leaving the admin thinking it worked.

## Approach (chosen)

New staff-only edge function `staff-undo-file`:
- Auths the caller as **staff** (authenticated user who is NOT a worker),
  mirroring the admin page's `is_worker()` gate but server-side.
- Takes `booking_id`, verifies the job exists and is filed, then clears:
  `filed_at, completed, completed_at, pay_kitchen, pay_drive, pay_total,
  rate_kitchen_used, rate_drive_used` — identical to the worker undo's
  reset (job-file lines 63-66).
- Returns `{ ok: true }`.

New `authStaff(req)` helper in `_shared/auth.ts`: like `authWorker` but
succeeds when the user is authenticated and has **no** workers row
(i.e. staff), fails for workers and anonymous.

Dashboard button:
- On the filed-job detail view, add "Undo filing" (with a confirm prompt).
- Calls `functions/v1/staff-undo-file` with the staff token.
- On success, reload the job so it shows as open.

## Why not the alternatives

- Reusing `job-file` with a staff branch mixes worker + staff auth in the
  filing path (more risk to the live worker flow). Rejected.
- Direct PATCH from the browser skips server-side auth checks and the
  shared reset logic. Rejected.

## Left to the builder

- Exact button placement/label on dashboard.html's filed-job view.
- Confirm dialog wording.
