# Notes on Customers & Jobs (+ share with worker) — short design

**Date:** 2026-12-20
**For:** Pristine Kosher admin (admin.html + worker.html + Supabase)

## Intent / why
Noam wants to leave notes on any customer and any job, whenever he wants, as a
running dated log (not a single overwritable box). Some job notes he wants the
assigned worker to see — those should appear in the worker's portal for that job
(no SMS). Today jobs have single-purpose text fields (notes, work_scope,
worker_notes) and customers have no notes at all; nothing is a dated log.

## Goals
- A **running log** of notes, newest-first, on:
  - each **customer** (on the expanded customer panel), and
  - each **job** (in the job-editor drawer).
- Add a note anytime via a small box + "Add note" button. Notes are never
  overwritten; each is stamped with date and who wrote it.
- On a **job** note, a checkbox **"Show this to the assigned worker"**. If ticked,
  the note appears in the worker's portal (worker.html) for that job.
- Office can delete a note it added (mistakes happen).

## Non-goals (for now)
- Texting/SMS the note to the worker (Noam chose portal-only).
- Editing a note after posting (delete + re-add instead — simpler, keeps the log honest).
- Worker *writing* notes back to the office (they already have worker_notes).

## Decisions (made with Noam)
- Running log, not a single box.
- "Send to worker" = **show in worker portal**, not SMS.

## Data model
New table `notes`:
- `id uuid pk default gen_random_uuid()`
- `created_at timestamptz default now()`
- `author_email text` (the staff member who wrote it)
- `body text not null`
- `customer_id uuid references customers(id) on delete cascade` (nullable)
- `booking_id uuid references bookings(id) on delete cascade` (nullable)
- `worker_visible boolean default false`
- index on (customer_id), (booking_id)

RLS:
- staff (not is_worker()): full read/insert/delete.
- workers: **read only**, and only notes where `worker_visible = true` AND the
  note's `booking_id` is a job assigned to them. Policy uses a subquery on
  bookings.assigned_worker_id = (their worker id via auth.uid()).

## Admin UI (admin.html)
- **Customer panel** (toggleCustomerOrders): a "Notes" section — add box +
  log list. Customer notes have no worker-visible option (a customer isn't a job).
- **Job editor** (renderJobDrawer): a "Notes" section — add box + log list +
  a per-note "Show to worker" checkbox at add time; the list marks worker-visible
  notes with a 👷 tag.
- Load notes on demand when the panel/drawer opens (small queries, keyed by id).

## Worker portal (worker.html)
- When a worker opens a job, fetch notes for that booking_id (RLS already limits
  to worker_visible + their jobs) and show them in a clearly-labeled
  "Notes from the office" block near work_scope.

## Edge function?
Not needed. Staff write via REST (staff RLS allows insert/delete). Worker reads
via REST (RLS limits them). No service-role needed because we are not bypassing
RLS — the policies do the gating.

## Risks / review focus
- **RLS correctness is the whole ballgame:** a worker must NOT read a note unless
  worker_visible AND the booking is theirs. The worker-read policy must join to
  bookings and check assigned_worker_id against their worker id (same pattern as
  existing worker job policies — find and mirror it, do not invent).
- **author_email**: capture the signed-in staff email (already available as auth
  context elsewhere, e.g. messages.staff_email). If unavailable, store null, never fail.
- **Deletion**: on_delete cascade means deleting a customer/job cleans its notes.
- **Empty states**: "No notes yet." Don't crash when a customer/job has none.
- **Injection/escape**: note bodies are user text — escape on render (esc()),
  both in admin and worker portal.
- **Don't block**: a failed note save shows an inline error; it never blocks the
  page.

## How Noam sees it working
Open a customer or a job → see a Notes log → type a note → Add. On a job, tick
"show to worker" and the assigned worker sees it in their portal when they open
that job. Old notes stay forever, newest on top.
