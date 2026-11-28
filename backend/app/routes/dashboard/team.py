"""Dashboard routes: team management."""
from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from supabase import create_client

from app.config import get_settings
from app.auth.dependencies import _service_client, _user_client, get_user_context, require_role
from app.models.auth import UserContext
from app.services.audit import record_audit_event

router = APIRouter()


class InviteBody(BaseModel):
    email: str
    role: str = "member"


class UpdateRoleBody(BaseModel):
    role: str


@router.get("/team")
async def list_team(
    ctx: Annotated[UserContext, Depends(require_role("owner", "admin"))],
):
    db = _service_client()
    result = (
        db.schema("private")
        .from_("users")
        .select("id, email, role, created_at, deleted_at")
        .eq("organisation_id", ctx.org_id)
        .is_("deleted_at", "null")
        .execute()
    )
    return {"data": result.data or []}


@router.post("/team/invite")
async def invite_member(
    body: InviteBody,
    ctx: Annotated[UserContext, Depends(require_role("owner", "admin"))],
):
    s = get_settings()
    admin_client = create_client(s.SUPABASE_URL, s.SUPABASE_SERVICE_ROLE_KEY)
    try:
        resp = admin_client.auth.admin.invite_user_by_email(
            body.email,
            options={"data": {"invited_to_org": ctx.org_id, "invited_role": body.role}},
        )
        if hasattr(resp, "error") and resp.error:
            raise HTTPException(status_code=500, detail=str(resp.error))
    except Exception as e:
        msg = str(e).lower()
        if "already been registered" in msg or "already registered" in msg:
            raise HTTPException(status_code=409, detail="A user with this email is already registered")
        raise HTTPException(status_code=500, detail=str(e))
    record_audit_event(ctx, "team.member_invite", "user", None,
                       after={"email": body.email, "role": body.role})
    return {"invited": True, "email": body.email}


@router.put("/team/{user_id}/role")
async def update_member_role(
    user_id: str,
    body: UpdateRoleBody,
    ctx: Annotated[UserContext, Depends(require_role("owner", "admin"))],
):
    db = _user_client(ctx.jwt_token)
    result = db.schema("api").rpc("update_member_role", {
        "p_user_id": user_id,
        "p_role": body.role,
    }).execute()
    record_audit_event(ctx, "team.member_update", "user", user_id, after={"role": body.role})
    return {"updated": True}


@router.delete("/team/{user_id}")
async def remove_member(
    user_id: str,
    ctx: Annotated[UserContext, Depends(require_role("owner", "admin"))],
):
    db = _user_client(ctx.jwt_token)
    db.schema("api").rpc("remove_member", {"p_user_id": user_id}).execute()
    record_audit_event(ctx, "team.member_remove", "user", user_id)
    return {"removed": True}
