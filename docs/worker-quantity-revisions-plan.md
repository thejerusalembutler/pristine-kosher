# Stage 2: workers change item quantities on-site

**Status:** Draft for Noam's approval. No code written yet.

## What you asked for

"Workers can change everything." On the worker filing screen, when a worker is
at the job, they should be able to **change the quantity** of any item (not just
mark a whole line done/not-done), and have the customer's bill and the records
follow. Example: the booking has 2 small islands, but there's really only 1 —
the worker sets it to 1 and the amount owed drops by $30. Same for 3 ovens → 2,
2 stovetops → 1, etc.

## Goals

- Worker can raise or lower the count of any booked item on-site.
- The customer's amount owed updates correctly, and Workiz stays in step.
- A note is still required (same as today's revisions), so there's an audit trail.
- Don't destabilize the existing remove / add / reprice flow or worker pay.

## Non-goals

- No change to worker PAY (it's hours-based — kitchen+drive minutes × rate — and
  independent of the item list; confirmed in Stage 1).
- Not rebuilding the revision data model. We reuse it (see below).

## Key design decision: quantity change = a "reprice"

The revision system already has three kinds — `removed`, `added`, `repriced` —
each with a `price_effect` that rolls into `bookings.adjustment`. The customer's
total is `estimate + adjustment`, and Workiz line items are kept in step.

**A quantity change is just a reprice of that item's line.** If 2 small islands
($60) become 1 ($30), that's a `repriced` revision with the new line total $30
(effect −$30). We already have `lineTotalFor(key, unitPrice, qty)` from Stage 1
to compute the right line total for any quantity (including the stovetop tier).

So: **no new revision kind, no new DB column, no change to billing/adjustment/Workiz
plumbing.** The work is making the worker's item list quantity-aware and giving it
a count control.

## What actually changes

1. **Worker item list is quantity-aware** (`worker.html` `jobItems`/display).
   Today each item shows once at its single-unit price. Change it to show the
   **booked quantity and the line total** as the baseline — e.g. "Island (small)
   ×2 — $60", "Stovetop ×2 — $75". Quantity comes from `island_count` (islands)
   and the repeat-count in `addons` (add-ons), via the same logic as Stage 1.

2. **A quantity control on each row.** Alongside "Didn't do this" / "Edit price",
   add a small count stepper (or 0–N buttons). Changing it sends a `repriced`
   revision whose `charged_price` = `lineTotalFor(key, unitPrice, newQty)`.
   - Setting a count to **0** is the existing "removed" (reuse that path).
   - The note requirement stays (prompt the worker for a reason).

3. **Show the applied quantity after revision.** Once revised, the row shows the
   new count + price + the note, like repriced items do today.

4. **Server (`job-revise`)** already accepts `repriced` with a `charged_price` and
   computes the effect against the current line price. The only tweak: the
   "current" price it compares against must be the **line total for the booked
   quantity**, not the single-unit price. So `_shared/revisions.ts` `currentItems`
   should carry the quantity + line total for each item (it already receives
   `island_count`/`addons`; it just needs to use the Stage-1 `itemsForBooking`
   quantity/lineTotal it now returns). This keeps server and worker math identical.

5. **Workiz sync.** `job-revise` already reprices the matching Workiz line. With
   quantity-aware line totals, repricing the line to the new total keeps Workiz's
   amount due correct. (We keep one Workiz line per item type, repriced — simplest
   and already how reprice works.)

## Files touched

- `supabase/functions/_shared/revisions.ts` — `currentItems` carries quantity +
  line total per item (uses Stage-1 `itemsForBooking`).
- `supabase/functions/job-revise/index.ts` — compare/reprice against the line
  total (small change; the kinds stay the same). Validate a new optional `quantity`
  if we pass it, OR keep passing `charged_price` computed on the worker side.
- `worker.html` — quantity-aware `jobItems` + a count control per row; send the
  reprice with the new line total; show the revised quantity.
- (No DB migration; no new columns.)

## Decisions (Dec 13, 2026)

- **Count control:** a quantity **dropdown** on each item row on the worker filing
  screen (matches the booking page).
- **Direction:** workers can go **up or down** ("workers can change everything").
- **Extra price:** added units use the **standard per-unit price** (e.g. +$30 per
  extra small island, +$25 per extra stovetop via the stovetop tier). A note is
  still required for any change.
- Quantity change is implemented as a **reprice** of the item's line to the new
  line total (`lineTotalFor`), reusing the existing revision machinery — no new
  revision kind, no new DB column.

## Open questions (resolved above)

1. **Where the worker sets the count:** a +/− stepper on the row, or a row of
   0/1/2/3 buttons like the booking page? (I lean toward buttons, to match the
   booking page and avoid typos. Max follows what the item allows — islands/add-ons
   0–3 today.)

2. **Can a worker go ABOVE the booked quantity on-site?** e.g. booking says 1
   island but there are 2 — can the worker bump it to 2 (customer owes more)?
   - Yes: fully "change everything," worker can increase too.
   - No: workers can only reduce or remove on-site; increases go through the office.

3. **Price when increasing:** if a worker raises a quantity, use the standard
   per-unit price (e.g. +$30 for another small island, +$25 for another stovetop)?
   I'll assume standard pricing unless you want them to be able to set a custom
   price for the extra.
