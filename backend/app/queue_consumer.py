"""Vercel Queues push consumer (compiled into a private function via pyproject
``[[tool.vercel.subscribers]]``). Only imported on Vercel / in tests."""
from __future__ import annotations

import logging
from typing import Any

from vercel.queue import Message, RetryAfter, subscribe

from app.jobs.dispatch import InvalidPayload, UnknownJob, run_job
from app.queue import TOPIC

if not logging.getLogger().handlers:
    logging.basicConfig(level=logging.INFO)

logger = logging.getLogger(__name__)
logger.setLevel(logging.INFO)

MAX_DELIVERIES = 5


@subscribe(topic=TOPIC)
async def handle_job(message: Message[dict[str, Any]]) -> None:
    body = message.payload or {}
    name = body.get("job")
    payload = body.get("payload") or {}
    request_id = body.get("request_id")
    logger.info(
        "queue job received: job=%s request_id=%s message_id=%s delivery_count=%s payload_keys=%s",
        name, request_id, message.message_id, message.metadata.delivery_count,
        sorted(payload) if isinstance(payload, dict) else type(payload).__name__,
    )
    try:
        result = await run_job(
            name, payload,
            delivery={"count": message.metadata.delivery_count, "max": MAX_DELIVERIES},
            request_id=request_id,
            org_id=body.get("org_id"),
        )
        logger.info(
            "queue job succeeded: job=%s message_id=%s result=%.200s",
            name, message.message_id, repr(result),
        )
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
