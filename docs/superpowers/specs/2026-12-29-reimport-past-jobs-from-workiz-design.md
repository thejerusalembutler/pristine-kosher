# Re-import Last Year's Jobs from Workiz (items + discount + contacts) — Design

**Date:** 2026-12-29
**Requested by:** Noam. Goal in his words: last year's customers' details on the
site, connected to the old customer, with the amount they paid, so he can see
what discount he gave them.

## Intent / why

The current `past_jobs` table (1,626 rows, Mar–Apr 2026) has only: client NAME,
area, date, tech, and a lump-sum `total`. It has NO line items, NO contact info,
and NO discount. So today the site cannot show what a past customer got or what
discount they received.

Workiz (the source) DOES have all of it. A read-only probe of the live Workiz v2
API confirmed each job returns:
- `lineItems[]` — real items (e.g. "Complete Standard Kitchen", price, quantity)
- `subTotal`, `discountAmount`, `totalPrice`, `amountDue` — **the exact discount
  is a stored field**, not an estimate
- `clientInfo` — firstName/lastName + contact fields (phone/email)
- `serialId` — the job number, matching our `past_jobs.job_number`
- `id` (JOB-xxxx) — the stable Workiz id

So the real goal (discount) has an EXACT answer: `discountAmount` per job. No
standard-rate estimation needed.

## Goals

- Pull last year's jobs (Pesach 2026 season, roughly serialId 3500–5250 /
  Mar–Apr 2026) from Workiz WITH line items, money breakdown, and contact info.
- Store, per past job: items, subTotal, discountAmount, totalPrice, phone, email.
- Match each Workiz job to the existing `past_jobs` row by `serialId = job_number`
  (backfill in place; do not create duplicates).
- Link past jobs to `customers` by phone (now available), creating a customer
  where none exists — reusing the same oldest-wins rule used for bookings.
- Surface it on the site: each customer's page shows their past jobs with amount
  paid and discount; plus a searchable "Last year" view.

## Non-goals / anti-goals

- Do NOT re-estimate discounts against a standard price — use Workiz's real
  `discountAmount`.
- Do NOT touch current-season `bookings` or pricing logic.
- Do NOT delete existing `past_jobs` rows; backfill them.
- Do NOT expose customer PII (phone/email) in any public page — admin-only.

## Approach (chosen)

A new admin-triggered edge function `workiz-backfill-past` that pages the Workiz
jobs API newest-first, and for each job whose date falls in the target window:
fetch its full detail (`getJob` gives lineItems + money + clientInfo), then
UPDATE the matching `past_jobs` row (by serialId=job_number) with new columns:
`items jsonb`, `subtotal numeric`, `discount_amount numeric`, `total_price
numeric`, `phone text`, `email text`, `workiz_job_id text`. Idempotent: re-running
updates the same rows, never duplicates. Runs in batches (1,600 jobs = many API
calls) with a page cursor so it can resume.

Then: a linking pass (phone → customers, oldest-wins, create-if-missing), and
admin UI changes to show items + discount on the customer page and a "Last year"
list.

Alternatives rejected: (a) estimate discount from a standard-rate rule — rejected
because Workiz has the real number; (b) one-shot giant import — rejected for
timeout risk; batched/resumable instead.

## Open questions for Noam (to confirm before building)

1. **Which window?** Just Pesach 2026 (Mar–Apr), or all of last year?
2. **Scope of first slice.** This is a multi-part build (schema → backfill fn →
   linking → UI). Recommend shipping it in stages, verifying each, rather than
   one big push.

## Verification

- Probe already confirmed API shape (done).
- Backfill: dry-run mode reports counts (matched/updated/unmatched) before writing.
- Spot-check a few known jobs (e.g. serialId 4474 Chaya Weiss) against Workiz.
- node --check inline scripts + editor diagnostics for any admin.html UI changes.

## Cleanup note

A throwaway read-only diagnostic `workiz-probe` edge function was deployed to
confirm the API shape. It writes nothing and needs auth, but should be deleted
once this work is done (no delete-function tool in this session; track it).
