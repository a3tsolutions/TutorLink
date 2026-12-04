"""Request guards. This is the security boundary: identity comes from the session cookie only."""
from collections.abc import Callable
from typing import Annotated

from fastapi import Depends, Request
from psycopg import AsyncConnection

from app.core.config import Settings
from app.core.errors import AppError
from app.core.storage import DocumentStorage, ProfilePhotoStorage
from app.db.connection import get_conn, get_public_conn
from app.services.auth_service import AuthenticatedUser, user_from_session_cookie

_UNSAFE_METHODS = {"POST", "PUT", "PATCH", "DELETE"}

Conn = Annotated[AsyncConnection, Depends(get_conn)]
PublicConn = Annotated[AsyncConnection, Depends(get_public_conn)]


def get_app_settings(request: Request) -> Settings:
    return request.app.state.settings


def get_storage(request: Request) -> DocumentStorage:
    return request.app.state.storage


Storage = Annotated[DocumentStorage, Depends(get_storage)]


def get_profile_photo_storage(request: Request) -> ProfilePhotoStorage:
    return request.app.state.profile_photo_storage


ProfilePhotos = Annotated[ProfilePhotoStorage, Depends(get_profile_photo_storage)]


async def verify_origin(request: Request) -> None:
    """CSRF defence for cookie auth: a browser write must come from one of our own origins.

    Browsers always send Origin on cross-site writes. Requests with no Origin (curl, server-to-server,
    tests) are not browser CSRF and are allowed; the session cookie still has to be present and valid.
    """
    if request.method not in _UNSAFE_METHODS:
        return
    origin = request.headers.get("origin")
    if origin is not None and origin not in request.app.state.settings.allowed_origins:
        raise AppError(403, "forbidden", "This request came from an origin that is not allowed.")


async def optional_user(request: Request, conn: Conn) -> AuthenticatedUser | None:
    settings: Settings = request.app.state.settings
    return await user_from_session_cookie(conn, settings, request.cookies.get(settings.session_cookie_name))


async def current_user(user: Annotated[AuthenticatedUser | None, Depends(optional_user)]) -> AuthenticatedUser:
    if user is None:
        raise AppError(401, "unauthenticated", "Authentication is required.")
    return user


def require_role(*roles: str, write: bool = False) -> Callable[..., AuthenticatedUser]:
    """Dependency factory: the caller must be signed in with one of `roles`.

    Use `write=True` on endpoints that change data: a suspended account may still read and log out,
    but every write is refused.
    """

    async def dependency(user: Annotated[AuthenticatedUser, Depends(current_user)]) -> AuthenticatedUser:
        if user.role not in roles:
            raise AppError(403, "forbidden", "You do not have permission to do that.")
        if write and not user.is_active:
            raise AppError(403, "forbidden", "Your account is suspended, so you cannot make changes.")
        return user

    return dependency
