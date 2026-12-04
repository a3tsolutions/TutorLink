"""Database-backed authentication throttling keys and API errors."""
import hashlib
import hmac

from app.core.errors import AppError


def key_hash(secret: str, scope: str, value: str) -> bytes:
    """Return a keyed digest so email addresses and IPs are not stored in the limiter table."""
    message = b"tutorlink.rate-limit.v1\0" + scope.encode("ascii") + b"\0" + value.encode("utf-8")
    return hmac.new(secret.encode("utf-8"), message, hashlib.sha256).digest()


def raise_limited(retry_after: int) -> None:
    raise AppError(
        429,
        "rate_limited",
        "Too many requests. Please wait a few minutes and try again.",
        headers={"Retry-After": str(max(1, retry_after))},
    )
