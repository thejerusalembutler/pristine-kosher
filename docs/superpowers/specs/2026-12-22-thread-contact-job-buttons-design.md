# Thread "Save contact / New job" buttons — short design

**Date:** 2026-12-22
**Status:** approved (decisions made in conversation)

## Intent / why
From a message thread, staff want to act on the number: if it's already a saved
customer, start a job for them; if it's a new number, save them as a contact without
re-typing the phone or switching tabs. This complements the booking-link button
(self-serve) with the staff-driven paths.

## Goals
- A **smart** button in the thread header:
  - number IS a known customer → **＋ New job** → opens the existing phone-booking form
    prefilled from that customer (via `openJobForCustomer(custId)`).
  - number is NOT known → **＋ Save contact** → opens the existing Add-customer form
    prefilled with the thread's phone and any known name.
- Reuse the existing `openJobForCustomer` and `openAddCustomer` flows; no new backend.

## Non-goals / anti-goals
- Not both buttons at once (chose the smart single button).
- No new table, no change to the booking or customer-save backend.
- Must not silently create a duplicate customer — rely on the existing dup-check in
  `saveNewCustomer` (compares digits against custCache).

## Decisions (made in conversation)
- Smart single button, label depends on whether the thread's number matches a customer.
- Matching uses the inbox's normalized key: `msgDigits(thread) === msgDigits(c.phone)`
  OR `msgDigits(c.phone2)`.

## The how (decided)
- Extend `openAddCustomer(prefill)` to accept an optional `{name, phone}` and set the
  name/phone inputs after the form renders (the form's field helper has no value param,
  so set `.value` post-render). Default no-arg behavior unchanged.
- Add a helper `customerForThread(key)` → the matching custCache row or null (null when
  custCache isn't loaded yet).
- In `renderMessages()` thread header, when a conversation is selected:
  - if `customerForThread(sel.key)` → render `＋ New job` with `data-newjobthread="<custId>"`.
  - else → render `＋ Save contact` with `data-savecontact="<key>"`.
- Wire in `#view` click delegation:
  - `data-newjobthread` → `openJobForCustomer(id)`.
  - `data-savecontact` → `openAddCustomer({phone: sel.phone, name: sel.name})`.
- **custCache lazy-load:** the Messages tab may not have loaded customers. When Messages
  is opened, ensure custCache is loaded (reuse the Customers-tab load) so matching works;
  if it still isn't, the button falls back to **＋ Save contact**, and the existing
  dup-check catches an already-saved number at save time (fail safe, never a silent dup).

## Left to the builder
- Exact button labels/emoji and header placement (alongside the booking + call buttons).
- The smallest reliable way to ensure custCache is loaded for the Messages tab.
