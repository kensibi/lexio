# Notification Emails

Lexio uses two email paths:

1. **Supabase Auth emails** (sign-up confirmation, password recovery), sent by Supabase.
2. **Product notification emails**, queued in `private.notifications` and delivered by the backend's `send_notification` job over SMTP (Resend).

## Supabase Auth templates

Auth emails stay in Supabase because Supabase owns the confirmation and recovery tokens. Templates live in `supabase/templates/` (`confirmation.html`, `recovery.html`) and the production pipeline pushes both to Supabase through the Management API (`deploy-email-templates-production`).

Supabase Auth sends through custom SMTP on the same Resend account:

- Host `smtp.resend.com`, port `587` or `465`, username `resend`, password = a Resend API key
- From: an address on the verified Resend domain, e.g. `Lexio <auth@lexio.studio>`

The Resend domain `lexio.studio` is verified through DNS records at Squarespace (`resend._domainkey` TXT, and the `send` and `rsend` CNAME/MX records). See [`dns-configuration.md`](dns-configuration.md).

## Product notifications

Rows in `private.notifications` carry a type, channel (`email`), recipient, payload, status (`pending → sending → sent | failed`), attempt count and provider metadata.

**Templates** exist in `backend/app/jobs/email_templates.py` for `registration_successful`, `password_reset`, `evaluation_result` and `health_check_report`.

**What actually creates rows today:** only the daily `health-check` Edge Function, which probes the API and queues a `health_check.report` email to a recipient configured inside that function. The registration and evaluation-result emails were queued by Edge Functions that have been retired (sign-up is now handled by a database trigger, and comparisons run in the Python backend), so no code path creates those rows now. Reintroducing them means inserting a notification row from the backend (for example when `run_comparison` completes) or from a database trigger. `password_reset` is reserved for a future Send Email auth hook; recovery emails use the Supabase template above.

### Delivery

A `pg_cron` job (`lexio-send-notification`) calls `GET /internal/cron/send_notification` every minute with a bearer token from Vault (see [`vercel-jobs.md`](vercel-jobs.md)). The `send_notification` job (`backend/app/jobs/send_notification.py`) selects rows with `status = 'pending'`, `channel = 'email'` and `scheduled_at <= now()`, claims each by atomically setting `status = 'sending'`, renders the HTML, and sends it over SMTP. On success the row becomes `sent`; on failure it is retried up to `MAX_NOTIFICATION_ATTEMPTS` times and then marked `failed`.

### Backend environment variables

Set in the Vercel project `lexio-backend` (Production) or a local `backend/.env`:

```
SMTP_HOST=smtp.resend.com
SMTP_PORT=587
SMTP_USER=resend
SMTP_PASSWORD=<Resend API key>
SMTP_FROM=Lexio <notifications@lexio.studio>
MAX_NOTIFICATION_ATTEMPTS=3
```

Redeploy the backend after changing any of them.
