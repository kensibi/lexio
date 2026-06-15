from fastapi import APIRouter
from app.routes.sdk import prompts, comparisons, quotas, tests

router = APIRouter(prefix="/sdk", tags=["sdk"])
router.include_router(prompts.router)
router.include_router(comparisons.router)
router.include_router(quotas.router)
router.include_router(tests.router)
