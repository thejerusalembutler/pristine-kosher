# Add Customer (office) — short design

**Date:** 2026-12-20
**For:** Pristine Kosher admin (admin.html + Supabase)

## Intent / why
When a customer calls or texts and isn't yet in the system, staff need a way to
save them as a permanent customer — even when there's no job to book. Today the
Customers tab is view/search only; customers are created only by a booking, a
phone-booking, or a Workiz import. This closes that gap.

## Goals
- A "+ Add customer" button on the Customers tab opens a small form.
- Fields: name, primary phone, **second phone (optional)**, email, address (city/state optional).
- Optional "Also add as a lead to follow up" checkbox + note → also creates a lead.
- On save, if a phone (either field) already matches an existing customer, **warn
  and offer to open that customer** instead of creating a duplicate.
- Saved customers appear immediately in the Customers list and are searchable.

## Non-goals (parked for later)
- **Merging** two duplicate customer records into one. (Separate, harder project.)
- Editing a customer's details inline (beyond the existing secondary_email).
- Any Workiz push for a bare contact (no job = nothing to push).

## Decisions (made with Noam)
- Second phone: a new `phone2` column on `customers` (one extra number per person).
- Duplicate handling: warn + open existing (not auto-merge, not silent add).
- Lead tie-in: reuse the existing Leads system (capture-lead function / booking_leads),
  source = 'phone', so it shows in the Leads tab like other phone leads.
- source on the customer row = 'manual' (vs the default 'workiz_import').

## How it's built
1. **Migration** `add customers.phone2 text` (nullable).
2. **UI:** "+ Add customer" button next to "+ New phone booking" on the Customers
   tab. Opens a lightweight form panel (reusing the existing drawer/panel styles).
3. **Duplicate check:** before insert, query
   `customers?or=(phone.eq.X,phone2.eq.X,phone.eq.Y,phone2.eq.Y)`; if any row
   returns, show "This number is already on <name>" with an "Open existing" action
   and an "Add anyway" fallback.
4. **Save customer:** POST to `/rest/v1/customers` (staff RLS already allows insert),
   fields {full_name, phone, phone2, email, address, city, state, source:'manual',
   marketing_ok:false}.
5. **Optional lead:** if checkbox ticked, POST to the existing `capture-lead` function
   with name/phone/note and source 'phone' (or write booking_leads directly, matching
   how renderLeads / openAddPhoneLead already do it).
6. Refresh the customer list cache so the new entry shows without a full reload.

## Risks / review focus
- **Phone normalization:** numbers may be stored with/without formatting; the
  duplicate check must compare on digits only (strip non-digits) or it will miss
  dupes. Match however existing lookups do it (msgDigits / e164 pattern).
- **Second phone in duplicate check:** must check BOTH new numbers against BOTH
  existing columns.
- **Lead creation failure** must not block the customer save (fire-and-forget,
  like saveLead elsewhere).
- Don't create the customer twice if the user double-clicks Save (disable button).

## How Noam sees it working
Customers tab → "+ Add customer" → fill name + number(s) → Save. New customer
appears in the list. If the number's already on file, it says so and offers to
open that person. Tick "also a lead" to have them show in the Leads tab too.
