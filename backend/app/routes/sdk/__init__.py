from fastapi import APIRouter
from app.routes.sdk import prompts, comparisons, quotas, tests, manage, analytics, trace, promotions

router = APIRouter(prefix="/sdk", tags=["sdk"])
router.include_router(prompts.router)
router.include_router(comparisons.router)
router.include_router(quotas.router)
router.include_router(tests.router)
router.include_router(manage.router)
router.include_router(analytics.router)
router.include_router(trace.router)
router.include_router(promotions.router)
