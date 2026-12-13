# Multiple islands plan

**Status:** Draft for Noam's approval. No code written yet.

## What you asked for

Let a customer add more than one island on the booking page. Keep the size pick
(None / Small / Large), and when a size is chosen, let them pick a **count (0–3)**.
All islands are the **same size** (the one picked), **full price each**:
Small $30 each, Large $50 each. So 2 small = $60, 3 large = $150.

This must bill correctly end-to-end: the customer's estimate/deposit, the balance
they're later charged, and the Workiz line items all need to reflect the real count.

## The hard part (why this needs a plan)

`state.island` is a **single value** today (`'small'` / `'large'`), and the office,
worker, and Workiz code all read it as one island. Two systems matter for **real money**:

1. **Workiz line items** (what the customer is billed in Workiz). Good news: the code
   already sends a `quantity` field — it's just hard-coded to `1`. Easy to make it the
   real count.
2. **Worker pay / on-site revisions.** This is keyed by a **Map of unique item keys**
   (`island:small` can only appear once), and the whole revision system (tick-done,
   "didn't do this", reprice) is built around one-of-each-key. Forcing quantities
   through that Map would be a large, risky rewrite of code that pays real people.

## The approach (what keeps money correct without rewriting pay)

**`estimate` is the source of truth for what the customer pays.** It already sums the
whole booking. Multiple islands simply make `estimate` larger — the deposit and
balance-charge logic need **no change**.

- **Booking page:** add an `island_count` field (1 when a size is picked, 0 for none).
  Island block gets a 0–3 count after the size pick. Pricing, estimate, and the review
  line item use `island_count`.
- **Workiz:** `itemsForBooking` returns a `quantity` per item; the push passes it through
  (replacing the hard-coded `1`). So Workiz shows "Island (small) ×2" and bills correctly.
- **Worker page:** show the island once with its count in the label (e.g.
  "Island (small) ×2") so the worker knows how many to do. Worker **pay** for islands
  follows `island_count × catalog price`, consistent with the estimate — NOT a second
  entry in the revisions Map. The revision system stays one-row-per-type (unchanged);
  it already treats the island as present/removed, which is fine — on-site they can still
  flag "didn't do this" for the island line as a whole.
- **Admin / dashboard:** show "Island (small) ×2" instead of "small island".

## Pricing rule (confirmed)

Small $30 each, Large $50 each, full price. `islandPrice = count × (size==='large'?50:30)`.

## Fields

- New booking field: **`island_count`** (integer, default 1 when `island` is set, 0 when none).
- `island` keeps its current meaning (the size). Old bookings with an island and no
  count are treated as count = 1 (backward-compatible).

## Files touched

1. `index-onepage.html` — island UI (size + 0–3 count), pricing (`total`, `lineItems`),
   save `island_count`, clear it off-season/sinks-only.
2. `supabase/functions/_shared/catalog.ts` — `itemsForBooking` returns a `quantity`
   (island uses `island_count`, everything else 1); keeps the same keys.
3. `supabase/functions/workiz-push-job/index.ts` — pass item `quantity` through to Workiz
   (replace hard-coded `1`); update the text breakdown to show `×N` and multiply the line.
4. `supabase/functions/stripe-pay/index.ts` — add `island_count` to the ALLOWED fields it
   saves (so the count persists).
5. `admin.html`, `dashboard.html`, `worker.html` — display "Island (size) ×N".

## What stays the same (and why that's safe)

- The deposit ($100) and balance-charge math — driven by `estimate`, which already
  includes the islands.
- The worker-pay revisions Map and the server revisions logic — untouched. Islands remain
  one row there; the count rides on `island_count` for pricing/billing/display.

## What's left to me (builder's calls)

- Exact label wording ("Island (small) ×2" vs "2 × Small island").
- Whether the island count buttons look like the add-on quantity pickers (I'll match them
  for consistency).
- Backward-compat default (island present + no count = 1).

## Staging (decided)

**Stage 1 (THIS build):** multiple islands at booking time. Count 0–3, correct estimate,
deposit, balance, Workiz line items (with real quantity), and display everywhere. Worker
pay reflects the **booked** island count. On-site, the island line is all-or-nothing for
now (like every other item today).

**Stage 2 (NEXT, separate plan):** workers can change the island **count** on-site, with
pay + billing following. Noam's requirement: "workers can change everything" — i.e. on
the worker filing screen they can adjust quantities, not just mark a line done/not-done.
This extends the revision model (`job_revisions`, `_shared/revisions.ts`, worker.html pay
math, Workiz re-push) to carry a quantity per item. Real pay → its own plan + testing.
Likely generalizes to quantities for ALL items (stovetop/oven/etc.), not just islands,
since add-ons now have counts too.
