# Admin Redesign — Design Doc

**Date:** 2026-12-24
**Owner:** Noam (Pristine Kosher)
**Status:** Awaiting approval

## Why

The current admin is confusing: there are two separate admin systems
(`admin.html` tabbed + an old `dashboard.html` with its own satellite pages),
they cross-link into each other, and navigating ping-pongs between them.
The team is used to Workiz. Goal: **one clean admin that feels like Workiz**,
so it's not overwhelming to show staff.

## Goals

- One admin, laid out like Workiz: a **left sidebar** instead of top tabs.
- **Simple job lifecycle: New → Scheduled → Done** (not Workiz's 5 stages).
- Land on what Noam actually uses: **today's schedule + unread messages**,
  side by side — not a vanity-metrics dashboard.
- A persistent **"+" button on every page** to add a job or customer from
  anywhere.
- Reuse the working data/functions already in `admin.html` — this is a
  **layout redesign**, not a rebuild.

## Non-goals

- NOT changing how jobs, payments, Workiz sync, texts, or leads work under
  the hood. Same data, same edge functions.
- NOT building Workiz's revenue/payout/invoice dashboard cards.
- NOT touching the customer-facing site (`index-onepage.html`) or the
  worker page (`worker.html`).

## Anti-goals (would make this a failure)

- Ending up with two admins again, or new orphan pages.
- A redesign that loses any feature the current admin has (Money, Areas,
  Leads, Calls, Referrals, filing/review, etc.). All must still be reachable.

## The design

### 1. Left sidebar (replaces top tabs)

- **Core (top):** Home · Calendar · Jobs · Messages · Customers
- **More (below):** Money · Workers · Leads · Calls · Areas · Referrals ·
  Routes · Email blast
- Badge counts stay (e.g. Jobs 3, Messages 2).

### 2. Home screen (new)

Split view, the first thing seen on login:
- **Today's schedule** — today's jobs (time · name · area), link to full Calendar.
- **Unread messages** — recent unread texts, link to full inbox.
- A thin **Jobs-by-stage** strip: New N · Scheduled N · Done N.

### 3. Jobs view → three stages

- Columns / sections: **🆕 New → 📅 Scheduled → ✅ Done**
- Mapping to existing data (no schema change needed):
  - **New** = a booking with no assigned worker and/or no service_date yet
    (it "came in" but isn't scheduled).
  - **Scheduled** = has a worker + a date, not yet done.
  - **Done** = status done / filed.
- Each job card: #, name, area, date/time, and the one action that moves it
  forward ("Schedule →" on New, "Mark done" on Scheduled).

### 4. Persistent "+" button

- Fixed in a corner on every screen (default top-right; movable later).
- Menu: **+ New job**, **+ New customer**. (New lead can be added later.)
- Reuses the existing create-booking and add-customer flows.

### 5. Cleanup (separate, confirmed before deleting)

Old system + dead drafts to remove once confirmed, so there's ONE admin:
`dashboard.html`, `dashboard-preview.html`, `admin-preview.html`,
`admin2.html`, `worker-preview.html`, `referral-preview.html`,
`customers.html`, `inbox.html`, `map.html`, `new-booking.html`.
Also fix any "keep" page (e.g. `calendar.html`) that links to the old
dashboard so it points back to the new admin.

## Approach / build order

Build on `admin.html` (the real admin), reusing its data loads, render
functions, and edge-function calls. Do it in safe steps, each testable:

1. Add the left-sidebar shell around the existing views (nav moves from top
   tabs to sidebar; everything still renders).
2. Build the Home split (schedule + unread), set it as the default view.
3. Re-lay the Jobs view into New / Scheduled / Done, with the forward action
   on each card.
4. Add the persistent "+" menu (New job / New customer).
5. Fix cross-links (calendar → new admin), then remove old pages (confirmed).

Each step: verify it renders and the underlying actions still work before
moving on. Push after meaningful, working steps.

## Open questions for Noam

- "+" placement: top-right to start — OK to adjust after seeing it live.
- Anything in "More" you'd rather drop or rename.
- Confirm the cleanup delete-list (step 5) before anything is removed.
