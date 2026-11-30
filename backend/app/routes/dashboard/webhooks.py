"""Dashboard routes: manage-webhook CRUD."""
from __future__ import annotations

import secrets
from typing import Annotated

import anyio
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from app.auth.dependencies import _service_client, get_user_context, require_role
from app.models.auth import UserContext
from app.services.audit import record_audit_event
from app.services.url_guard import UnsafeUrl, assert_public_https_url

router = APIRouter()


class WebhookCreateBody(BaseModel):
    url: str
    events: list[str]


@router.get("/webhooks")
async def list_webhooks(
    ctx: Annotated[UserContext, Depends(get_user_context)],
):
    db = _service_client()
    result = (
        db.schema("private")
        .from_("webhooks")
        .select("id, url, events, created_at")
        .eq("organisation_id", ctx.org_id)
        .order("created_at", desc=True)
        .execute()
    )
    return {"data": result.data or []}


@router.post("/webhooks", status_code=201)
async def create_webhook(
    body: WebhookCreateBody,
    ctx: Annotated[UserContext, Depends(require_role("admin"))],
):
    try:
        await anyio.to_thread.run_sync(assert_public_https_url, body.url)
    except UnsafeUrl as exc:
        raise HTTPException(status_code=400, detail=f"Invalid webhook URL: {exc}")

    db = _service_client()
    signing_secret = secrets.token_hex(32)
    result = (
        db.schema("private")
        .from_("webhooks")
        .insert({
            "organisation_id": ctx.org_id,
            "url": body.url,
            "events": body.events,
            "signing_secret": signing_secret,
        })
        .select("id, url, events, created_at")
        .execute()
    )
    rows = result.data or []
    if not rows:
        raise HTTPException(status_code=500, detail="Failed to create webhook")
    webhook = rows[0]
    record_audit_event(ctx, "webhook.create", "webhook", webhook["id"],
                       after={"url": body.url, "events": body.events})
    webhook["signing_secret"] = signing_secret
    return webhook


@router.delete("/webhooks/{webhook_id}")
async def delete_webhook(
    webhook_id: str,
    ctx: Annotated[UserContext, Depends(require_role("admin"))],
):
    db = _service_client()
    existing = (
        db.schema("private")
        .from_("webhooks")
        .select("id")
        .eq("id", webhook_id)
        .eq("organisation_id", ctx.org_id)
        .maybe_single()
        .execute()
    )
    if not existing.data:
        raise HTTPException(status_code=404, detail="Webhook not found")

    db.schema("private").from_("webhooks").delete().eq("id", webhook_id).execute()
    record_audit_event(ctx, "webhook.delete", "webhook", webhook_id)
    return {"deleted": webhook_id}
