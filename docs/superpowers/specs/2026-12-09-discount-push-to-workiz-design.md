# Design: Push back-end discounts to Workiz

**Date:** 2026-12-09
**Author:** Noam + Claude

## Intent / Why
Today, a discount applied in the back end (Bookings dashboard) lowers the
total *in the app only* — Workiz still shows the full price, so the two
systems disagree on what the customer owes. Noam wants the app to be the
single source of truth for discounts: applying a discount in the dashboard
should reduce the Workiz job total by the same amount, so balances match.

(A discount made *in Workiz* will still NOT flow back to the app — that
direction is out of scope. The rule is: apply discounts in the app.)

## Goals
- Applying a discount in the dashboard pushes a matching **negative line
  item** ("Discount") to the Workiz job, lowering its total by the same
  dollar amount.
- Percent discounts are converted to the equivalent dollar amount at push
  time (Workiz line items are dollar amounts).
- **Editing/removing** a discount replaces the pushed line (never stacks):
  Workiz always reflects the app's current discount. Setting discount to 0
  removes the line.
- If the job is **not yet in Workiz**, the discount is applied when the job
  is first pushed (via workiz-push-job), automatically.

## Non-goals / Anti-goals
- Workiz → app discount sync (explicitly not done).
- Automatic refunds (stay manual, as today).
- Touching how the app computes/stores discounts (unchanged).

## Constraints
- Workiz v2 only. Use the existing `_shared/workiz.ts` helpers:
  `getJob`, `addLineItem`, `removeLineItem`, `setLineItemPrice`.
- Must be idempotent: re-applying the same discount must not create a
  second line (match by a fixed discount line name).
- Never fail the user's action because Workiz is unreachable: the app
  discount still saves; the Workiz push is best-effort and logged.

## Approach (chosen)
Extend the existing `workiz-push-payment` function's `discount` branch
(currently a no-op) to actually sync a discount line, reusing the shared
helpers.

**Discount line identity:** a fixed name, e.g. `"Discount (Pristine app)"`,
so the function can always find the line it previously added.

**On apply/edit discount (dashboard already calls
`mirrorPaymentToWorkiz(id,'discount',val,type)`):**
1. Load booking; if no `workiz_job_id` → return `{ok:true, deferred:true}`
   (push-job will handle it later). 
2. Compute the dollar discount:
   - `amount` type → `val`
   - `percent` type → `round(currentWorkizTotal * val/100)` using the
     job's pre-discount item total from `getJob()`.
3. `getJob()` → find an existing line whose name === the discount line name.
4. Reconcile:
   - discount dollars === 0 → if an existing line, `removeLineItem()`; done.
   - existing line, different price → `setLineItemPrice()` to the new
     negative value (or remove+add if PUT can't set negative).
   - no existing line → `addLineItem(jobId, DISCOUNT_ITEM_ID,
     DISCOUNT_NAME, -dollars)`.
5. Return what happened (added/updated/removed/none).

**On job creation (`workiz-push-job`, after items are added):**
- If the booking has a discount (`discount_value > 0`), call the same
  discount-sync logic once, so a job created later still carries the
  discount.

**Idempotency:** keyed by the discount line name on the Workiz job itself
(not the payment log — a discount is not a payment). Re-running reconciles
to the same single line.

## Open question for build
- Workiz `itemId` for a free-form negative "Discount" line: push-job adds
  items with a real `itemId`. If Workiz requires a catalog itemId even for
  a discount line, we either (a) create/choose a "Discount" catalog item
  once and store its id as a function env/const, or (b) confirm the API
  accepts a line with name+price and no catalog itemId. Build step 1 is to
  verify this against the live API with a test job before wiring the UI.

## What the user sees
- Dashboard: unchanged UI — enter discount, click Apply (already there).
- Workiz: the job now shows a "Discount (Pristine app)" line with a
  negative amount; the job total/amountDue drops to match the app.
- Change the discount → the Workiz line updates. Remove it → the line
  disappears.
