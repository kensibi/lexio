from fastapi import APIRouter
from app.routes.dashboard import prompts, keys, team, suggestions, webhooks, models, billing, usage

router = APIRouter(prefix="/dashboard", tags=["dashboard"])
router.include_router(prompts.router)
router.include_router(keys.router)
router.include_router(team.router)
router.include_router(suggestions.router)
router.include_router(webhooks.router)
router.include_router(models.router)
router.include_router(billing.router)
router.include_router(usage.router)
