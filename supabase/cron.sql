-- Optional: let Supabase itself call the ingestion endpoint every 10 minutes.
-- Run in the Supabase SQL editor after enabling the pg_cron and pg_net extensions
-- (Database -> Extensions). Replace the URL and secret.

select cron.schedule(
  'signal-ingest',
  '*/10 * * * *',
  $$
  select net.http_get(
    url := 'https://YOUR-SITE.vercel.app/api/ingest?trigger=supabase-cron',
    headers := jsonb_build_object('Authorization', 'Bearer YOUR_CRON_SECRET'),
    timeout_milliseconds := 60000
  );
  $$
);

-- To remove: select cron.unschedule('signal-ingest');
