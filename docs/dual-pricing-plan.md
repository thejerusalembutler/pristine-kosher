# Dual-pricing plan (off-season flat vs. Pesach per-item)

**Status:** Draft for Noam's approval. No code written yet.

## What you asked for

The booking page (`index-onepage.html`) should charge two different ways depending on **when** the customer wants their kashering done:

- **Pesach season (March 1 – April 30):** the current per-item pricing — exactly as it works today (Orlando / Israel / None-of-these price tables, plus add-ons, sinks, island).
- **Off-season (May 1 through end of February):** one flat fee by kitchen size, the same for every location, with **no add-ons**:
  - Small — **$275**
  - Standard — **$300**
  - Large — **$350**

The kashering **date drives which pricing shows**, and the date question moves to the **front** of the flow. Price is locked by the *kashering date the customer picks*, not by today's date (so someone booking in February for an April job gets Pesach pricing).

The customer requests a **day only** — not a time. The office reaches back out to confirm the actual time once a worker's availability is checked. The $100 deposit is still charged upfront when they submit the request.

## Goals

- Customer sees the right pricing automatically based on the day they pick.
- Off-season is dead simple: size → flat price → done.
- Pesach keeps everything we already built.
- Office keeps control of the final time.

## Non-goals (not doing)

- No change to the Operations/admin side's math beyond making sure a flat-priced job shows its total correctly.
- No AI/automatic scheduling of the time — office confirms manually, same as now.
- Not touching Workiz sync, Stripe deposit amount, or the worker app.

## How the flow changes

**New step order:**

1. **Preferred day** (moved to first) — this sets `state.date`, which decides the pricing mode for the rest of the flow.
2. **Location** (Orlando / Israel / None) — *shown only in Pesach mode.* In off-season it's skipped, since flat pricing is the same everywhere.
3. **Your kitchen** — in Pesach mode, the full current block (base, size, sinks, island, add-ons). In off-season mode, **only** the three size buttons (Small/Standard/Large) with the flat price on each; no sinks, no island, no add-ons.
4. **Your details** (contact) — unchanged.
5. **Review & book** — unchanged, just reads whichever pricing is active.
6. **Confirm with card** — unchanged ($100 deposit).

**Removed:** the "How firm is your time?" step and the "Pick a time" step (the whole time-slot engine on the customer side). Replaced by a short note on the day step: *"Pick the day you'd like — a team member will reach out to confirm the exact time."*

> Note (my call): the time-slot engine code (recommended times, Pesach cutoffs) will just stop being reached, not be deleted, in case you ever want it back. I'll leave it in the file, unused.

## How "which season" is decided

A small function `isPesachDate(dateStr)`:
- Reads the month of the picked kashering date.
- Returns **true** if the month is March or April (March 1 – April 30) → per-item pricing.
- Otherwise **false** (including all of May) → flat pricing.

If no date is picked yet, default to flat (off-season) so the page always shows *something* sensible; it switches the moment they pick a Pesach-season day.

## Pricing data

Add one flat table:

```
const FLAT_PRICE = { small:275, standard:300, large:350 };  // off-season, all locations
```

The existing `countersPrice()`, `total()`, and `lineItems()` get a branch: **if the date is off-season, use FLAT_PRICE by size and ignore add-ons/sinks/island.** Pesach keeps today's logic untouched.

Size naming: today the code uses `small/medium/large` internally (and already maps `medium`→`standard` when saving). Off-season I'll show the three buttons labeled **Small / Standard / Large** and map Standard to the existing `medium` key so nothing downstream breaks.

## What the office sees

The saved booking record already carries `service_date`, `size`, `market`, and an `estimate`. With flat pricing, `estimate` will be the flat number and there will be no add-ons — the Operations console reads these fields as-is, so no admin change is needed. (I'll double-check the admin total math handles a job with no add-ons, which it already should.)

## What's left to me (builder's calls)

- Exact wording on the day step's "we'll confirm the time" note.
- Keeping the dead time-slot code in place vs. removing it (I propose keeping it).
- Making sure the progress bar / step labels in the left rail update cleanly when a step is skipped.

## Season boundary (confirmed)

Pesach pricing runs **March 1 through April 30**. **May 1 onward is off-season (flat) pricing.** Whole-month rule, no exact Pesach-date calculation.
