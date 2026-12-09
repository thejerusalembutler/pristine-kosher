-- Fix: the same Workiz job could be imported into `bookings` many times
-- (an import landed 742 rows for only 100 real jobs — 642 duplicates) because
-- there was no uniqueness guard on workiz_job_id, only a plain lookup index.
-- This migration:
--   1. removes duplicate bookings, keeping ONE copy of each Workiz job
--   2. adds a UNIQUE index so the database itself refuses duplicates forever
--
-- Ran in production 2026-11-26: 742 -> 100 rows, 100 unique jobs confirmed.
-- Safe: only touches rows that share a non-null workiz_job_id. App-made
-- bookings (workiz_job_id IS NULL) are never touched.

-- 1. De-duplicate: for each workiz_job_id keep a single row, delete the rest.
--    ctid is a built-in row identifier — bulletproof for picking exactly one
--    survivor per job even when created_at timestamps are identical (bulk import).
delete from bookings b
using bookings keep
where b.workiz_job_id is not null
  and b.workiz_job_id = keep.workiz_job_id
  and keep.ctid < b.ctid;

-- 2. The guardrail: one booking per Workiz job, enforced by the database.
--    Partial index so many app-made bookings with NULL workiz_job_id stay allowed.
create unique index if not exists uq_bookings_workiz_job_id
  on bookings(workiz_job_id)
  where workiz_job_id is not null;
