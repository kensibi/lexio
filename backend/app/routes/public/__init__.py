from fastapi import APIRouter
from app.routes.public import early_access

router = APIRouter(prefix="/public", tags=["public"])
router.include_router(early_access.router)
