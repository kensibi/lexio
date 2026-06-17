"""Dashboard routes: available models."""
from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends

from app.auth.dependencies import _service_client, get_user_context
from app.models.auth import UserContext

router = APIRouter()


@router.get("/models")
def list_models(ctx: Annotated[UserContext, Depends(get_user_context)]):
    db = _service_client()
    result = (
        db.schema("private")
        .from_("model_configurations")
        .select(
            "model_id, provider, display_name, input_cost_per_1k, output_cost_per_1k,"
            " context_window, max_output_tokens, supports_system_prompt"
        )
        .eq("is_active", True)
        .order("provider")
        .order("display_name")
        .execute()
    )
    return {"data": result.data or []}
