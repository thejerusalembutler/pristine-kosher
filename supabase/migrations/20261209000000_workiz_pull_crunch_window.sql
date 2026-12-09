-- Faster Workiz -> app sync for the last month before Pesach 2027.
-- The job wakes every 2 minutes. It only calls Workiz every 2 minutes inside the
-- crunch window (2027-03-21 .. 2027-04-21, Seder eve); the rest of the year it
-- calls only on the 10-minute marks (same as before).
-- To reuse next year: change the two dates below and re-run.
select cron.alter_job(
  (select jobid from cron.job where jobname = 'workiz-pull-sweep'),
  schedule := '*/2 * * * *',
  command := $$
  select net.http_post(
    url := 'https://qkgdobpazyoxesyiznus.supabase.co/functions/v1/workiz-pull-jobs',
    headers := '{"Content-Type":"application/json","Authorization":"Bearer sb_publishable_cjaMPpEPhe-HxUd616SSRg_ShraAso2"}'::jsonb,
    body := '{}'::jsonb
  )
  where (now() between timestamptz '2027-03-21 00:00:00-04' and timestamptz '2027-04-21 18:00:00-04')
     or extract(minute from now())::int % 10 = 0;
  $$
);
