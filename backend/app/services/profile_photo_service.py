"""Validated tutor profile photo storage and database reference updates."""
import asyncio
import io
import logging
import re
import secrets
import warnings

from PIL import Image
from psycopg import AsyncConnection

from app.core.errors import AppError
from app.core.storage import ProfilePhotoStorage, StorageError, StorageNotConfiguredError
from app.repositories import tutor_profiles
from app.services.auth_service import AuthenticatedUser

logger = logging.getLogger(__name__)
_PHOTO_CLEANUP_TIMEOUT_SECONDS = 3
_PHOTO_NAME = re.compile(r"[0-9a-f]{32}\.(?:jpg|png)\Z")
_PHOTO_TYPES = {"JPEG": ("jpg", "image/jpeg"), "PNG": ("png", "image/png")}


def _file_error(message: str) -> AppError:
    return AppError(422, "validation", message, {"file": message})


def _photo_kind(data: bytes) -> tuple[str, str]:
    if not data:
        raise _file_error("Choose a non-empty JPEG or PNG image.")
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(data)) as image:
                kind = _PHOTO_TYPES.get(image.format or "")
                if kind is None or image.width * image.height > 40_000_000:
                    raise ValueError("unsupported image")
                image.verify()
            with Image.open(io.BytesIO(data)) as image:
                image.load()
                if _PHOTO_TYPES.get(image.format or "") != kind:
                    raise ValueError("image format changed")
    except Exception as exc:
        raise _file_error("Upload a valid JPEG or PNG image.") from exc
    return kind


def _owned_photo_key(storage: ProfilePhotoStorage, photo_url: str | None, tutor_id: int) -> str | None:
    if not photo_url:
        return None
    try:
        prefix = storage.public_url(f"profiles/{tutor_id}/")
    except StorageNotConfiguredError:
        return None
    if not photo_url.startswith(prefix):
        return None  # Legacy/external URLs are never deleted.
    name = photo_url[len(prefix):]
    if not _PHOTO_NAME.fullmatch(name):
        return None
    return f"profiles/{tutor_id}/{name}"


async def _discard(storage: ProfilePhotoStorage, key: str) -> None:
    try:
        await asyncio.wait_for(storage.delete(key), timeout=_PHOTO_CLEANUP_TIMEOUT_SECONDS)
    except BaseException:
        logger.warning("Could not clean up an unreferenced profile photo")


async def _cleanup_old(storage: ProfilePhotoStorage, photo_url: str | None, tutor_id: int) -> bool:
    try:
        key = _owned_photo_key(storage, photo_url, tutor_id)
        if key:
            await asyncio.wait_for(storage.delete(key), timeout=_PHOTO_CLEANUP_TIMEOUT_SECONDS)
        return False
    except BaseException:
        logger.warning("Profile photo changed but the previous stored object could not be removed")
        return True


def _storage_error(exc: StorageError, *, deleting: bool = False) -> AppError:
    if isinstance(exc, StorageNotConfiguredError):
        return AppError(503, "storage_unavailable", "Profile photo storage is not configured.")
    message = "The photo was removed, but its stored file could not be deleted." if deleting else "The photo could not be stored. Please try again."
    return AppError(502, "storage_unavailable", message)


async def upload_profile_photo(
    conn: AsyncConnection, storage: ProfilePhotoStorage, user: AuthenticatedUser, *, data: bytes, max_bytes: int
) -> dict[str, str | bool]:
    tutor_id = user.tutor_id
    if tutor_id is None:
        raise AppError(404, "not_found", "Save your tutor profile before adding a photo.")
    if len(data) > max_bytes:
        raise _file_error(f"Choose an image no larger than {max_bytes // 1_000_000} MB.")
    extension, content_type = _photo_kind(data)
    key = f"profiles/{tutor_id}/{secrets.token_hex(16)}.{extension}"
    put_attempted = False
    database_update_returned = False
    try:
        async with conn.transaction():
            try:
                previous = await tutor_profiles.lock_profile_photo_url(conn, tutor_id)
            except LookupError as exc:
                raise AppError(404, "not_found", "Save your tutor profile before adding a photo.") from exc
            put_attempted = True
            await storage.put(key, data, content_type)
            photo_url = storage.public_url(key)
            if not await tutor_profiles.set_profile_photo_url(conn, tutor_id, photo_url):
                raise AppError(404, "not_found", "Your tutor profile was not found.")
            database_update_returned = True
    except BaseException as exc:
        # A commit failure after UPDATE is ambiguous; keep the object because the DB may reference it.
        if put_attempted and not database_update_returned:
            await _discard(storage, key)
        if isinstance(exc, StorageError):
            raise _storage_error(exc) from exc
        raise
    cleanup_pending = await _cleanup_old(storage, previous, tutor_id)
    return {"photo_url": photo_url, "cleanup_pending": cleanup_pending}


async def delete_profile_photo(
    conn: AsyncConnection, storage: ProfilePhotoStorage, user: AuthenticatedUser
) -> dict[str, str | bool | None]:
    tutor_id = user.tutor_id
    if tutor_id is None:
        raise AppError(404, "not_found", "Your tutor profile was not found.")
    try:
        async with conn.transaction():
            try:
                previous = await tutor_profiles.lock_profile_photo_url(conn, tutor_id)
            except LookupError as exc:
                raise AppError(404, "not_found", "Your tutor profile was not found.") from exc
            if previous is not None and not await tutor_profiles.set_profile_photo_url(conn, tutor_id, None):
                raise AppError(404, "not_found", "Your tutor profile was not found.")
    except StorageError as exc:  # defensive; DB work above does not normally call storage
        raise _storage_error(exc, deleting=True) from exc
    cleanup_pending = await _cleanup_old(storage, previous, tutor_id)
    return {"photo_url": None, "cleanup_pending": cleanup_pending}
