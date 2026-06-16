# Notification Emails

Lexio uses two email paths:

1. Supabase Auth emails for token-based auth flows.
2. Product notification emails queued in `private.notifications` and sent through
   Resend by the `send-notification` Edge Function.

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

- `registration.successful`
- `password.reset`
- `evaluation.result`

The first implemented senders are:

- Registration successful: queued by `on-user-signup`
- Evaluation result: queued by `run-comparison`

Password reset currently uses the Supabase Auth recovery template. The
`password.reset` notification type is reserved for a future Send Email Auth Hook
or additional security audit notification.

## Required Supabase Edge Function Secrets

Set these in Supabase:

```bash
supabase secrets set RESEND_API_KEY=...
supabase secrets set NOTIFICATION_EMAIL_FROM="Lexio <notifications@lexio.studio>"
supabase secrets set APP_URL="https://lexio.studio"
```

`QSTASH_TOKEN` and `QSTASH_INTERNAL_SECRET` must already be configured for async
delivery. If QStash is unavailable, notification rows remain `pending` and can
be processed later by invoking `send-notification` without a `notification_id`.
