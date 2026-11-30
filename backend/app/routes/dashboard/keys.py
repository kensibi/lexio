"""Dashboard routes: API key and provider key management."""
from __future__ import annotations

import hashlib
import os
import secrets
import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel

from app.auth.dependencies import _service_client, _user_client, get_user_context, require_role
from app.middleware.rate_limit import mark_key_revoked
from app.models.auth import UserContext
from app.services.audit import record_audit_event

router = APIRouter()

SUPPORTED_PROVIDERS = {"anthropic", "openai", "google", "deepseek", "groq"}


VALID_SCOPES = frozenset({"read", "write", "admin", "promote"})


class GenerateKeyBody(BaseModel):
    name: str
    scopes: list[str]
    # Optional: restrict a promote-only key to these prompts (see _validated_allowlist).
    allowed_prompt_ids: list[str] | None = None


def _validated_allowlist(db, org_id: str, body: GenerateKeyBody) -> list[str] | None:
    """Return the de-duplicated allowlist, or None for "whole org".

    The allowlist is enforced on promotion routes only, so it is accepted only on
    keys whose write-capable powers cannot reach other prompts: it requires the
    `promote` scope and forbids `write` and `admin`. Every id must be a live
    prompt of the caller's org.
    """
    if body.allowed_prompt_ids is None:
        return None
    ids = list(dict.fromkeys(body.allowed_prompt_ids))
    if not ids:
        raise HTTPException(status_code=400, detail="allowed_prompt_ids must not be empty")
    scopes = set(body.scopes)
    if "promote" not in scopes or scopes & {"write", "admin"}:
        raise HTTPException(
            status_code=400,
            detail="allowed_prompt_ids requires the promote scope and cannot be combined with write or admin",
        )
    try:
        ids = [str(uuid.UUID(i)) for i in ids]
    except ValueError:
        raise HTTPException(status_code=400, detail="allowed_prompt_ids must be prompt ids (UUIDs)")
    found = (
        db.schema("private")
        .from_("prompts")
        .select("id")
        .eq("organisation_id", org_id)
        .is_("deleted_at", "null")
        .in_("id", ids)
        .execute()
        .data
        or []
    )
    if {str(r["id"]) for r in found} != set(ids):
        raise HTTPException(status_code=400, detail="allowed_prompt_ids contains unknown prompts")
    return ids


class ProviderKeyBody(BaseModel):
    provider: str
    plaintext_key: str


class DeleteProviderKeyBody(BaseModel):
    provider: str


@router.get("/keys")
async def list_keys(
    ctx: Annotated[UserContext, Depends(get_user_context)],
):
    db = _service_client()
    result = (
        db.schema("private")
        .from_("api_keys")
        .select("id, name, key_prefix, scopes, allowed_prompt_ids, created_at, revoked_at")
        .eq("organisation_id", ctx.org_id)
        .is_("revoked_at", "null")
        .is_("byok_provider", "null")
        .execute()
    )
    return {"data": result.data or []}


@router.post("/keys", status_code=201)
async def generate_api_key(
    body: GenerateKeyBody,
    ctx: Annotated[UserContext, Depends(require_role("owner", "admin"))],
):
    if not body.name or not body.scopes:
        raise HTTPException(status_code=400, detail="name and scopes are required")
    unknown_scopes = set(body.scopes) - VALID_SCOPES
    if unknown_scopes:
        raise HTTPException(status_code=400, detail=f"unknown scopes: {sorted(unknown_scopes)}")

    db = _service_client()
    allowed_prompt_ids = _validated_allowlist(db, ctx.org_id, body)

    raw_bytes = os.urandom(32)
    raw_key = "lx_live_" + raw_bytes.hex()
    prefix = raw_key[:16] + "_"
    key_hash = hashlib.sha256(raw_key.encode()).hexdigest()

    vault_result = db.rpc("lx_store_key_hash", {
        "p_name": f"lx_key_{prefix}",
        "p_hash": key_hash,
    }).execute()
    vault_id = vault_result.data
    if not vault_id:
        raise HTTPException(status_code=500, detail="Failed to store key hash in vault")

    user_result = (
        db.schema("private")
        .from_("users")
        .select("id")
        .eq("supabase_auth_id", ctx.user_id)
        .execute()
    )
    internal_user = user_result.data[0] if user_result.data else None

    record = {
        "organisation_id": ctx.org_id,
        "created_by": internal_user["id"] if internal_user else None,
        "name": body.name,
        "key_prefix": prefix,
        "key_hash": None,
        "key_vault_id": vault_id,
        "scopes": body.scopes,
        "allowed_prompt_ids": allowed_prompt_ids,
    }
    insert_result = (
        db.schema("private")
        .from_("api_keys")
        .insert(record)
        .select("id, name, key_prefix, scopes, allowed_prompt_ids, created_at")
        .execute()
    )
    data = insert_result.data[0] if insert_result.data else None
    if not data:
        raise HTTPException(status_code=500, detail="Failed to create API key")

    record_audit_event(ctx, "api_key.create", "api_key", data["id"],
                       after={"name": body.name, "key_prefix": prefix, "scopes": body.scopes,
                              "allowed_prompt_ids": allowed_prompt_ids})
    return {**data, "raw_key": raw_key}


