"""POST /auth/register, POST /auth/login, POST /auth/logout, GET /auth/me."""
from typing import Annotated

from fastapi import APIRouter, Depends, Request, Response

from app.api.deps import Conn, current_user, get_app_settings
from app.core.config import Settings
from app.schemas.auth import LoginInput, SessionUser, SignUpInput
from app.services import auth_service
from app.services.auth_service import AuthenticatedUser

router = APIRouter(prefix="/auth", tags=["auth"])

SettingsDep = Annotated[Settings, Depends(get_app_settings)]


def _set_session_cookie(response: Response, settings: Settings, token: str) -> None:
    response.set_cookie(
        key=settings.session_cookie_name,
        value=token,
        max_age=settings.session_max_age_seconds,
        path="/",
        secure=settings.cookie_secure,
        httponly=True,
        samesite=settings.cookie_samesite,
    )


def _clear_session_cookie(response: Response, settings: Settings) -> None:
    response.delete_cookie(
        key=settings.session_cookie_name,
        path="/",
        secure=settings.cookie_secure,
        httponly=True,
        samesite=settings.cookie_samesite,
    )


def _client_ip(request: Request) -> str:
    # Behind Render, run uvicorn with --proxy-headers so request.client reflects X-Forwarded-For.
    return request.client.host if request.client else "unknown"


@router.post("/register", status_code=201, response_model=SessionUser)
async def register(payload: SignUpInput, response: Response, conn: Conn, settings: SettingsDep) -> SessionUser:
    user, password_hash = await auth_service.register(conn, payload)
    _set_session_cookie(response, settings, auth_service.issue_session_token(settings, user.user_id, password_hash))
    return user.to_session_user()


@router.post("/login", response_model=SessionUser)
async def login(
    payload: LoginInput, request: Request, response: Response, conn: Conn, settings: SettingsDep
) -> SessionUser:
    user, password_hash = await auth_service.login(
        conn,
        payload,
        client_ip=_client_ip(request),
        by_email=request.app.state.login_throttle_by_email,
        by_ip=request.app.state.login_throttle_by_ip,
    )
    _set_session_cookie(response, settings, auth_service.issue_session_token(settings, user.user_id, password_hash))
    return user.to_session_user()


@router.post("/logout", status_code=204)
async def logout(settings: SettingsDep) -> Response:
    # Safe to call with or without a session. It only clears this browser's cookie (see README).
    response = Response(status_code=204)
    _clear_session_cookie(response, settings)
    return response


@router.get("/me", response_model=SessionUser)
async def me(user: Annotated[AuthenticatedUser, Depends(current_user)]) -> SessionUser:
    return user.to_session_user()
