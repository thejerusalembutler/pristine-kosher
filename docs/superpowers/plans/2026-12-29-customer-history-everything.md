# Customer History "Everything" — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans
> to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Make each customer's page show ALL their past orders (items + amount
paid + discount) in one place, by merging duplicate customer records, backfilling
the real Workiz discount, and confirming the display shows everything.

**Architecture:** The data is already imported — `customer_orders` (4,131 rows,
2024–2026, linked, with line_items + total) already renders on the customer page.
Two gaps block "everything": (1) ~600 duplicate customer records (same phone,
different name) split a person's orders across pages; (2) no discount field. Fix
both with careful, dry-run-first SQL migrations plus a small Workiz backfill
function, then a minor admin.html display tweak.

**Tech Stack:** Supabase Postgres (migrations via mcp apply_migration / execute_sql),
one Deno edge function (Workiz v2 API, Bearer token), static admin.html (vanilla JS).

**Spec:** docs/superpowers/specs/2026-12-29-reimport-past-jobs-from-workiz-design.md
(updated by this plan's findings: data already imported; real work is
de-dupe + discount, not re-import).

## Global Constraints

- Project ref: qkgdobpazyoxesyiznus. Supabase URL
  https://qkgdobpazyoxesyiznus.supabase.co.
- NEVER drop a customer row without reassigning its orders/bookings/notes first.
- Customer PII (phone/email) stays admin-only; never in a public page.
- Every destructive migration is preceded by a dry-run SELECT whose output the
  operator reads before the write runs.
- Match customers by phone = last 10 digits of digits-only phone.
- "Oldest wins" when merging: the survivor is the earliest `created_at` record
  for that phone.
- Workiz match key for discount: `customer_orders.workiz_job_id` = Workiz `id`
  (JOB-xxxx). Exact; no fuzzy matching.

## Review Focus

- A customer with 2+ records where one has a DIFFERENT phone (merge must not pull
  in a record whose phone only partially matches) — merge strictly on full 10-digit.
- An order whose `workiz_job_id` is null (older import) — discount backfill must
  skip it, not crash or mis-join.
- A phone with 3+ duplicate records (e.g. your own test numbers) — merge must
  collapse all into one survivor, reassigning every child row.
- Foreign keys pointing at a deleted duplicate (bookings.customer_id, notes,
  customer_orders.customer_id) — all must be repointed to the survivor BEFORE the
  duplicate is deleted, or rows orphan.
- Workiz history depth: paging may not reach 2024 jobs; discount backfill must
  tolerate jobs it cannot fetch (leave discount null, count them), never abort.

---

## Task 1: De-duplicate customers (merge by phone, oldest wins)

**Files:**
- Migration only (no file). Dry-run SELECT first, then the merge in a transaction.

