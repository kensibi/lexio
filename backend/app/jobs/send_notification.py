from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timedelta, timezone
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText

import aiosmtplib
from supabase import create_client

from app.config import get_settings
from app.jobs.email_templates import render_notification_email

logger = logging.getLogger(__name__)
_FINALIZE_RETRIES = 3
_FINALIZE_RETRY_DELAY_SECONDS = 0.5


def _supabase():
    s = get_settings()
    return create_client(s.SUPABASE_URL, s.SUPABASE_SERVICE_ROLE_KEY)


async def _update_notification(db, notification_id: str, payload: dict) -> bool:
    for attempt in range(1, _FINALIZE_RETRIES + 1):
        try:
            db.schema("private").from_("notifications").update(payload).eq(
                "id", notification_id
            ).execute()
            return True
        except Exception:
            if attempt == _FINALIZE_RETRIES:
                return False
            await asyncio.sleep(_FINALIZE_RETRY_DELAY_SECONDS)


async def _finalize_sent(db, notification_id: str) -> bool:
    return await _update_notification(
        db,
        notification_id,
        {
            "status": "sent",
            "sent_at": datetime.now(timezone.utc).isoformat(),
            "provider": "smtp",
        },
    )


async def _deliver_notification(settings, db, row: dict) -> bool:
    rendered = render_notification_email(row["template_key"], row.get("payload") or {})
    subject = row.get("subject") or rendered["subject"]

    msg = MIMEMultipart("alternative")
    msg["From"] = settings.SMTP_FROM
    msg["To"] = row["recipient_email"]
    msg["Subject"] = subject
    msg.attach(MIMEText(rendered["html"], "html"))

    if settings.SMTP_PORT == 465:
        use_tls, start_tls = True, False
    else:
        use_tls, start_tls = False, True

    smtp_kwargs: dict = {
        "hostname": settings.SMTP_HOST,
        "port": settings.SMTP_PORT,
        "use_tls": use_tls,
        "start_tls": start_tls,
    }
    if settings.SMTP_USER:
        smtp_kwargs["username"] = settings.SMTP_USER
    if settings.SMTP_PASSWORD:
        smtp_kwargs["password"] = settings.SMTP_PASSWORD

    await aiosmtplib.send(msg, **smtp_kwargs)
    return await _finalize_sent(db, row["id"])


async def send_notification(ctx: dict) -> dict:
    settings = get_settings()
    db = _supabase()
    now = datetime.now(timezone.utc)

    stale_threshold = (now - timedelta(minutes=10)).isoformat()
    recover_res = (
        db.schema("private")
        .from_("notifications")
        .update({"status": "pending"})
        .eq("status", "sending")
        .lt("last_attempt_at", stale_threshold)
        .select("id")
        .execute()
    )
    recovered = len(recover_res.data or [])
    if recovered:
        logger.info("Recovered %d stale sending notification(s) back to pending", recovered)

    rows_res = (
        db.schema("private")
        .from_("notifications")
        .select("*")
        .eq("status", "pending")
        .eq("channel", "email")
        .lte("scheduled_at", now.isoformat())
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
            # Keep the send/finalize sequence shielded so ARQ shutdown or timeout
            # does not interrupt it after the row has been claimed.
            finalized = await asyncio.shield(_deliver_notification(settings, db, row))
            if finalized:
                sent += 1
            else:
                logger.error(
                    "Notification %s was delivered but could not be marked sent after retries",
                    notification_id,
                )
                forced_failed = await _update_notification(
                    db,
                    notification_id,
                    {
                        "status": "failed",
                        "failed_at": datetime.now(timezone.utc).isoformat(),
                        "error_message": (
                            "Delivered via SMTP but could not mark as sent after "
                            "retries; not retrying to avoid duplicate send"
                        ),
                    },
                )
                if not forced_failed:
                    logger.error(
                        "Notification %s could not be forced to failed status after "
                        "delivery ambiguity; it may be re-sent by stale recovery",
                        notification_id,
                    )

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

            updated = await _update_notification(db, notification_id, update_payload)
            if not updated:
                logger.error(
                    "Notification %s failed but could not be updated after retries",
                    notification_id,
                )

    return {"processed": processed, "sent": sent, "failed": failed}
