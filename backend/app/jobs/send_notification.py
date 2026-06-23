from __future__ import annotations

import logging
from datetime import datetime, timezone
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText

import aiosmtplib
from supabase import create_client

from app.config import get_settings
from app.jobs.email_templates import render_notification_email

logger = logging.getLogger(__name__)


def _supabase():
    s = get_settings()
    return create_client(s.SUPABASE_URL, s.SUPABASE_SERVICE_ROLE_KEY)


async def send_notification(ctx: dict) -> dict:
    settings = get_settings()
    db = _supabase()
    now = datetime.now(timezone.utc).isoformat()

    rows_res = (
        db.schema("private")
        .from_("notifications")
        .select("*")
        .eq("status", "pending")
        .eq("channel", "email")
        .lte("scheduled_at", now)
        .order("scheduled_at", desc=False)
        .limit(50)
        .execute()
    )
    rows = rows_res.data or []

    processed = 0
    sent = 0
    failed = 0

    for row in rows:
        notification_id: str = row["id"]
        attempts_so_far: int = row.get("attempts", 0)
        new_attempts = attempts_so_far + 1

        claim_res = (
            db.schema("private")
            .from_("notifications")
            .update(
                {
                    "status": "sending",
                    "last_attempt_at": datetime.now(timezone.utc).isoformat(),
                    "attempts": new_attempts,
                }
            )
            .eq("id", notification_id)
            .eq("status", "pending")
            .select("id")
            .execute()
        )
        # If no rows returned another worker claimed it; skip
        if not claim_res.data:
            continue

        processed += 1

        try:
            rendered = render_notification_email(row["template_key"], row.get("payload") or {})
            subject = row.get("subject") or rendered["subject"]

            msg = MIMEMultipart("alternative")
            msg["From"] = settings.SMTP_FROM
            msg["To"] = row["recipient_email"]
            msg["Subject"] = subject
            msg.attach(MIMEText(rendered["html"], "html"))

            smtp_kwargs: dict = {
                "hostname": settings.SMTP_HOST,
                "port": settings.SMTP_PORT,
                "use_tls": False,
                "start_tls": True,
            }
            if settings.SMTP_USER:
                smtp_kwargs["username"] = settings.SMTP_USER
            if settings.SMTP_PASSWORD:
                smtp_kwargs["password"] = settings.SMTP_PASSWORD

            await aiosmtplib.send(msg, **smtp_kwargs)

            db.schema("private").from_("notifications").update(
                {
                    "status": "sent",
                    "sent_at": datetime.now(timezone.utc).isoformat(),
                    "provider": "smtp",
                }
            ).eq("id", notification_id).execute()
            sent += 1

        except Exception as exc:
            logger.exception("Failed to send notification %s: %s", notification_id, exc)
            failed += 1
            update_payload: dict = {
                "error_message": str(exc),
                "last_attempt_at": datetime.now(timezone.utc).isoformat(),
            }
            if new_attempts >= settings.MAX_NOTIFICATION_ATTEMPTS:
                update_payload["status"] = "failed"
                update_payload["failed_at"] = datetime.now(timezone.utc).isoformat()
            else:
                update_payload["status"] = "pending"

            db.schema("private").from_("notifications").update(update_payload).eq(
                "id", notification_id
            ).execute()

    return {"processed": processed, "sent": sent, "failed": failed}
