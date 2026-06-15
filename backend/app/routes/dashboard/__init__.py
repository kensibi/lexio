from fastapi import APIRouter
from app.routes.dashboard import prompts, keys, team, billing, suggestions, webhooks

router = APIRouter(prefix="/dashboard", tags=["dashboard"])
router.include_router(prompts.router)
router.include_router(keys.router)
router.include_router(team.router)
router.include_router(billing.router)
router.include_router(suggestions.router)
router.include_router(webhooks.router)
