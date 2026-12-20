-- Schedule the 48-hour customer reminder (send-reminders edge function).
-- Runs 3x/day; the function only texts jobs exactly 2 days out that haven't been
-- reminded, so multiple runs never double-text.
--
-- SECRET HANDLING: the x-cron-secret header value is read from Vault BY NAME at
-- run time. This migration (and the stored cron.job definition) contain only the
-- Vault lookup `name = 'cron_secret'`, never the secret value — so it is safe in
-- git and in the job catalog.
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule('send-reminders-sweep') where exists (select 1 from cron.job where jobname='send-reminders-sweep');

-- Times are UTC. 13/18/23 UTC ≈ 8am / 1pm / 6pm US Eastern (EST).
select cron.schedule(
  'send-reminders-sweep',
  '0 13,18,23 * * *',
  $$
  select net.http_post(
    url := 'https://qkgdobpazyoxesyiznus.supabase.co/functions/v1/send-reminders',
    headers := jsonb_build_object(
      'Content-Type','application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    )
  );
  $$
);
