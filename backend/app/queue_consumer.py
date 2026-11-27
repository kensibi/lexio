"""Vercel Queues push consumer (compiled into a private function via pyproject
``[[tool.vercel.subscribers]]``). Only imported on Vercel / in tests."""
from __future__ import annotations

import logging
from typing import Any

from vercel.queue import Message, RetryAfter, subscribe

from app.jobs.dispatch import InvalidPayload, UnknownJob, run_job
from app.queue import TOPIC

logger = logging.getLogger(__name__)

MAX_DELIVERIES = 5


@subscribe(topic=TOPIC)
async def handle_job(message: Message[dict[str, Any]]) -> None:
    body = message.payload or {}
    name = body.get("job")
    try:
        await run_job(name, body.get("payload") or {})
    except (UnknownJob, InvalidPayload) as exc:
        # Permanent: acknowledge (return) so the message is not redelivered.
        logger.error("dropping queue message %s: %r", message.message_id, exc)
    except Exception as exc:
        attempt = message.metadata.delivery_count
        if attempt >= MAX_DELIVERIES:
            logger.exception("job %s gave up after %d deliveries", name, attempt)
            return
        logger.warning("job %s failed (delivery %d): %r", name, attempt, exc)
        raise RetryAfter(min(300, 2**attempt * 5)) from exc
