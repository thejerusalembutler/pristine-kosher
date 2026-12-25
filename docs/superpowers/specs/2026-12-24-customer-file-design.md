# Customer File + Cleaner Job Flow — Design

**Date:** 2026-12-24
**Owner:** Noam (Pristine Kosher)
**Status:** Approved design — one big build, no stops.

## Intent / Why

Noam wants each customer to have "their own database": click a customer anywhere
and open a full page showing everything about them — every job (what was done,
price, how paid), every payment, every phone call (with recordings), and every
text. Finished jobs should file themselves under the customer rather than pile up
on the Jobs board forever. The Jobs board should stay a short, live action list.

## Goals

- A **full-screen customer page**, opened by clicking a customer's name **anywhere**
  it appears (Customers list, a job card, a call row, a text row).
- The page has a header (name, phones, email, address) + **quick actions**
  (text, call, new job) + **four tabs**: Jobs · Payments · Calls · Texts.
- **Calls** and **Texts** are matched to the customer by phone number (`phone`,
  `phone2`). Calls list shows date / direction / duration; click a call to play
  its recording through the existing authenticated proxy.
- **Job flow:** New → Scheduled → To Review. "Mark done" on a Scheduled card
  means *paid & clean → close it* (one click, files under the customer). A
  finished job only lands in **To Review** automatically when money is still
  owed OR a worker flagged/changed something. The owner never manually pushes a
  job to Review.

## Non-goals

- No editing of calls/texts from the customer page (view + play only; texting
  uses the existing contact buttons).
- No change to how calls/texts are captured (webhooks already write them).
- No new "customer_id" link on calls/messages — we match by phone number.
- Not touching the public booking site.

## Anti-goals (would make this a failure)

- Showing another customer's calls/texts because of a loose phone match →
  matching must be on normalized, exact phone numbers.
- "Mark done" silently losing a job that still owes money (it must land in
  Review, not vanish).
- Breaking the existing expand-in-place box or the Jobs board.

## Approaches considered

1. **Reuse the expand-in-place box, just add tabs inside it.** Rejected: Noam
   explicitly asked for a *full dedicated page* ("their own database"), and the
   box is cramped for four tabs + a call list with players.
2. **Brand-new separate HTML page (customer.html?id=…).** Rejected: it would
   duplicate auth, styles, helpers (contactButtons, playRecording, money
   formatting) that all live in admin.html, and break the single-admin model we
   just consolidated to.
3. **A full-screen "view" inside admin.html, like the other tabs (chosen).**
   A new `tab='customer'` view with a `currentCustomerId`, rendered by
   `renderCustomerPage()`. Reuses every existing helper, auth, and style. Back
   button returns to the Customers list. This is how Home/Jobs/Calls already
   work, so it fits the codebase exactly.

## The how (decided)

### A. Job flow fix (small)
- `jobStage(j)` already returns `new | scheduled | review | filed` with the right
  rules (scheduled = worker+date+time; review = done AND (owed>0 OR unreviewed
  revision); filed = done & clean). **Keep as is.**
- Scheduled card button: **"Mark done"** → a real one-click done/close action
  (new `markJobDone(id)`), NOT opening the drawer. It PATCHes the booking to
  `status='done'`. Then re-render the board: if the job still owes money or is
  flagged it shows in To Review; otherwise it leaves the board (filed view).
  Keep a secondary **"Open"** button for the drawer (details/payment).
- `markJobDone` updates local arrays (`openJobs`/`filedJobs`) and re-renders so
  the move is instant.

### B. Customer page (the big piece)
- New view: `tab='customer'`, `currentCustomerId`, `currentCustomerTab`
  ('jobs'|'payments'|'calls'|'texts', default 'jobs').
- `openCustomer(id)` sets those and calls `goTab('customer')` /`render()`.
- `render()` dispatch gains: `else if(tab==='customer') renderCustomerPage();`
- `renderCustomerPage()`:
  - Loads the customer (from `custCache` if present, else fetch by id).
  - Header: ‹ Back to customers · name · phones · email · address.
  - Quick actions: reuse `contactButtons(phone, name)` (call/text) + "+ New job"
    (reuse `data-newjobcust`).
  - Tab strip: Jobs · Payments · Calls · Texts (each a `data-custtab`).
  - Body renders the active tab:
    - **Jobs** — reuse the merged bookings+customer_orders logic already in
      `toggleCustomerOrders` (extract into `customerJobsHtml(id)` so both the box
      and the page use it).
    - **Payments** — reuse `loadCustomerPayments(id)` into a container.
    - **Calls** — `loadCustomerCalls(id)`: fetch `calls` where `from_number` or
      `to_number` matches the customer's normalized phone(s). Show date,
      direction (in/out), duration, who answered; a "▶ Play recording" button
      for rows with `recording_sid`, using the existing `playRecording(sid)` +
      a `#recPlayer` container on the page.
    - **Texts** — `loadCustomerTexts(id)`: fetch `messages` where `phone` matches
      the customer's normalized phone(s); render as a simple chat transcript
      (in/out bubbles, newest at bottom), reusing message styles if present.
- **Phone matching:** add `phoneDigits(s)` → last 10 digits. Build the customer's
  set of 10-digit numbers from `phone`+`phone2`. For calls/messages, fetch a
  reasonable window and filter client-side on `phoneDigits(row) ∈ set`. (REST
  `or=` with normalized numbers is brittle because stored formats vary; the
  tables are small — 14 calls, 55 messages today — so client filter is safe and
  correct. If volume grows we revisit.)

### C. Clickable names everywhere
- A shared helper `custLink(id, text)` → a span/button with `data-opencust="id"`.
- Wire a document-level handler: `data-opencust` → `openCustomer(id)`.
- Apply on: Customers list rows (replace the current expand toggle's primary
  click with open-page; keep a small ▸ affordance OR just open the page — see
  Review Focus), job cards (customer name), call rows, text rows — where a
  `customer_id` is known. For calls/texts without a customer_id, match by phone
  to find the customer; if none, the name is plain text (no link).

## What's left to the builder

- Exact styling of the tab strip and call/text rows (match existing admin look:
  `.panel`, `.pill`, `.muted`, teal accents).
- Whether the Customers-list row opens the page on click and drops the old
  inline expand box, or keeps both. **Decision: open the full page on click and
  retire the inline expand box** — one place for a customer's file, less
  confusion. The ▸ arrow/hint we added is removed with it.
- Where "+ New job" lands (reuse existing `data-newjobcust` behavior).

## Review Focus (inputs the tests won't all cover)

- **Customer with no phone** → Calls/Texts tabs must show "No calls/texts on
  file," never everyone's.
- **Two customers sharing a phone** (rare) → both would show the same
  calls/texts; acceptable, but the page must not crash on it.
- **A call/text whose number matches no customer** → name stays plain text, no
  broken link.
- **Recording missing** (`recording_sid` null, 1 of 14 today) → show "—" / no
  play button, not a broken player.
- **"Mark done" on a job that still owes money** → must land in To Review, not
  disappear.
