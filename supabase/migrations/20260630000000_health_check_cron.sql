-- Enable required extensions
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Schedule daily health check at 08:00 UTC
select cron.schedule(
  'lexio-daily-health-check',
  '0 8 * * *',
  $cron$
  select
    net.http_post(
      url      := 'https://onrhakwmnrvaushraxfv.supabase.co/functions/v1/health-check',
      headers  := '{"Content-Type": "application/json", "Authorization": "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im9ucmhha3dtbnJ2YXVzaHJheGZ2Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODA2NzM3NTEsImV4cCI6MjA5NjI0OTc1MX0.J9YbBUhI1zz1_aj02rWPV4qrkfoH7uvBEiAMyipx9Fc"}'::jsonb,
      body     := '{}'::jsonb
    ) as request_id;
  $cron$
);
