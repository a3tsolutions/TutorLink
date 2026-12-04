"""Private file storage for verification documents, over the Supabase Storage REST API.

The bucket stays PRIVATE and has no public policies. Only this module talks to it, with the project's service key, which
lives in the server's environment and never reaches a browser. People get a file only through an API route that has
already checked who they are (tutor: upload; active admin: a one-minute signed view URL).

Errors carry a message meant for the LOG. Services turn them into short, safe answers for people.
"""
import logging
from typing import Protocol
from urllib.parse import quote, urljoin, urlsplit

import httpx

from app.core.config import Settings

logger = logging.getLogger(__name__)


class StorageError(Exception):
    """The storage service failed or refused the request (network, bad key, bucket rules, ...)."""


class StorageNotConfiguredError(StorageError):
    """SUPABASE_URL / SUPABASE_SERVICE_KEY are not set, so uploads and views are switched off."""


class FileMissingError(StorageError):
    """No object exists under that key."""


class DocumentStorage(Protocol):
    async def put(self, key: str, data: bytes, content_type: str) -> None: ...

    async def get(self, key: str) -> bytes: ...

    async def delete(self, key: str) -> None: ...

    async def create_signed_url(self, key: str, expires_in: int) -> str: ...

    async def aclose(self) -> None: ...


class ProfilePhotoStorage(Protocol):
    async def put(self, key: str, data: bytes, content_type: str) -> None: ...
    async def delete(self, key: str) -> None: ...
    def public_url(self, key: str) -> str: ...
    async def aclose(self) -> None: ...


class UnconfiguredStorage:
    """Used when no storage is configured, so the app still starts and every other feature works."""

    async def _off(self) -> None:
        raise StorageNotConfiguredError("Document storage is not configured (SUPABASE_URL / SUPABASE_SERVICE_KEY).")

    async def put(self, key: str, data: bytes, content_type: str) -> None:
        await self._off()

    async def get(self, key: str) -> bytes:
        await self._off()
        raise AssertionError("unreachable")

    async def delete(self, key: str) -> None:
        await self._off()

    def public_url(self, key: str) -> str:
        raise StorageNotConfiguredError("Supabase Storage is not configured.")

    async def create_signed_url(self, key: str, expires_in: int) -> str:
        await self._off()
        raise AssertionError("unreachable")

    async def aclose(self) -> None:
        return None


def _is_legacy_jwt(key: str) -> bool:
    # Legacy anon / service_role keys are JWTs (three dot-separated parts, starting "eyJ"). The newer "sb_secret_..."
    # keys are not JWTs and must be sent in the apikey header only.
    return key.startswith("eyJ") and key.count(".") == 2


class SupabaseStorage:
    def __init__(
        self,
        base_url: str,
        service_key: str,
        bucket: str,
        *,
        timeout: float = 20.0,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self._objects = f"{base_url.strip().rstrip('/')}/storage/v1/object"
        self._base_url = base_url.strip().rstrip("/") + "/"
        self._bucket = bucket.strip()
        self._headers = {"apikey": service_key}
        if _is_legacy_jwt(service_key):
            self._headers["Authorization"] = f"Bearer {service_key}"
        self._timeout = timeout
        self._transport = transport
        self._client: httpx.AsyncClient | None = None  # created on first use, inside the running event loop

    def _http(self) -> httpx.AsyncClient:
        if self._client is None:
            self._client = httpx.AsyncClient(headers=self._headers, timeout=self._timeout, transport=self._transport)
        return self._client

    def _url(self, key: str) -> str:
        return f"{self._objects}/{quote(self._bucket, safe='')}/{quote(key, safe='/')}"

    def public_url(self, key: str) -> str:
        return urljoin(self._base_url, f"storage/v1/object/public/{quote(self._bucket, safe='')}/{quote(key, safe='/')}")

    async def _send(self, method: str, url: str, **kwargs) -> httpx.Response:
        try:
            return await self._http().request(method, url, **kwargs)
        except httpx.HTTPError as exc:  # timeouts, connection errors, ...
            raise StorageError(f"storage request failed: {type(exc).__name__}") from exc

    @staticmethod
    def _detail(response: httpx.Response) -> str:
        # Storage error payloads may echo object names or provider details. Keep them out of logs and exceptions.
        return f"HTTP {response.status_code}"

    async def put(self, key: str, data: bytes, content_type: str) -> None:
        # x-upsert: false, so an existing object is never overwritten (keys are random anyway).
        response = await self._send("POST", self._url(key), content=data, headers={"Content-Type": content_type, "x-upsert": "false"})
        if response.status_code not in (200, 201):
            raise StorageError(f"upload refused: {self._detail(response)}")

    async def get(self, key: str) -> bytes:
        response = await self._send("GET", self._url(key))
        if response.status_code == 200:
            return response.content
        # Supabase answers a missing object with 404, or with 400 and a "not_found" body on some versions.
        if response.status_code == 404 or (response.status_code == 400 and "not_found" in response.text.lower().replace(" ", "_")):
            raise FileMissingError(key)
        raise StorageError(f"download refused: {self._detail(response)}")

    async def delete(self, key: str) -> None:
        url = f"{self._objects}/{quote(self._bucket, safe='')}"
        response = await self._send("DELETE", url, json={"prefixes": [key]})
        if response.status_code not in (200, 204):
            raise StorageError(f"delete refused: {self._detail(response)}")

    async def create_signed_url(self, key: str, expires_in: int) -> str:
        url = f"{self._objects}/sign/{quote(self._bucket, safe='')}/{quote(key, safe='/')}"
        response = await self._send("POST", url, json={"expiresIn": expires_in})
        if response.status_code == 404 or (response.status_code == 400 and "not_found" in response.text.lower().replace(" ", "_")):
            raise FileMissingError(key)
        if response.status_code not in (200, 201):
            raise StorageError(f"signed URL refused: HTTP {response.status_code}")
        try:
            signed_path = response.json()["signedURL"]
            expected_path = f"/object/sign/{quote(self._bucket, safe='')}/{quote(key, safe='/')}"
            parsed = urlsplit(signed_path) if isinstance(signed_path, str) else None
            if (
                parsed is None
                or parsed.scheme
                or parsed.netloc
                or parsed.fragment
                or parsed.path != expected_path
                or not parsed.query
            ):
                raise ValueError("invalid signed path")
        except (ValueError, KeyError, TypeError) as exc:
            raise StorageError("signed URL response was invalid") from exc
        return urljoin(self._base_url, f"storage/v1{signed_path}")

    async def aclose(self) -> None:
        if self._client is not None:
            await self._client.aclose()
            self._client = None


def build_storage(settings: Settings) -> DocumentStorage:
    if not settings.storage_configured:
        logger.warning("Document storage is not configured: verification uploads are switched off.")
        return UnconfiguredStorage()
    return SupabaseStorage(settings.supabase_url, settings.supabase_service_key, settings.supabase_storage_bucket)


def build_profile_photo_storage(settings: Settings) -> ProfilePhotoStorage:
    if not settings.storage_configured:
        logger.warning("Profile photo storage is not configured: photo uploads are switched off.")
        return UnconfiguredStorage()
    return SupabaseStorage(settings.supabase_url, settings.supabase_service_key, settings.supabase_profile_photo_bucket)
