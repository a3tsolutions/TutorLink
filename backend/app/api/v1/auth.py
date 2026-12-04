"""POST /auth/register, POST /auth/login, POST /auth/logout, GET /auth/me."""
import secrets
from ipaddress import ip_address
from typing import Annotated
from uuid import UUID, NAMESPACE_URL, uuid5

from fastapi import APIRouter, BackgroundTasks, Depends, Request, Response

from app.api.deps import Conn, current_user, get_app_settings
from app.core.config import Settings
from app.core.ratelimit import raise_limited
from app.core.mailer import send as send_email
from app.core.security import hash_password_async, read_session_token
from app.repositories import rate_limits
from app.repositories import security_state, users
from app.schemas.auth import EmailInput, LoginInput, MessageResponse, PasswordResetInput, SessionUser, SignUpInput, TokenInput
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
    peer = request.client.host if request.client else None
    settings: Settings = request.app.state.settings
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded and settings.is_trusted_proxy(peer):
        chain = []
        try:
            chain = [str(ip_address(part.strip())) for part in forwarded.split(",")]
        except ValueError:
            return peer or "unknown"
        for candidate in reversed([*chain, peer]):
            if not settings.is_trusted_proxy(candidate):
                return candidate
    return peer or "unknown"


@router.post("/register", status_code=202, response_model=MessageResponse)
async def register(
    payload: SignUpInput, request: Request, background: BackgroundTasks, conn: Conn, settings: SettingsDep
) -> MessageResponse:
    wait = await rate_limits.record_registration_attempt(
        conn,
        secret=settings.session_secret,
        client_ip=_client_ip(request),
        window_seconds=settings.registration_window_seconds,
        maximum=settings.registration_max_attempts_per_ip,
    )
    if wait is not None:
        raise_limited(wait)
    message = "If this email can be registered, the request has been accepted. You can try signing in now."
    user, _ = await auth_service.register(conn, payload)
    if user is None:
        return MessageResponse(message=message)
    if settings.email_configured:
        action_token = secrets.token_urlsafe(32)
        await security_state.create_action_token(conn, token=action_token, user_id=user.user_id, action="verify_email", lifetime_seconds=86400)
        background.add_task(send_email, settings, payload.email, "Verify your TutorLink email", f"Open {settings.app_base_url.rstrip('/')}/verify-email#token={action_token}")
    return MessageResponse(message=message)


@router.post("/login", response_model=SessionUser)
async def login(
    payload: LoginInput, request: Request, response: Response, conn: Conn, settings: SettingsDep
) -> SessionUser:
    user, password_hash = await auth_service.login(
        conn,
        payload,
        client_ip=_client_ip(request),
        settings=settings,
    )
    token = auth_service.issue_session_token(settings, user.user_id, password_hash)
    claims = read_session_token(settings.session_secret, token, settings.session_max_age_seconds)
    assert claims and claims.session_id
    await security_state.ensure_session(conn, session_id=UUID(claims.session_id), token=token,
                                        user_id=user.user_id, max_age_seconds=settings.session_max_age_seconds)
    _set_session_cookie(response, settings, token)
    return user.to_session_user()


@router.post("/verify-email", response_model=MessageResponse)
async def verify_email(payload: TokenInput, conn: Conn) -> MessageResponse:
    async with conn.transaction():
        user_id = await security_state.consume_action_token(conn, token=payload.token, action="verify_email")
        if user_id is not None:
            await conn.execute("UPDATE public.users SET email_verified_at=coalesce(email_verified_at, statement_timestamp()) WHERE user_id=%s", (user_id,))
    return MessageResponse(message="If the link is valid, the email address is verified.")


@router.post("/verification-email", response_model=MessageResponse)
async def resend_verification(user: Annotated[AuthenticatedUser, Depends(current_user)], background: BackgroundTasks, conn: Conn, settings: SettingsDep) -> MessageResponse:
    account = await users.get_user_by_id(conn, user.user_id)
    if settings.email_configured and account and account.get("email_verified_at") is None:
        token = secrets.token_urlsafe(32)
        await security_state.create_action_token(conn, token=token, user_id=account["user_id"], action="verify_email", lifetime_seconds=86400)
        background.add_task(send_email, settings, account["email"], "Verify your TutorLink email", f"Open {settings.app_base_url.rstrip('/')}/verify-email#token={token}")
    return MessageResponse(message="If the account needs verification, an email has been sent.")


@router.post("/password-reset", status_code=202, response_model=MessageResponse)
async def request_password_reset(payload: EmailInput, request: Request, background: BackgroundTasks, conn: Conn, settings: SettingsDep) -> MessageResponse:
    client_ip = _client_ip(request)
    async with conn.transaction():
        waits = []
        for scope, value, maximum in (("password_reset_email", payload.email, settings.password_reset_max_attempts_per_email),
                                      ("password_reset_ip", client_ip, settings.password_reset_max_attempts_per_ip)):
            delay = await rate_limits.record_failure(conn, secret=settings.session_secret, scope=scope, value=value,
                window_seconds=settings.password_reset_window_seconds, maximum=maximum)
            if delay is not None:
                waits.append(delay)
    if waits:
        raise_limited(max(waits))
    user = await users.get_user_by_email(conn, payload.email)
    if settings.email_configured and user:
        token = secrets.token_urlsafe(32)
        await security_state.create_action_token(conn, token=token, user_id=user["user_id"], action="password_reset", lifetime_seconds=1800)
        background.add_task(send_email, settings, payload.email, "Reset your TutorLink password", f"Open {settings.app_base_url.rstrip('/')}/reset-password#token={token}")
    return MessageResponse(message="If an account exists for that address, a password reset email has been sent.")


@router.post("/password-reset/confirm", response_model=MessageResponse)
async def complete_password_reset(payload: PasswordResetInput, conn: Conn) -> MessageResponse:
    if not await security_state.action_token_is_live(conn, token=payload.token, action="password_reset"):
        return MessageResponse(message="If the link is valid, the password has been updated. You can now sign in.")
    password_hash = await hash_password_async(payload.password)
    async with conn.transaction():
        user_id = await security_state.consume_action_token(conn, token=payload.token, action="password_reset")
        if user_id is not None:
            await users.update_password_hash(conn, user_id, password_hash)
            await conn.execute("UPDATE public.users SET email_verified_at=coalesce(email_verified_at, statement_timestamp()) WHERE user_id=%s", (user_id,))
            await security_state.revoke_user_sessions(conn, user_id)
    return MessageResponse(message="If the link is valid, the password has been updated. You can now sign in.")


@router.post("/logout", status_code=204)
async def logout(request: Request, conn: Conn, settings: SettingsDep) -> Response:
    response = Response(status_code=204)
    raw = request.cookies.get(settings.session_cookie_name)
    claims = read_session_token(settings.session_secret, raw, settings.session_max_age_seconds)
    if raw and claims:
        user = await users.get_user_by_id(conn, claims.user_id)
        if user and await auth_service.user_from_session_cookie(conn, settings, raw):
            try:
                sid = UUID(claims.session_id) if claims.session_id else uuid5(NAMESPACE_URL, raw)
                await security_state.revoke_session(conn, session_id=sid, token=raw, user_id=claims.user_id)
            except ValueError:
                pass
    _clear_session_cookie(response, settings)
    return response


@router.get("/me", response_model=SessionUser)
async def me(user: Annotated[AuthenticatedUser, Depends(current_user)]) -> SessionUser:
    return user.to_session_user()
