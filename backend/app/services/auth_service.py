"""Sign-up, login and session lookup.

Identity always comes from the verified session cookie; this module never trusts an id sent by the browser.
"""
from dataclasses import dataclass
from uuid import UUID, NAMESPACE_URL, uuid5
from typing import Any

from psycopg import AsyncConnection
from psycopg.errors import UniqueViolation

from app.core.config import Settings
from app.core.errors import AppError
from app.core.ratelimit import raise_limited
from app.core.security import (
    create_session_token,
    fingerprint_matches,
    hash_password_async,
    password_needs_rehash,
    read_session_token,
    verify_password_async,
)
from app.repositories import security_state
from app.repositories import users
from app.repositories import rate_limits
from app.schemas.auth import LoginInput, SessionUser, SignUpInput

INVALID_LOGIN_MESSAGE = "Incorrect email or password."


@dataclass(frozen=True)
class AuthenticatedUser:
    """The signed-in person, rebuilt from the database on every request. Never serialised as-is."""

    user_id: int
    full_name: str
    role: str
    account_status: str
    parent_profile_id: int | None
    tutor_id: int | None
    preferred_contact_method: str | None

    @property
    def is_active(self) -> bool:
        return self.account_status == "active"

    def to_session_user(self) -> SessionUser:
        return SessionUser(
            user_id=self.user_id,  # type: ignore[arg-type]  # Id converts int to str
            full_name=self.full_name,
            role=self.role,  # type: ignore[arg-type]
            account_status=self.account_status,  # type: ignore[arg-type]
            parent_profile_id=self.parent_profile_id,  # type: ignore[arg-type]
            tutor_id=self.tutor_id,  # type: ignore[arg-type]
            preferred_contact_method=self.preferred_contact_method,  # type: ignore[arg-type]
        )


def _build_user(user: dict[str, Any], profile: dict[str, Any]) -> AuthenticatedUser:
    return AuthenticatedUser(
        user_id=user["user_id"],
        full_name=user["full_name"],
        role=user["role"],
        account_status=user["account_status"],
        parent_profile_id=profile.get("parent_profile_id"),
        tutor_id=profile.get("tutor_id"),
        preferred_contact_method=profile.get("preferred_contact_method"),
    )


async def register(conn: AsyncConnection, payload: SignUpInput) -> tuple[AuthenticatedUser | None, str | None]:
    """Creates the account (and, for a parent, the parent profile) in one transaction.

    A tutor's profile is created later, on the first profile save, because tutor_profiles requires
    qualifications, experience and a teaching mode that sign-up does not collect.
    Returns the new user and their password hash. Duplicate addresses return `(None, None)` so the public endpoint
    can preserve a uniform signup response.
    """
    password_hash = await hash_password_async(payload.password)
    try:
        async with conn.transaction():
            user_id = await users.insert_user(
                conn,
                full_name=payload.full_name,
                email=payload.email,
                phone=payload.phone,
                password_hash=password_hash,
                role=payload.role,
            )
            parent_profile_id = await users.insert_parent_profile(conn, user_id) if payload.role == "parent" else None
    except UniqueViolation:
        # Within this transaction the only unique key a new user can collide on is the email address.
        return None, None
    user = AuthenticatedUser(
        user_id=user_id,
        full_name=payload.full_name,
        role=payload.role,
        account_status="active",
        parent_profile_id=parent_profile_id,
        tutor_id=None,
        preferred_contact_method=None,
    )
    return user, password_hash


async def login(
    conn: AsyncConnection,
    payload: LoginInput,
    *,
    client_ip: str,
    settings: Settings,
) -> tuple[AuthenticatedUser, str]:
    wait = max(
        filter(
            None,
            (
                await rate_limits.retry_after(
                    conn, secret=settings.session_secret, scope="login_email", value=payload.email,
                    maximum=settings.login_max_attempts_per_email, window_seconds=settings.login_window_seconds,
                ),
                await rate_limits.retry_after(
                    conn, secret=settings.session_secret, scope="login_ip", value=client_ip,
                    maximum=settings.login_max_attempts_per_ip, window_seconds=settings.login_window_seconds,
                ),
            ),
        ),
        default=None,
    )
    if wait is not None:
        raise_limited(wait)

    user = await users.get_user_by_email(conn, payload.email)
    stored_hash = user["password_hash"] if user else None
    password_ok = await verify_password_async(stored_hash, payload.password)
    if user is None or not password_ok:
        async with conn.transaction():
            email_wait = await rate_limits.record_failure(
                conn, secret=settings.session_secret, scope="login_email", value=payload.email,
                window_seconds=settings.login_window_seconds, maximum=settings.login_max_attempts_per_email,
            )
            ip_wait = await rate_limits.record_failure(
                conn, secret=settings.session_secret, scope="login_ip", value=client_ip,
                window_seconds=settings.login_window_seconds, maximum=settings.login_max_attempts_per_ip,
            )
        if email_wait is not None or ip_wait is not None:
            raise_limited(max(filter(None, (email_wait, ip_wait))))
        raise AppError(401, "unauthenticated", INVALID_LOGIN_MESSAGE)

    await rate_limits.reset(conn, secret=settings.session_secret, scope="login_email", value=payload.email)
    if password_needs_rehash(user["password_hash"]):
        user_hash = await hash_password_async(payload.password)
        await users.update_password_hash(conn, user["user_id"], user_hash)
        user = {**user, "password_hash": user_hash}
    profile = await users.get_profile_ids(conn, user["user_id"])
    return _build_user(user, profile), user["password_hash"]


async def user_from_session_cookie(
    conn: AsyncConnection, settings: Settings, cookie_value: str | None
) -> AuthenticatedUser | None:
    """Turns the session cookie into the current user, or None for anything that is not a live session."""
    claims = read_session_token(settings.session_secret, cookie_value, settings.session_max_age_seconds)
    if claims is None:
        return None
    user = await users.get_user_by_id(conn, claims.user_id)
    if user is None or not fingerprint_matches(settings.session_secret, user["password_hash"], claims.fingerprint):
        return None
    try:
        sid = UUID(claims.session_id) if claims.session_id else uuid5(NAMESPACE_URL, cookie_value)
    except ValueError:
        return None
    if not await security_state.ensure_session(conn, session_id=sid, token=cookie_value, user_id=user["user_id"], max_age_seconds=settings.session_max_age_seconds):
        return None
    profile = await users.get_profile_ids(conn, user["user_id"])
    return _build_user(user, profile)


def issue_session_token(settings: Settings, user_id: int, password_hash: str) -> str:
    return create_session_token(settings.session_secret, user_id, password_hash)
