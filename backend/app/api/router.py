from fastapi import APIRouter, Depends

from app.api.deps import verify_origin
from app.api.v1.auth import router as auth_router
from app.api.v1.health import router as health_router

api_router = APIRouter()
# Infrastructure route, no /v1 prefix: platforms and uptime checks call it.
api_router.include_router(health_router)

# Everything the frontend calls lives under /v1 (set VITE_API_BASE_URL to <api>/v1).
v1_router = APIRouter(prefix="/v1", dependencies=[Depends(verify_origin)])
v1_router.include_router(auth_router)
api_router.include_router(v1_router)
