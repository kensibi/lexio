"""Public route: early access registration (no auth required)."""
from __future__ import annotations

from fastapi import APIRouter
from fastapi.responses import JSONResponse
from pydantic import BaseModel, EmailStr

from app.auth.dependencies import _service_client

router = APIRouter()


class EarlyAccessBody(BaseModel):
    email: EmailStr
    name: str
    company: str | None = None
    use_case: str | None = None


@router.post("/early-access")
async def register_early_access(body: EarlyAccessBody):
    db = _service_client()
    try:
        db.schema("private").from_("early_access_signups").insert({
            "email": str(body.email),
            "name": body.name,
            "company": body.company,
            "use_case": body.use_case,
        }).execute()
        return JSONResponse(status_code=201, content={"status": "registered"})
    except Exception as e:
        err = str(e)
        if "unique" in err.lower() or "duplicate" in err.lower() or "23505" in err:
            return JSONResponse(status_code=200, content={"status": "already_registered"})
        raise
