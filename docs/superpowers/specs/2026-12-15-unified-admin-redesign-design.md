# Unified Admin Redesign — Design

**Date:** 2026-12-15
**Status:** Awaiting approval (no building until Noam approves)

## Intent & the why

Noam runs Pristine Kosher from a set of admin pages that grew feature-by-feature.
Today the work is split mainly across two pages — `admin.html` ("Operations")
and `dashboard.html` ("Overview") — plus calendar/route/map/inbox. The same
things live in two places (jobs, workers), so doing one task means bouncing
between pages. Noam's words: "the whole admin panel has no flow and is a general
mess," and the biggest single pain is **bouncing between pages**.

**Goal:** one admin home that opens on today's work and holds everything, where
any job or any worker can be opened and edited in place — no page-bouncing.

## Goals

- **One page.** `admin.html` becomes the single admin home. No bouncing to
  `dashboard.html` to finish a task.
- **Opens on "Today."** Start-of-day view = today's schedule + a short "needs
  your attention" list.
- **Always-visible "+ Create booking" button.**
- **Edit any job in place.** Open a job → change assigned worker, date & time,
  items & price/discount, customer info & address — all in a drawer, on the same
  page.
- **Edit any worker in place.** Open a worker → change their markets/areas, see
  login status, resend their login invite.
- **Modern refresh** of the existing brand (teal/black), cleaner hierarchy and
  cards — not a brand change.
- **Safe rollout.** Build as a separate preview page first; the live admin keeps
  working untouched until Noam approves the swap.

## Non-goals

- Not changing the **worker** page (`worker.html`) — different audience.
- Not rebuilding Calendar/Routes/Map/Inbox/Email — they stay as their own pages,
  reachable from the new admin's nav. (Noam uses Calendar; it stays linked.)
- Not changing pricing logic, Workiz sync, Stripe, or the database schema.
- Not a visual rebrand — same colors and identity, just cleaner.

## Anti-goals (failure even if it technically works)

- If Noam still has to leave the page to finish an everyday task (assign a
  worker, take a payment, fix an address), the redesign failed.
- If a feature that exists today silently disappears, that's a failure.
- If the live admin breaks while the redesign is in progress, that's a failure —
  hence the preview-first approach.

## Constraints

- Static HTML + Supabase (REST + edge functions). No build step, no framework.
- Staff-only; the server already enforces staff vs worker via RLS + `authStaff`.
- Must reuse existing, working logic wherever it exists (assign worker,
  discounts, payments, phone booking, import, login status) rather than
  reinventing it.
- House rules: small, simple, working; explain in plain English; nothing
  committed/pushed without Noam's OK.

## Approaches considered

1. **Rebuild admin.html from scratch as a single-page app.**
   Cleanest end state, but highest risk and most work; throws away working code
   (assign, discounts, payments, phone booking) that already behaves correctly.
   Rejected — too risky for a solo operator who relies on the live tool daily.

2. **Consolidate into one page by reusing existing pieces, built as a preview.**
   Keep `admin.html`'s lists + phone booking, pull in dashboard's booking drawer
   (assign/discount/payment) and the new Workers & logins roster, add the few
   missing edit fields (date/time, items, address on an existing job), wrap it in
   a cleaner "Today"-first layout. Build it as `admin2.html` so nothing live
   breaks; swap `admin.html` to it when approved.
   **Chosen** — lowest risk, reuses proven logic, and directly fixes the "two
   pages" root cause.

3. **Incremental in place.** Just add a "Today" home + Create-booking button to
   the current admin and stop the worst bouncing, improving over time.
   Rejected by Noam (chose preview-first), and it leaves the two-page split in
   place longest.

**Decision:** Approach 2 — consolidate + reuse, as a preview page.

## The how (what gets decided here)

### Page structure — one page, tabbed

