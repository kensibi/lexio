# Notification Emails

Lexio uses two email paths:

1. Supabase Auth emails for token-based auth flows.
2. Product notification emails queued in `private.notifications` and delivered
   by the Python ARQ worker via SMTP.

## Supabase Auth Templates

Auth emails remain in Supabase because Supabase owns the confirmation and
password reset tokens. Templates live in `supabase/templates/`:

- `confirmation.html`
- `recovery.html`

The production workflow pushes both templates to Supabase with the Management
API.

For production delivery, configure Supabase Auth custom SMTP with Resend:

- Host: `smtp.resend.com`
- Port: `587` or `465`
- Username: `resend`
- Password: Resend API key
- From address: an address on the verified Resend domain, for example
  `Lexio <auth@lexio.studio>`

## Product Notifications

Product notifications are stored in `private.notifications` with status tracking
and provider delivery metadata. Initial notification types:

- `registration_successful`
- `password_reset`
- `evaluation_result`

The first implemented senders are:

- Registration successful: queued by `on-user-signup`
- Evaluation result: queued by `run-comparison`

Password reset currently uses the Supabase Auth recovery template. The
`password_reset` notification type is reserved for a future Send Email Auth Hook
or additional security audit notification.

### Delivery mechanism

Product notifications are delivered by the Python ARQ background worker
(`backend/app/jobs/send_notification.py`). A cron job runs every minute, polling
`private.notifications` for rows with `status = 'pending'` and `channel = 'email'`
where `scheduled_at <= now()`. It claims each row by atomically flipping its
status to `'sending'`, renders the HTML via `email_templates.py`, and delivers
via SMTP (Resend). On success the row is marked `'sent'`; on failure it is
retried up to `MAX_NOTIFICATION_ATTEMPTS` times before being marked `'failed'`.

Email templates (`backend/app/jobs/email_templates.py`) are a Python port of the
TypeScript templates in `supabase/functions/_shared/notification-email-templates.ts`.

### Required environment variables (backend)

Set these in the backend environment (OCI Vault / local `.env`):

```
SMTP_HOST=smtp.resend.com
SMTP_PORT=587
SMTP_USER=resend
SMTP_PASSWORD=<Resend API key>
SMTP_FROM=Lexio <notifications@lexio.studio>
MAX_NOTIFICATION_ATTEMPTS=3
```
