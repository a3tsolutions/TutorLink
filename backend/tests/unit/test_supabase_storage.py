"""The storage adapter uses Supabase Storage REST with server-only keys and signed links."""
import json

import httpx
import pytest

from app.core.storage import StorageError, SupabaseStorage


def test_public_url_uses_the_configured_bucket_and_escapes_key_segments() -> None:
    storage = SupabaseStorage("https://example.supabase.co", "sb_secret_test-only", "tutor-profile-photos")
    assert storage.public_url("profiles/900/photo name.png") == (
        "https://example.supabase.co/storage/v1/object/public/tutor-profile-photos/profiles/900/photo%20name.png"
    )


@pytest.mark.asyncio
async def test_secret_key_is_sent_as_apikey_and_signed_url_is_short_lived() -> None:
    seen = []

    async def respond(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        assert request.method == "POST"
        assert request.url.path == "/storage/v1/object/sign/private-bucket/verifications/12/identity/abc.pdf"
        assert request.headers["apikey"] == "sb_secret_test-only"
        assert "authorization" not in request.headers
        assert json.loads(request.content) == {"expiresIn": 60}
        return httpx.Response(200, json={"signedURL": "/object/sign/private-bucket/verifications/12/identity/abc.pdf?token=short"})

    storage = SupabaseStorage("https://example.supabase.co", "sb_secret_test-only", "private-bucket",
                              transport=httpx.MockTransport(respond))
    try:
        url = await storage.create_signed_url("verifications/12/identity/abc.pdf", 60)
    finally:
        await storage.aclose()
    assert url == "https://example.supabase.co/storage/v1/object/sign/private-bucket/verifications/12/identity/abc.pdf?token=short"
    assert len(seen) == 1


@pytest.mark.asyncio
async def test_legacy_service_role_key_is_sent_as_apikey_and_bearer() -> None:
    key = "eyJ" + "x" * 20 + "." + "y" * 10 + "." + "z" * 10

    async def respond(request: httpx.Request) -> httpx.Response:
        assert request.headers["apikey"] == key
        assert request.headers["authorization"] == f"Bearer {key}"
        return httpx.Response(201)

    storage = SupabaseStorage("https://example.supabase.co", key, "private-bucket", transport=httpx.MockTransport(respond))
    try:
        await storage.put("verifications/12/identity/abc.pdf", b"%PDF", "application/pdf")
    finally:
        await storage.aclose()


@pytest.mark.asyncio
async def test_signed_url_failure_does_not_include_storage_response_body() -> None:
    async def respond(request: httpx.Request) -> httpx.Response:
        return httpx.Response(403, text="secret document path")

    storage = SupabaseStorage("https://example.supabase.co", "sb_secret_test-only", "private-bucket",
                              transport=httpx.MockTransport(respond))
    try:
        with pytest.raises(StorageError) as error:
            await storage.create_signed_url("verifications/12/identity/abc.pdf", 60)
    finally:
        await storage.aclose()
    assert "secret document path" not in str(error.value)


@pytest.mark.parametrize("signed_url", [
    None,
    42,
    "https://attacker.example/object/sign/private-bucket/verifications/12/identity/abc.pdf?token=x",
    "//attacker.example/object/sign/private-bucket/verifications/12/identity/abc.pdf?token=x",
    "/object/sign/private-bucket/verifications/13/identity/abc.pdf?token=x",
    "/object/sign/private-bucket/verifications/12/qualification/abc.pdf?token=x",
    "/object/sign/private-bucket/verifications/12/identity/other.pdf?token=x",
    "/object/sign/private-bucket/verifications/12/identity/abc.pdf",
    "/object/sign/private-bucket/verifications/12/identity/abc.pdf?token=x#fragment",
])
@pytest.mark.asyncio
async def test_malformed_or_unexpected_signed_url_response_is_rejected(signed_url) -> None:
    async def respond(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"signedURL": signed_url})

    storage = SupabaseStorage("https://example.supabase.co", "sb_secret_test-only", "private-bucket",
                              transport=httpx.MockTransport(respond))
    try:
        with pytest.raises(StorageError, match="response was invalid"):
            await storage.create_signed_url("verifications/12/identity/abc.pdf", 60)
    finally:
        await storage.aclose()


@pytest.mark.parametrize("method,status", [("POST", 500), ("DELETE", 500), ("GET", 500)])
@pytest.mark.asyncio
async def test_upload_delete_and_download_failures_are_sanitized(method: str, status: int) -> None:
    async def respond(request: httpx.Request) -> httpx.Response:
        return httpx.Response(status, text="sb_secret_sensitive document details")

    storage = SupabaseStorage("https://example.supabase.co", "sb_secret_test-only", "private-bucket",
                              transport=httpx.MockTransport(respond))
    try:
        with pytest.raises(StorageError) as error:
            if method == "POST":
                await storage.put("verifications/12/identity/abc.pdf", b"%PDF", "application/pdf")
            elif method == "DELETE":
                await storage.delete("verifications/12/identity/abc.pdf")
            else:
                await storage.get("verifications/12/identity/abc.pdf")
    finally:
        await storage.aclose()
    assert "sb_secret" not in str(error.value) and "document details" not in str(error.value)


@pytest.mark.asyncio
async def test_missing_download_uses_file_missing_error() -> None:
    async def respond(request: httpx.Request) -> httpx.Response:
        return httpx.Response(404)

    storage = SupabaseStorage("https://example.supabase.co", "sb_secret_test-only", "private-bucket",
                              transport=httpx.MockTransport(respond))
    try:
        from app.core.storage import FileMissingError

        with pytest.raises(FileMissingError):
            await storage.get("verifications/12/identity/abc.pdf")
    finally:
        await storage.aclose()
