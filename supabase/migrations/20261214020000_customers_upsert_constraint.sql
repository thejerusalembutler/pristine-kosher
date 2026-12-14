-- The import upsert uses ON CONFLICT (workiz_client_id), which needs a unique
-- constraint/index Postgres can target. The earlier PARTIAL unique index
-- (... where workiz_client_id is not null) is NOT a valid arbiter for
-- supabase-js .upsert(onConflict), so every client upsert errored and 0 rows
-- were written. Replace it with a plain unique index (NULLs are still allowed
-- to repeat in Postgres, so old NULL rows are fine).
drop index if exists customers_workiz_client_id_key;
create unique index if not exists customers_workiz_client_id_uniq
  on customers (workiz_client_id);
