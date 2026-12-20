# Abandoned-Booking Recovery — Design

**Date:** 2026-12-20
**Status:** Approved by owner (Noam)

## Intent and why

Some people fill in their contact details on the booking form (index-onepage.html)
but don't finish paying. Today nothing is saved until payment, so those warm
leads are lost. Capture them so Noam can follow up by phone/text himself.

## Goals

- When a booking-form visitor has entered usable contact info (phone OR email)
  but has NOT completed payment, save a "lead" record to Supabase.
- Surface these leads in the admin so Noam can see them with Call/Text buttons.
- A lead that later becomes a real (paid) booking is marked converted, not left
  as an open lead (no double-counting, no chasing someone who already booked).

## Non-goals / anti-goals

- No automated outreach. Follow-up is Noam/staff calling or texting manually.
  (Owner's explicit choice.) So no new automated SMS/email here.
- Don't save leads with no contact info (can't follow up → useless + noisy).
- Don't expose lead data to the public/anon key (staff-only, like customers).
- Don't change the booking flow's behavior for the customer — capture is
  invisible and must never block or slow their booking.
- Not a CRM. Minimal fields, minimal UI.

## Constraints (from the codebase)

- Booking customers are anonymous (no login). Writes must go through an edge
  function using the service-role key, exactly like `stripe-pay` does — the
  anon/public key cannot write customer data under RLS.
- The form holds everything in a `state` object (name, phone, email, address,
  market, size, date, notes, resort, referral). `buildBookingRecord()` already
  packages it.
- Admin reads staff-only data via RLS `is_worker()`.

## Approach (chosen)

**A — New `booking_leads` table + a `capture-lead` edge function + an admin list.**

1. **DB:** migration adds `booking_leads` (id, created_at, updated_at, name,
   phone, email, address, market, size, requested_date, notes, last_step,
   status default 'open', booking_id nullable). Staff-only RLS (select/update
   for `is_worker()`, no public access). Unique-ish by a client-generated lead
   id so repeated saves from the same session UPDATE one row, not many.

2. **Edge function `capture-lead`:** accepts the lead payload from the anon
   booking page (no JWT required, like stripe-pay), upserts one row keyed on the
   lead id using the service-role key. Ignores calls with no phone AND no email.

3. **Booking page:** generate a per-session lead id once. After the contact step
   is filled (phone or email present), save the lead — debounced, and again on
   page-leave (`visibilitychange`/`pagehide`) as a best-effort. On successful
   paid booking, mark the lead converted (pass its id to the booking, or call
   capture-lead with status 'converted' + booking_id).

4. **Admin:** a small "Leads" view listing open leads newest-first, each row
   showing name/contact/what they wanted/when, with Call and Text buttons that
   reuse the existing click-to-call + messaging. A way to mark a lead
   done/dismissed.

Rejected: client-side-only (localStorage) — Noam couldn't see leads across
devices; the whole point is for him to follow up. Rejected: writing to the
`bookings` table with a 'draft' status — risks polluting real bookings,
revenue, and the money dashboard.

## Added scope (owner, during build)

- **Two lead sources**, shown differently in the tab:
  - `website` — abandoned cart (captured automatically). 🌐
  - `phone` — a secretary saving someone who called but didn't finish or said
    they'd get back to us (added manually via an "+ Add lead" button in admin). 📞
  - Secretaries can write a `follow_up_note` (e.g. "call back Tuesday").
- **Complete-from-lead:** a lead row has a "Complete booking" button that opens
  the EXISTING booking page (index-onepage.html) pre-filled from the lead and
  carrying the lead_id, so the secretary finishes + takes payment the normal,
  proven way. On successful paid booking the lead auto-marks 'converted' and
  drops out of the open list (automatic, no manual move). Reuses the one money
  flow — no duplicate payment code.
  - Implemented via URL params on the booking page (e.g. ?lead=<id>&name=..&
    phone=..&email=..&market=..), which prefill `state` and set state.leadId so
    completion converts the right lead.

## What's left to the builder

- Exact debounce timing and which events trigger a save (favor capturing more,
  since a missed lead is the cost we're avoiding).
- Admin placement (own tab vs a section) — match existing admin patterns.
- Whether to show converted/dismissed leads or only open ones (default: open).

## Review focus

- A lead must never be created without phone or email.
- Capture must never block/break the real booking submission.
- Anon key must not be able to read `booking_leads`.
- A completed booking must flip its lead to converted (no stale open lead).
- Repeated saves in one session update one row, not many.
