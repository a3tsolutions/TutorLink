from fastapi import APIRouter, Depends

from app.api.deps import verify_origin
from app.api.v1.admin import router as admin_router
from app.api.v1.auth import router as auth_router
from app.api.v1.discovery import router as discovery_router
from app.api.v1.enquiries import router as enquiries_router
from app.api.v1.health import router as health_router
from app.api.v1.lessons import router as lessons_router
from app.api.v1.parent import router as parent_router
from app.api.v1.reference import router as reference_router
from app.api.v1.tutor import router as tutor_router

api_router = APIRouter()
# Infrastructure route, no /v1 prefix: platforms and uptime checks call it.
api_router.include_router(health_router)

# Everything the frontend calls lives under /v1 (set VITE_API_BASE_URL to <api>/v1).
v1_router = APIRouter(prefix="/v1", dependencies=[Depends(verify_origin)])
v1_router.include_router(auth_router)
v1_router.include_router(reference_router)
v1_router.include_router(discovery_router)
v1_router.include_router(parent_router)
v1_router.include_router(enquiries_router)
v1_router.include_router(lessons_router)
v1_router.include_router(tutor_router)
v1_router.include_router(admin_router)
api_router.include_router(v1_router)
