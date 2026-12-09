# Pristine Kosher — What We Built

A complete online system that runs the booking, payment, scheduling, and
customer side of the kashering business — and syncs automatically with Workiz,
which stays our hub for field operations.

Live at: pristine-kosher.vercel.app

---

## The problems we're solving

1. **Phone-tag booking.** Customers had to call to book. Now they book
   themselves online in minutes, 24/7 — or staff book them by phone on the
   same system.
2. **Manual re-typing into Workiz.** Every booking used to be re-entered by
   hand. Now a booking automatically creates the matching Workiz job.
3. **Payments scattered everywhere.** We now collect a $100 deposit by card at
   booking (Stripe), and record Zelle/cash/check payments — all mirrored onto
   the Workiz job so totals stay accurate.
4. **Pesach-week chaos.** The system enforces our real rules automatically:
   Friday jobs stop before Shabbos, Saturday jobs only start after Shabbos, and
   in the final days before Pesach it blocks same-day online bookings and asks
   people to call.
5. **No command center.** A dashboard now shows every job, customer, and worker
   in one place, with smart route/time suggestions.
6. **Hiring at scale.** A seasonal worker application page collects applicants,
   their availability calendar, and documents for the busy season.
7. **Customer communication.** Automated confirmation emails, a text inbox, and
   bulk email blasts.

---

## What's built

**Customer side**
- Online booking page (price your kitchen, pick a time, pay deposit)
- Marketing landing page
- Seasonal worker job application

**Office / back end**
- Operations dashboard (the command center)
- Phone-booking page for staff
- Calendar, customer search, workforce-by-market, day routes, season map
- Text inbox, email blast

**Worker portal**
- Each worker sees their own jobs and logs hours, driving time, gas, and tolls

**Behind the scenes**
- Supabase database + logins
- Stripe payments
- Google address lookup (captures exact map coordinates)
- Workiz two-way sync (push bookings + payments in; pull job changes back every
  ~10 minutes, and respect any change we make in Workiz)
- AI best-time suggestions and route optimization

---

## Where we're still working

1. **Workiz line items (in progress).** Service details (size, add-ons, island,
   prices) currently land as a text breakdown in the Workiz job *notes*, not as
   proper itemized line items — because Workiz's v1 API can't create line items.
   We've emailed Workiz support to confirm whether their API supports line items
   and on which version; the real fix depends on their answer.
2. **Call & text logs from Workiz** don't yet show in our app — that needs
   Workiz's newer v2 API keys (we have v1). A "later" item.
3. **Warm redesign of the booking page (in progress).** Making it friendlier and
   more on-brand (like pristinekosher.com) — one-page kitchen questions,
   friendly explanations, and "why choose us" trust touches throughout.
