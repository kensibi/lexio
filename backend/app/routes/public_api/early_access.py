"""Public route: early access registration (no auth required)."""
from __future__ import annotations

from fastapi import APIRouter
from fastapi.responses import JSONResponse
import re

from pydantic import BaseModel, field_validator

from app.auth.dependencies import _service_client

router = APIRouter()


class EarlyAccessBody(BaseModel):
    email: str
    name: str
    company: str | None = None
    use_case: str | None = None

    @field_validator("email")
    @classmethod
    def validate_email(cls, v: str) -> str:
        if not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", v):
            raise ValueError("Invalid email address")
        return v.lower().strip()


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
