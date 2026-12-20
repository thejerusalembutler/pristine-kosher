-- Schedule the review-request job (send-reviews edge function).
-- Runs every 15 minutes; the function only texts Done jobs completed >= 30 min
-- ago (and < 2 days ago) that haven't been sent a review, so repeated runs never
-- double-send.
--
-- SECRET HANDLING: the x-cron-secret value is read from Vault BY NAME at run
-- time; this migration and the stored cron.job definition contain only the Vault
-- lookup `name = 'cron_secret'`, never the secret value.
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule('send-reviews-sweep') where exists (select 1 from cron.job where jobname='send-reviews-sweep');

select cron.schedule(
  'send-reviews-sweep',
  '*/15 * * * *',
  $$
  select net.http_post(
    url := 'https://qkgdobpazyoxesyiznus.supabase.co/functions/v1/send-reviews',
    headers := jsonb_build_object(
      'Content-Type','application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    )
  );
  $$
);
