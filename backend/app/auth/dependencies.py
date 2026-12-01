from typing import Annotated, Union
from fastapi import Depends, HTTPException, Header, Request

from app.config import Settings, get_settings
from app.models.auth import UserContext, ApiKeyContext
from app.auth.jwt import verify_jwt
from app.auth.api_key import resolve_api_key
from app.db.client import get_service_client
from app.tracing import set_actor


def _service_client():
    """Return a Supabase service-role client."""
    from supabase import create_client
    s = get_settings()
    return create_client(s.SUPABASE_URL, s.SUPABASE_SERVICE_ROLE_KEY)


def _user_client(jwt_token: str):
    """Return a Supabase client authenticated as the user."""
    from supabase import create_client
    s = get_settings()
    client = create_client(s.SUPABASE_URL, s.SUPABASE_PUBLISHABLE_KEY)
    client.postgrest.auth(jwt_token)
    return client

ROLE_RANKS = {"owner": 4, "admin": 3, "member": 2, "viewer": 1}


def _user_context_from_claims(token: str, claims: dict) -> UserContext:
    """Build the UserContext and record the caller on the current trace."""
    ctx = UserContext(
        user_id=claims["user_id"],
        org_id=claims["org_id"],
        role=claims["role"],
        jwt_token=token,
    )
    set_actor(org_id=ctx.org_id, actor_type="user", actor_id=ctx.user_id)
    return ctx


def get_user_context(
    request: Request,
    settings: Annotated[Settings, Depends(get_settings)],
) -> UserContext:
    auth_header = request.headers.get("Authorization", "")
    token = auth_header.removeprefix("Bearer ").strip()
    if not token:
        raise HTTPException(status_code=401, detail="Missing authorization header")
    claims = verify_jwt(token, settings)
    return _user_context_from_claims(token, claims)


async def get_api_key_context(
    request: Request,
    settings: Annotated[Settings, Depends(get_settings)],
) -> ApiKeyContext:
    raw_key = request.headers.get("x-api-key")
    if not raw_key:
        auth_header = request.headers.get("Authorization", "")
        raw_key = auth_header.removeprefix("Bearer ").strip()
    if not raw_key:
        raise HTTPException(status_code=401, detail="Missing API key")
    service = get_service_client(settings)
    return await resolve_api_key(raw_key, service)


async def get_any_context(
    x_api_key: Annotated[str | None, Header(alias="x-api-key")] = None,
    authorization: Annotated[str | None, Header(alias="authorization")] = None,
) -> Union[UserContext, ApiKeyContext]:
    """Try API key first, fall back to JWT."""
    if x_api_key:
        from fastapi import Request as _Req
        # Build a minimal mock to reuse resolve_api_key
        settings = get_settings()
        service = get_service_client(settings)
        return await resolve_api_key(x_api_key, service)
    if authorization and authorization.startswith("Bearer "):
        settings = get_settings()
        token = authorization.removeprefix("Bearer ").strip()
        claims = verify_jwt(token, settings)
        return _user_context_from_claims(token, claims)
    raise HTTPException(status_code=401, detail="Missing credentials")


async def get_unrestricted_context(
    ctx: Annotated[Union[UserContext, ApiKeyContext], Depends(get_any_context)],
) -> Union[UserContext, ApiKeyContext]:
    """Like ``get_any_context``, but refuses an API key restricted to specific prompts.

    A restricted key (``allowed_prompt_ids``) exists so a CI pipeline can promote its own prompts
    and nothing else. Routes that expose or change org-wide data (other prompts' versions,
    comparisons and their outputs, test runs, analytics, traces) use this dependency so such a
    key can never reach another prompt through them. Prompt reads and promotion apply the
    allowlist themselves.
    """
    if isinstance(ctx, ApiKeyContext) and ctx.prompt_ids is not None:
        raise HTTPException(status_code=403, detail="This API key is restricted to specific prompts")
    return ctx


def require_write_access(ctx: Union[UserContext, ApiKeyContext]) -> None:
    """Refuse callers that may not change data: a user below member, or an API key without `write`."""
    if isinstance(ctx, ApiKeyContext):
        if "write" not in ctx.scopes:
            raise HTTPException(status_code=403, detail="API key missing write scope")
    elif ROLE_RANKS.get(ctx.role, 0) < ROLE_RANKS["member"]:
        raise HTTPException(status_code=403, detail="Insufficient role")


def require_role(*roles: str):
    """Accept one role (minimum_role) or multiple allowed roles."""
    def dependency(user: Annotated[UserContext, Depends(get_user_context)]) -> UserContext:
        if len(roles) == 1:
            # Single arg: treat as minimum role rank
            min_rank = ROLE_RANKS.get(roles[0], 0)
            user_rank = ROLE_RANKS.get(user.role, 0)
            if user_rank < min_rank:
                raise HTTPException(status_code=403, detail="Insufficient role")
        else:
            # Multiple args: user must have one of the listed roles
            if user.role not in roles:
                raise HTTPException(status_code=403, detail="Insufficient role")
        return user
    return dependency
