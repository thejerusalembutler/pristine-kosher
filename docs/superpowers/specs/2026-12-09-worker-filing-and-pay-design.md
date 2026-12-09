# Worker page: filing jobs, two views, and running pay — design

Status: DRAFT for owner approval. Nothing here is built yet.

## Intent
Workers are Workiz subcontractors, so they can't see job line items in Workiz. The worker page
(`worker.html`) is where they see their jobs and items. The owner wants (1) workers to actively
"file away" each job by completing the form, (2) the office to see who left jobs open, and
(3) each worker to see a running total of what they've earned, which only grows when they file jobs.
Why: stop chasing workers and customers by hand; make it obvious who isn't closing out jobs.

## Rules (as the owner stated them)
1. **Two views** on the worker page: "All jobs today" (list) and "One job at a time".
2. **A job is filed away only when the whole form is complete.** If it isn't, it stays **open**.
3. **Filing counts even if the customer didn't pay.** Choosing "Didn't pay yet" and completing the
   form files the job (the office then collects the balance). Not paid ≠ not filed.
4. **Pay is added to the worker's total only when a job is filed.** An open job adds nothing.
   The worker sees the total grow. (Owner's enforcement: open jobs = "why isn't this filed?")
5. **End of day, the office sees who has open jobs**, grouped by worker, to follow up.
6. **Pay per filed job** = kitchen hours × kitchen rate + driving hours × driving rate + gas + tolls.
   Standard rates: kitchen **$30/h**, driving **$25/h**, editable per worker. Gas and tolls are
   entered by the worker per job (reimbursements, not hourly).

## "Complete form" (my default — owner to adjust)
Every item checked, kitchen minutes, driving-to-job minutes, a payment method chosen
(Zelle / Cash / Check / Didn't pay yet), and, unless "Didn't pay yet", money received covering
the balance. Gas and tolls are optional (blank = $0).

## On-site revisions and the review list (added later the same day)
7. **Item not done.** On any checklist item the worker can choose "Didn't do this" and must write a
   note (e.g. "customer didn't want the stovetop"). The item's price comes off the balance
   immediately, so the worker can then file the job.
8. **Item added or re-priced.** The worker can add an item from a dropdown holding all the standard
   prices from the website (counters by size, sinks, island, stovetop, warming drawer, microwave,
   oven, lomi mat). They can change the price (e.g. a small discount) but must write a note. Any
   price different from the standard price is flagged in the review list. (My call: the same
   "change price + note" also works on an item already on the job, e.g. a discount on one line.)
9. **Every revision is logged for the office.** Each removal or addition is saved with the job,
   worker, time, item, price effect and the worker's note. The dashboard has a "Revisions to
   review" list; the office marks each one "Reviewed". Changes apply immediately, review is after
   the fact (owner's choice).
10. **A revision changes what the customer owes everywhere:** worker "to collect", dashboard
    remaining/"Charge card" amount, and Workiz (remove or add the matching line item so Workiz's
    amount due stays right — Done in Workiz needs amount due = $0).
11. **Refund edge case:** if a removal drops the total below what the customer already paid
    (e.g. $100 deposit, job now $90), the dashboard flags "customer is owed $X back". No automatic
    refund; a person handles it.
12. **Celebration after filing.** When a job is filed, a big full-screen celebration (balloons /
    confetti) shows: "You earned $X on this job!" and "You're now owed $Y in total", counting the
    total up so it sticks. Uses the saved pay for that job and the worker's running total.

## Admin console over the workers (added after approval — owner to confirm)
13. **A separate office page**, `admin.html` ("Operations Console"), distinct from the customer
    booking dashboard and from the worker pages. Staff login only. It uses the same database and
    the same staff login (a separate server would add cost and complexity but no benefit).
14. **Main screen = every open job:** anything assigned but not filed — overdue (past, never
    filed), today, and upcoming — with filters (overdue / today / upcoming / unassigned) and
    grouped by worker, so the end-of-day follow-up list is one screen.
15. **Per-worker view:** pick any worker and see their page as they see it (their jobs, what
    they've filed, earnings total, rates) plus everything they changed (the revisions list for
    that worker). Read-only except marking revisions "Reviewed" and editing their rates.
16. **The "Revisions to review" list lives here** (all workers), with the flagged price changes.
The existing dashboard stays as it is for bookings, charging and Workiz.

## Non-goals
- No payroll, taxes, or payout/"mark paid" button (total only accumulates; see Open questions).
- No change to the office's "Done in Workiz" rule: that still happens only when the customer
  has paid in full. "Filed" (worker finished the form) and "Done in Workiz" (money in full) are
  separate things.
- Not touching the customer booking flow or Stripe.

## Approaches considered
- **A. Compute pay on the fly** from minutes × the worker's current rate. Simple, but changing a
  rate later silently changes pay already earned.
- **B. Lock pay in at filing (chosen/recommended).** When a job is filed, save the minutes, the
  rates used, gas, tolls and the resulting pay on that job. The total is the sum of saved amounts.
  Rate changes only affect future jobs; every number can be explained.

## Design (approach B)
- **Database:** `workers` gets `kitchen_rate` (default 30) and `drive_rate` (default 25).
  `bookings` gets `gas`, `tolls`, `filed_at`, `pay_kitchen`, `pay_drive`, `pay_total`,
  `rate_kitchen_used`, `rate_drive_used`. (One migration; additive only.)
- **Worker page:** add gas and tolls boxes; a view toggle; "File this job" enabled only when the
  form is complete; on filing, compute and save the pay fields and `filed_at`. A header shows
  "Earned: $X" = sum of `pay_total` for that worker's filed jobs. Undo removes the pay
  (clears the pay fields and `filed_at`).
- **Dashboard:** an "Open jobs" view grouped by worker (jobs on/before today that are assigned
  but not filed), plus each worker's rates (editable) and total earned.
- **Workiz:** unchanged. Payment mirroring and auto-Done keep working as built.

## Constraints
Worker pages talk to the database with the worker's login; workers must only read/write their own
jobs. The workers table is currently empty and real workers have no logins yet, so worker
accounts need creating before this is usable (existing `create-worker-login` function).
Work stays local on the owner's Mac until they approve deploying.

## Open questions / left to the builder
- (Decided) Added items come from a dropdown of standard prices; the price is editable with a
  required note; changed prices are flagged for review.
- Database additions for revisions: a `job_revisions` record (booking, worker, kind added/removed,
  item, price, note, created_at, reviewed_at) and a stored adjustment on the booking.
- Payouts: not included. If wanted later, add a payouts record and show "earned minus paid".
- Should the office be able to file a job on a worker's behalf (and with which pay)? Not decided.
- Row-level security policies on the new columns (builder to mirror existing worker policies).
