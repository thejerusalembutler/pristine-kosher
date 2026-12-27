# Worker progress tracker on the dispatch board

**Date:** 2026-12-27
**Status:** Draft for Noam's approval. Nothing gets built until approved.
**Audience:** Noam (business owner, new to coding) — plain English.

## The problem / goal

While a day is running, Noam wants to see, at a glance, **where each worker is up
to**: how many jobs they've finished, which one they're on now, and how many are
left — without calling them.

## What already exists

- Workers use worker.html. When they finish a job they tap **"File this job"**, which
  sets `filed_at` on that booking. So **filed_at set = that job is done.**
- Workers also tap arrival buttons ("On my way", etc.) → `arrival_status`. (Not used
  for this feature per Noam's choice below, but available.)
- The dispatch board (dispatch.html) already groups a day's jobs into worker columns
  with a column header per worker.

## Decisions Noam made

- **Display:** a progress line in each worker's **column header** on the dispatch board,
  e.g. **"3 done · on #4 · 2 to go"**, and a ✓ marker on job cards that are done.
- **"Current" job:** the worker's **earliest unfiled job by time** (no reliance on the
  worker tapping anything).
- **Updates:** the board **auto-refreshes every ~30 seconds** (simple polling) so progress
  updates without reloading.

## How it works (plan)

- The board already loads the day's jobs (`dayJobs`) with each job's worker + time. Add
  `filed_at` to that load so the board knows which jobs are done.
- For each worker column, compute from their assigned jobs:
  - **done** = count of their jobs with `filed_at` set,
  - **current** = their earliest job (by time_slot) WITHOUT `filed_at`,
  - **to go** = their unfiled jobs after the current one.
  - Header line: `✓ {done} done · on {current label} · {toGo} to go` (wording trimmed
    when a worker has no current/none left, e.g. "✓ all done" or "not started").
- Mark done job cards with a ✓ and a subtle done style (distinct from the focus-slider
  fade, which is a separate thing).
- **Auto-refresh:** every ~30s, re-fetch the day's jobs and re-render — but only when the
  board is idle (no drag in progress, no unsaved tentative changes) so it never clobbers
  what Noam is arranging. If there are unsaved changes, skip that refresh tick.

## What Noam will see

- Each worker column header gains a small progress line: **"3 done · on #4 Cohen · 2 to go"**.
- Done job cards show a ✓ and look visibly completed.
- As workers file jobs on their phones, the counts tick up on their own within ~30s.

## Goals / non-goals

- **Goal:** live-enough visibility of each worker's progress through their route.
- **Non-goal:** changing how workers mark jobs done (that flow stays as-is).
- **Non-goal:** map pin coloring (Noam chose the header progress bar, not the map, for now).
- **Anti-goal:** an auto-refresh that overwrites Noam's in-progress arranging. The idle
  guard prevents that.

## Edge cases

- **Worker with no jobs:** no progress line (or "no jobs").
- **All filed:** "✓ all done".
- **None filed:** "not started · {N} to go".
- **Board showing a non-today date:** progress still reflects filed_at (works for any day;
  most useful for today).
- **Unsaved tentative changes:** the 30s refresh is skipped so nothing Noam is dragging
  gets reset.

## Build order

1. Add `filed_at` to the board's job load; compute per-worker done/current/to-go.
2. Render the progress line in each column header + ✓ on done cards.
3. Add the ~30s auto-refresh with the idle/unsaved guard.
4. Test: file a job (or set filed_at on a test job) → board shows it done + counts update.
