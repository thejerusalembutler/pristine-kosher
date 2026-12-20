# Jobs Forever + Create Job From Customer — short design

**Date:** 2026-12-20
**For:** Pristine Kosher admin (admin.html + Supabase)

## Intent / why
Noam wants every customer to permanently keep their full job history, and to be
able to create a new job directly from a customer's page — with that job staying
linked to the customer forever, so it shows in their history. Today the customer
page shows only *imported Workiz* orders (`customer_orders`); new bookings made in
Pristine's own system are not linked back to the customer, so they never appear
under that customer.

## Goals
- A **"+ New job"** button on each customer's expanded page (the orders panel).
- It opens the existing **phone-booking flow, pre-filled** with that customer's
  name/phone/email/address and their `customer_id`.
- Every booking created through the phone-booking flow is **saved with
  `customer_id`** so it links to the customer record.
- The customer page shows **all of that customer's jobs** — both imported Workiz
  orders (`customer_orders`) AND bookings made in Pristine's own system
  (`bookings` where `customer_id` matches) — newest first, de-duplicated.

## Non-goals (for now)
- Merging duplicate customers (still parked).
- Back-filling `customer_id` onto historical bookings beyond what the existing
  payments-log backfill already did (migration 20261215000000 already backfilled).
- Changing the Workiz import.

## Decisions (made with Noam)
- Create-job-from-customer **reuses the existing phone-booking flow** (not a new
  simpler form), pre-filled; deposit step stays as-is.
- Jobs created this way are **always linked** to the customer.

## What already exists (verified)
- `pbBlank()` already carries a `customer_id` field (admin.html ~1108).
- The phone-booking form already pre-fills from a picked customer (sets
  `pb.customer_id`, name, phone, email, address) (~1213).
- `bookings.customer_id uuid references customers(id)` already exists
  (migration 20261215000000), indexed.
- Customer page already loads `customer_orders` for the customer (~1419).

## The gaps to close
1. **`pbSubmit()` does not save `customer_id`** onto the booking record
   (admin.html ~1230). Add `customer_id: pb.customer_id || null` to `rec`.
2. **No "+ New job" button on the customer page.** Add one in the expanded
   orders panel (toggleCustomerOrders, ~1439) that opens the phone-booking flow
   pre-filled from that customer (`pb = {...pbBlank(), customer_id, customer_name,
   phone, email, address}` then `renderPhoneBooking()`).
3. **Customer page shows only imported orders.** Also list the customer's own
   bookings (`bookings?customer_id=eq.<id>`), merged with `customer_orders`,
   newest first. De-dupe (a booking already mirrored into customer_orders via
   workiz_job_id should not show twice).

## How it's built (small, ordered steps)
1. Add `customer_id` to the `rec` in `pbSubmit()`. (One line; immediately starts
   linking all new phone bookings — low risk.)
2. Add `openJobForCustomer(custId)`: builds `pb` from the cached customer and
   opens `renderPhoneBooking()`. Wire a "+ New job" button + dispatcher case.
3. Extend `toggleCustomerOrders()` to also fetch
   `bookings?customer_id=eq.<id>&select=...&order=service_date.desc`, merge with
   `customer_orders`, and render one unified, de-duplicated history list.

## Risks / review focus
- **De-dup:** an imported Workiz order and the same job as a native booking must
  not both appear. Key off what's available (workiz_job_id on both, or
  date+total). If unsure, prefer showing a booking over its imported twin.
- **Pre-fill correctness:** opening from a customer must set `customer_id` so the
  new booking links; verify the booking row comes back with customer_id set.
- **No customer_id (walk-in / old flow):** bookings with null customer_id still
  work everywhere they do today; this only *adds* linking, never requires it.
- **Don't double-submit:** phone-booking already disables its button; keep that.
- **RLS:** staff already read bookings + customer_orders; no new policy needed.

## How Noam sees it working
Open a customer → tap them → see all their jobs (old Workiz + new) in one list →
hit "+ New job" → the booking form opens with their details already filled →
finish booking → the new job now shows under that customer, forever.