```
┌──────────────────────────────────────────────────────────┐
│  PRISTINE KOSHER · Admin                 [ + Create booking ]│  ← sticky header
│  [ Today ] [ Jobs ] [ Payments ] [ Customers ] [ Workers ]  │  ← section tabs
│  (links out: Calendar)                                      │
├──────────────────────────────────────────────────────────┤
│  <active section renders here>                             │
└──────────────────────────────────────────────────────────┘
```

- **Today** (default): today's schedule (jobs + assigned worker) and a "Needs
  your attention" panel: **New bookings · Worker applications · Revisions to
  review**. Each item is clickable → opens the relevant drawer.
- **Jobs:** all open jobs (consolidates admin's lists). Each row clickable →
  job drawer (edit in place).
- **Payments:** payments to collect (existing `renderCollect`).
- **Customers:** directory + phone booking + "Import from Workiz" (existing).
- **Workers:** roster + login status + applications + totals, each worker
  clickable → worker drawer (edit markets, see/resend login).
- **Create booking** button (sticky, always visible) → the phone-booking screen.

### The Job drawer (edit in place) — the core of "flow"

Opening any job slides in a drawer with everything editable, no navigation:

- **Assigned worker** — dropdown/picker; reuses `assignWorker`/`unassign`
  (already live on dashboard). This is Noam's "open job and switch which worker."
- **Date & time** — edit `service_date` + `time_slot` (NEW edit UI; PATCH
  bookings).
- **Items & price** — base/size/sinks/island/add-ons with live total, plus the
  `$ off` discount (reuses phone-booking item UI + existing discount fields).
  (NEW: wire the item editor onto an existing booking, not just new ones.)
- **Customer info & address** — name, phone, email, address (NEW edit UI; PATCH
  bookings).
- **Money** — deposit/paid/owed summary; record offline payment; charge balance
  (reuses existing `recordOffline`, `chargeBalance`).
- Delete job (existing `delete-job`).

Every change PATCHes the `bookings` row through the existing staff-auth path and
re-renders the drawer. Where an edit already mirrors to Workiz (discount), keep
that; for date/time/items/address edits on an existing job, mirror to Workiz via
the existing `workiz-push-job` where appropriate (confirm during planning).

### The Worker drawer (edit in place)

- **Markets / areas served** — add/remove via `worker_markets` (existing table).
- **Login status** — from `worker-login-status` (already built): active / invited
  / none, with last sign-in.
- **Resend login invite** — re-trigger `create-worker-login` (already exists).
- Contact & rates shown; editing those is a later addition (Noam prioritized
  markets).

### Look & feel

Modern refresh of the current brand: same teal (`#20A59F`) / black identity,
more whitespace, clearer card hierarchy, a sticky header with the Create-booking
button, consistent drawer pattern for jobs and workers. Same CSS variables as
today so it stays recognizably Pristine Kosher.

### Rollout (safe)

1. Build everything in **`admin2.html`** (new file). Live `admin.html` untouched.
2. Noam tries `admin2.html`, gives feedback, we iterate.
3. When approved, swap: `admin.html` becomes the new page (and old links keep
   working). Keep a backup of the old admin.

## What's left to the builder

- Exact drawer markup/CSS and tab wiring (follow existing patterns).
- Whether each job-field edit (date/time/items/address) should mirror to Workiz,
  and how — decide per field during planning, reusing existing push functions.
- Precise consolidation of which existing render functions move as-is vs. get
  lightly adapted.
- Keyboard/scroll/focus details of the drawer.

## Reuse map (existing, proven code to build on)

- Job lists, phone booking, import, payments-to-collect, schedule → `admin.html`
- Booking drawer: assign worker, discounts, record/charge payments →
  `dashboard.html` (`assignWorker`, `unassign`, `applyDiscount`, `recordOffline`,
  `chargeBalance`)
- Worker login roster → `worker-login-status` function + dashboard roster
- Delete job → `delete-job`; deposit link + email → `stripe-pay` + `send-email`

## Open decisions for Noam (in playback, not here)

None blocking — Noam has chosen one page, Today-first, preview-first, modern
refresh, edit jobs fully, edit worker markets. Remaining choices are builder-level.
