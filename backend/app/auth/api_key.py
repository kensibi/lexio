import hashlib
from fastapi import HTTPException

from app.models.auth import ApiKeyContext


async def resolve_api_key(raw_key: str, supabase_service) -> ApiKeyContext:
    hash_hex = hashlib.sha256(raw_key.encode()).hexdigest()
    prefix = raw_key[:16] + "_"

    try:
        response = (
            supabase_service
            .schema("private")
            .table("api_keys")
            .select("id, organisation_id, scopes, revoked_at, key_vault_id, key_hash, name")
            .eq("key_prefix", prefix)
            .not_.like("name", "__byok__%")
            .is_("revoked_at", "null")
            .maybe_single()
            .execute()
        )
        data = response.data if response else None
    except Exception:
        raise HTTPException(status_code=401, detail="Invalid API key")

    if not data:
        raise HTTPException(status_code=401, detail="Invalid API key")

    # Verify hash — vault for new keys, legacy key_hash for pre-vault keys
    vault_id = data.get("key_vault_id")
    legacy_hash = data.get("key_hash")
    if vault_id:
        try:
            vault_resp = supabase_service.rpc("lx_get_key_hash", {"p_id": vault_id}).execute()
            stored_hash = vault_resp.data
        except Exception:
            raise HTTPException(status_code=401, detail="Invalid API key")
        if stored_hash != hash_hex:
            raise HTTPException(status_code=401, detail="Invalid API key")
    elif legacy_hash:
        if legacy_hash != hash_hex:
            raise HTTPException(status_code=401, detail="Invalid API key")
    else:
        raise HTTPException(status_code=401, detail="Invalid API key")

    # Fire-and-forget last_used_at update
    try:
        supabase_service.schema("private").table("api_keys").update(
            {"last_used_at": "now()"}
        ).eq("id", data["id"]).execute()
    except Exception:
        pass

    return ApiKeyContext(
        org_id=data["organisation_id"],
        api_key_id=data["id"],
        scopes=data.get("scopes") or [],
    )
