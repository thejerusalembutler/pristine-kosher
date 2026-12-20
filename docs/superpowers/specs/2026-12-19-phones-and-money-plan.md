# Plan — Call-answerer, admin phone control, money dashboard

Three features. All build on data/tables that already exist. Written for Noam
to glance at before I build. Admin = `info@pristinekosher.com`.

---

## Feature 1 — "Who answered" in the call log

**Goal:** When an inbound call is answered, the call log shows which staff
member picked up (by name). Outbound calls show who placed them.

**What exists:** `calls` table has `staff_email`. Inbound rings everyone at
once but records no answerer. `staff_phones` links each person's cell.

**Changes:**
- `calls`: add `answered_by_email` + `answered_by_name` (and reuse for outbound).
- `voice-inbound`: give each ring leg an "answered" callback URL carrying that
  staff member's id, so Twilio tells us which leg won.
- New tiny webhook `voice-answered` (signature-checked, fail-closed like the
  others): on answer, look up the staff member's name and write it to the call row.
- `voice-click2call` (outbound): record the staff member who placed the call.
- admin.html Calls tab: show "Answered by <Name>" / "Placed by <Name>".

**How you'll see it:** Answer a test call on one staff account's cell → the
call log row shows that person's name.

---

## Feature 2 — Admin master control over all staff phones

**Goal:** Admin (`info@pristinekosher.com`) can turn ANY staff member's phone
on/off from the dashboard. Everyone else still controls only their own.

**What exists:** `staff_phones` (cell + ring_on per person). RLS currently lets
each person edit only their OWN row. No admin tier exists in the app yet.

**Changes:**
- Add an admin concept: a small `is_admin` boolean on `staff_phones`
  (seeded true for info@pristinekosher.com), plus a SQL helper `is_admin()`.
- RLS: admins may UPDATE any row's `ring_on` (and `is_admin`); everyone else
  only their own row (unchanged for non-admins).
- admin.html Calls tab: if you're an admin, show a **roster panel** — every
  staff member with their phone + an on/off toggle — plus **All on / All off**
  buttons. Non-admins see only their own control (today's UI).

**How you'll see it:** Signed in as info@pristinekosher.com, open Calls → see
every staff member with a switch; flip one → their phone stops/starts ringing
on the next call.

---

## Feature 3 — Money dashboard (revenue in + what each worker is owed)

**Goal:** One place to see money coming in and how much each worker is owed.

**What exists:** `bookings.pay_total` / `pay_kitchen` / `pay_drive` /
`cash_collected` / `paid_in_full` per job; `payments_log` (payments received);
Stripe fields. So the numbers are already captured — this is a *reporting*
view, not new money plumbing.

**Changes (reporting only — does NOT move or charge money):**
- admin.html: a **Money** panel (likely its own tab) with:
  - **Money coming in:** total received (from payments_log) over a date range
    (this week / this month / all time), with a simple count of payments.
  - **Owed to each worker:** per worker, sum of `pay_total` for their completed
    jobs, minus what's already been paid to them → a balance. A list, one row
    per worker, sortable by amount owed.
  - A clear "as of today" note; figures are read-only.
- No new edge function needed if staff RLS already allows reading bookings +
  payments_log (it does). If a cross-worker total needs the service role, add
  one small read-only function.

**DECIDED:** The schema has NO record of paying workers. So "owed to each
worker" = **total earned on their completed jobs** (payroll liability). No
"already paid" subtraction yet. Marking workers paid is a future follow-up
(would need a payouts table + UI).

---

## Feature 4 — Installable home-screen apps (PWA)

**Goal:** admin.html and worker.html feel like apps — home-screen icon,
full-screen (no browser bars) — via "Add to Home Screen." No app store, no
fees, no separate codebase.

**Changes:** a `manifest.webmanifest` (name, icon, colors, display:standalone)
linked from both pages; a minimal service worker so the install prompt is
offered and the shell loads fast. Uses the existing PK logo for the icon.

**How you'll see it:** open admin.html/worker.html on a phone → browser offers
"Add to Home Screen" → it opens like an app with the PK icon.

---

## Feature 5 — Call + Message buttons on every customer and worker

**Goal:** On each customer row and each worker row (in admin), a **📞 Call** and
a **💬 Message** button. Press Call → your cell rings, then connects to them,
showing the Pristine number. Press Message → opens the texting panel to them.

**What exists:** `voice-click2call` (ring-my-cell-first outbound) and the
Message Center / `send-sms` already do exactly this — this is UI wiring, not new
backend.

**Changes:** add the two buttons wherever customers/workers are listed
(customers.html / workers.html / admin.html as applicable); Call posts the
person's number to `voice-click2call`, Message opens the conversation view for
that number. Skip the buttons when a person has no phone on file.

**How you'll see it:** open a customer or worker → tap 📞 → your phone rings,
then them. Tap 💬 → text them.

---

## Order I'll build

1. Feature 2 (admin phone control) — DB applied; UI next.
2. Feature 5 (call/message buttons) — reuses existing backends, high everyday value.
3. Feature 1 (who answered) — builds on the same table/voice functions.
4. Feature 4 (PWA) — small, independent.
5. Feature 3 (money dashboard, total-earned) — biggest; reporting only.

Each ships as its own PR you merge. Nothing charges or moves real money.
