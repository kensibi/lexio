from __future__ import annotations

import httpx
from jose import jwt, JWTError
from fastapi import HTTPException

from app.config import Settings

_jwks_cache: dict | None = None


def _get_jwks(jwks_url: str) -> dict:
    global _jwks_cache
    if _jwks_cache is None:
        resp = httpx.get(jwks_url, timeout=10)
        resp.raise_for_status()
        _jwks_cache = resp.json()
    return _jwks_cache


def verify_jwt(token: str, settings: Settings) -> dict:
    try:
        if settings.SUPABASE_JWKS_URL:
            jwks = _get_jwks(settings.SUPABASE_JWKS_URL)
            payload = jwt.decode(
                token,
                jwks,
                algorithms=["ES256"],
                options={"verify_aud": False},
            )
        else:
            payload = jwt.decode(
                token,
                settings.SUPABASE_JWT_SECRET,
                algorithms=["HS256"],
                options={"verify_aud": False},
            )

        user_id = payload.get("sub")
        app_metadata = payload.get("app_metadata", {})
        org_id = app_metadata.get("organisation_id")
        role = app_metadata.get("org_role", "member")

        if not user_id or not org_id:
            raise HTTPException(status_code=401, detail="Invalid token")

        return {"user_id": user_id, "org_id": org_id, "role": role}
    except JWTError:
        raise HTTPException(status_code=401, detail="Invalid token")