**Interfaces:**
- Produces: a `customers` table with one row per phone; all child rows
  (`bookings`, `customer_orders`, `notes`, anything FK'd to customers.id)
  repointed to the survivor.

- [ ] **Step 1: Dry-run — list the merge groups**

Run a SELECT that, for each phone with >1 record, shows the survivor (oldest
created_at) and the duplicates to be merged, with counts of child rows each
duplicate owns (customer_orders, bookings, notes). Operator reads this. Expected:
~550 groups, ~600 duplicates, matches the earlier count (phones_with_dupes=550).

- [ ] **Step 2: Identify every table with a customer_id FK**

Query information_schema for all columns named customer_id (or FK to customers).
Expected: at least bookings, customer_orders, notes. Record the full list in the
ledger — the merge must repoint every one.

- [ ] **Step 3: Repoint child rows to the survivor**

In a transaction: for each duplicate customer, UPDATE every child table's
customer_id from the duplicate's id to the survivor's id (survivor = MIN
created_at per 10-digit phone). Expected: update counts equal the child-row counts
from Step 1.

- [ ] **Step 4: Delete the now-childless duplicate customer rows**

DELETE the duplicates (keep survivors). Expected: customers count drops by ~600;
distinct-phone count unchanged.

- [ ] **Step 5: Verify no orphans + Vinagray is whole**

SELECT: every customer_orders.customer_id still resolves to a customers row; and
the Vinagray phone (9174507465) now has ONE customer with all 3 orders (2024 $140,
2025 $250, 2026 $315). Expected: 1 customer, 3 orders.

---

## Task 2: Add + backfill the real Workiz discount

**Files:**
- Migration: add `discount_amount numeric` + `subtotal numeric` to customer_orders.
- Create edge function: `workiz-backfill-discounts` (Deno).

**Interfaces:**
- Consumes: `customer_orders.workiz_job_id` (Workiz JOB-xxxx id).
- Produces: `customer_orders.discount_amount` (and subtotal) populated from Workiz
  `discountAmount` / `subTotal` where the job is fetchable.

- [ ] **Step 1: Migration — add columns**

ALTER TABLE customer_orders ADD COLUMN discount_amount numeric, ADD COLUMN subtotal
numeric. Expected: both columns exist, all null.

- [ ] **Step 2: Write the backfill function (dry-run mode first)**

`workiz-backfill-discounts`: accept `{ dry_run, limit, cursor }`. Select
customer_orders with workiz_job_id not null and discount_amount null, in batches;
for each, GET /crm/api/v2/jobs/{workiz_job_id}; read `discountAmount` + `subTotal`;
in dry-run, count only; else UPDATE the row. Return
`{ processed, updated, skipped_no_id, fetch_failed, next_cursor }`. Tolerate a
failed fetch (count it, continue). verify_jwt true? — it's admin-triggered; keep
false + require the service key via caller, matching existing workiz-* fns.

- [ ] **Step 3: Dry-run against a small batch**

Call with dry_run + small limit. Expected: it reports it WOULD update N rows, 0
writes. Spot-check 2–3 jobs' discountAmount against Workiz directly.

- [ ] **Step 4: Run the backfill in batches to completion**

Call repeatedly with the returned cursor until processed==0. Expected: discount_amount
populated for all fetchable jobs; ledger the final counts (updated / fetch_failed).

- [ ] **Step 5: Verify discounts are sane**

SELECT a few orders where discount_amount>0 and confirm subtotal - discount ≈ total.
Expected: the identity holds within rounding.

---

## Task 3: Show all orders + discount on the customer page

**Files:**
- Modify: admin.html — the customer-page orders rendering (around line 2135 where
  customer_orders is fetched, and its render block).

**Interfaces:**
- Consumes: customer_orders rows now including discount_amount, all under one
  (merged) customer.

- [ ] **Step 1: Confirm the fetch returns all orders (no cap hiding them)**

Read the current fetch at admin.html ~2135; ensure no limit/filter drops orders.
Add discount_amount to the select. Expected: query asks for discount_amount.

- [ ] **Step 2: Render the discount line**

In each past-order row, when discount_amount>0 show e.g. "· saved $X" next to the
amount. Keep "Workiz history" tag. Expected (manual): Vinagray shows 3 orders, each
with its amount, items, and any discount.

- [ ] **Step 3: Verify — syntax + diagnostics**

Extract admin.html inline scripts, node --check each; run editor getDiagnostics
(Error). Expected: clean.

- [ ] **Step 4: Commit**

```bash
git add admin.html docs/superpowers/plans/2026-12-29-customer-history-everything.md docs/superpowers/specs/2026-12-29-reimport-past-jobs-from-workiz-design.md
git commit -m "Customer history: merge dupes, backfill Workiz discounts, show all orders"
```

(Push only on operator OK. DB migrations in Tasks 1–2 are applied live and are not
part of the git commit.)

## Cleanup

Delete the throwaway `workiz-probe` edge function once done (no delete tool this
session — track it for the operator).
