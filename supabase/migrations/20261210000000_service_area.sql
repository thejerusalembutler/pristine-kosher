-- Store the Workiz-assigned service area on each booking, so the app can
-- filter/sort jobs by the SAME areas Workiz uses (Workiz auto-assigns the area
-- from the job's address). Filled in by the workiz-pull-jobs sync.
alter table bookings add column if not exists service_area text;      -- e.g. "Lakewood, NJ"
alter table bookings add column if not exists service_area_id text;   -- Workiz id, e.g. "SA-71b8d7310acbf8cc"