@router.delete("/keys/{key_id}")
async def revoke_key(
    key_id: str,
    request: Request,
    ctx: Annotated[UserContext, Depends(require_role("owner", "admin"))],
):
    db = _service_client()
    key_result = (
        db.schema("private")
        .from_("api_keys")
        .select("key_vault_id")
        .eq("id", key_id)
        .eq("organisation_id", ctx.org_id)
        .maybe_single()
        .execute()
    )
    vault_id = (key_result.data or {}).get("key_vault_id")

    user_db = _user_client(ctx.jwt_token)
    # Not best-effort: a failure here must surface as a 5xx, never a silent 200.
    user_db.schema("api").rpc("revoke_api_key", {"p_key_id": key_id}).execute()

    if vault_id:
        try:
            db.rpc("lx_delete_key_hash", {"p_id": vault_id}).execute()
        except Exception:
            pass

    # Stop the rate limiter attributing this key's 429s from its cache (never raises).
    await mark_key_revoked(request.app, key_id)

    record_audit_event(ctx, "api_key.revoke", "api_key", key_id)
    return {"revoked": True}


@router.get("/provider-keys")
async def list_provider_keys(
    ctx: Annotated[UserContext, Depends(require_role("owner", "admin"))],
):
    db = _service_client()
    result = (
        db.schema("private")
        .from_("api_keys")
        .select("byok_provider, created_at")
        .eq("organisation_id", ctx.org_id)
        .not_.is_("byok_provider", "null")
        .like("name", "__byok__%")
        .is_("revoked_at", "null")
        .execute()
    )
    credentials = [
        {"provider": r["byok_provider"], "created_at": r["created_at"]}
        for r in (result.data or [])
    ]
    return {"credentials": credentials}


@router.post("/provider-keys", status_code=201)
async def register_provider_key(
    body: ProviderKeyBody,
    ctx: Annotated[UserContext, Depends(require_role("owner", "admin"))],
):
    if body.provider not in SUPPORTED_PROVIDERS:
        raise HTTPException(status_code=400, detail=f"Unsupported provider. Must be one of: {', '.join(SUPPORTED_PROVIDERS)}")
    if not body.plaintext_key or not body.plaintext_key.strip():
        raise HTTPException(status_code=400, detail="plaintext_key is required")

    db = _service_client()

    user_result = (
        db.schema("private")
        .from_("users")
        .select("id")
        .eq("supabase_auth_id", ctx.user_id)
        .single()
        .execute()
    )
    internal_user = user_result.data
    if not internal_user:
        raise HTTPException(status_code=500, detail="User record not found")

    # Check existing
    existing_result = (
        db.schema("private")
        .from_("api_keys")
        .select("id, byok_vault_secret_id")
        .eq("organisation_id", ctx.org_id)
        .eq("byok_provider", body.provider)
        .like("name", "__byok__%")
        .is_("revoked_at", "null")
        .maybe_single()
        .execute()
    )
    existing = existing_result.data if existing_result else None

    if existing:
        db.rpc("byok_update_secret", {
            "p_id": existing["byok_vault_secret_id"],
            "p_secret": body.plaintext_key.strip(),
        }).execute()
    else:
        secret_name = f"byok_{ctx.org_id}_{body.provider}"
        try:
            vault_result = db.rpc("byok_store_secret", {
                "p_name": secret_name,
                "p_secret": body.plaintext_key.strip(),
            }).execute()
            vault_id = vault_result.data
        except Exception as e:
            if "23505" in str(e) or "secrets_name_idx" in str(e):
                # Orphan vault secret from a prior failed insert — find and update it
                find_result = db.schema("private").rpc("byok_find_secret_id", {"p_name": secret_name}).execute()
                vault_id = find_result.data
                if not vault_id:
                    raise HTTPException(status_code=500, detail="Vault conflict and could not recover orphan secret")
                db.rpc("byok_update_secret", {"p_id": vault_id, "p_secret": body.plaintext_key.strip()}).execute()
            else:
                raise
        unique_hash = secrets.token_hex(32)
        (
            db.schema("private")
            .from_("api_keys")
            .insert({
                "organisation_id": ctx.org_id,
                "created_by": internal_user["id"],
                "name": f"__byok__{body.provider}",
                "key_prefix": "",
                "key_hash": unique_hash,
                "scopes": [],
                "byok_provider": body.provider,
                "byok_vault_secret_id": vault_id,
            })
            .execute()
        )

    record_audit_event(ctx, "provider_key.register", "provider_key", None,
                       after={"provider": body.provider, "updated_existing": bool(existing)})
    return {"provider": body.provider, "registered": True}


@router.delete("/provider-keys/{provider}")
async def revoke_provider_key(
    provider: str,
    ctx: Annotated[UserContext, Depends(require_role("owner", "admin"))],
):
    db = _service_client()

    existing_result = (
        db.schema("private")
        .from_("api_keys")
        .select("id, byok_vault_secret_id")
        .eq("organisation_id", ctx.org_id)
        .eq("byok_provider", provider)
        .like("name", "__byok__%")
        .is_("revoked_at", "null")
        .maybe_single()
        .execute()
    )
    existing = existing_result.data
    if existing and existing.get("byok_vault_secret_id"):
        db.rpc("byok_delete_secret", {"p_id": existing["byok_vault_secret_id"]}).execute()

    from datetime import datetime, timezone
    (
        db.schema("private")
        .from_("api_keys")
        .update({"revoked_at": datetime.now(timezone.utc).isoformat(), "byok_vault_secret_id": None})
        .eq("organisation_id", ctx.org_id)
        .eq("byok_provider", provider)
        .like("name", "__byok__%")
        .execute()
    )
    record_audit_event(ctx, "provider_key.revoke", "provider_key",
                       existing["id"] if existing else None,
                       after={"provider": provider})
    return {"provider": provider, "revoked": True}
