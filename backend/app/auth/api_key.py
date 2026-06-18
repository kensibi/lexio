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
            .select("id,organisation_id,scopes,revoked_at")
            .eq("key_prefix", prefix)
            .eq("key_hash", hash_hex)
            .single()
            .execute()
        )
        data = response.data if response else None
    except Exception:
        raise HTTPException(status_code=401, detail="Invalid API key")
    if not data:
        raise HTTPException(status_code=401, detail="Invalid API key")
    if data.get("revoked_at"):
        raise HTTPException(status_code=401, detail="API key revoked")

    # Fire-and-forget last_used_at update (best-effort, sync)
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
