"""Atomic PostgreSQL operations for shared authentication rate limits."""
from uuid import uuid4

from psycopg import AsyncConnection

from app.core.ratelimit import key_hash


async def retry_after(
    conn: AsyncConnection, *, secret: str, scope: str, value: str, maximum: int, window_seconds: int
) -> int | None:
    """Return the wait time when a key has reached its rolling-window limit."""
    digest = key_hash(secret, scope, value)
    cursor = await conn.execute(
        """
        SELECT count(*)::integer,
               min(attempted_at) + make_interval(secs => %s) - statement_timestamp()
          FROM public.auth_rate_limit_events
         WHERE scope = %s AND key_hash = %s
           AND attempted_at > statement_timestamp() - make_interval(secs => %s)
        """,
        (window_seconds, scope, digest, window_seconds),
    )
    count, remaining = await cursor.fetchone()
    if count < maximum:
        return None
    return max(1, int(remaining.total_seconds() + 0.999999))


async def record_failure(
    conn: AsyncConnection, *, secret: str, scope: str, value: str, window_seconds: int, maximum: int
) -> int | None:
    """Record a failed login inside the caller's transaction; return a delay if concurrently over limit."""
    digest = key_hash(secret, scope, value)
    await _lock_key(conn, scope, digest)
    wait = await retry_after(
        conn, secret=secret, scope=scope, value=value, maximum=maximum, window_seconds=window_seconds
    )
    if wait is not None:
        return wait
    await conn.execute(
        "INSERT INTO public.auth_rate_limit_events (attempt_id, scope, key_hash) VALUES (%s, %s, %s)",
        (uuid4(), scope, digest),
    )
    await _prune_expired(conn)
    return None


async def record_registration_attempt(
    conn: AsyncConnection, *, secret: str, client_ip: str, window_seconds: int, maximum: int
) -> int | None:
    """Atomically consume a registration slot in a separate transaction."""
    scope = "register_ip"
    digest = key_hash(secret, scope, client_ip)
    async with conn.transaction():
        await _lock_key(conn, scope, digest)
        wait = await retry_after(
            conn, secret=secret, scope=scope, value=client_ip, maximum=maximum, window_seconds=window_seconds
        )
        if wait is not None:
            return wait
        await conn.execute(
            "INSERT INTO public.auth_rate_limit_events (attempt_id, scope, key_hash) VALUES (%s, %s, %s)",
            (uuid4(), scope, digest),
        )
        await _prune_expired(conn)
    return None


async def reset(conn: AsyncConnection, *, secret: str, scope: str, value: str) -> None:
    """Clear a successful account login's email failures."""
    digest = key_hash(secret, scope, value)
    await conn.execute(
        "DELETE FROM public.auth_rate_limit_events WHERE scope = %s AND key_hash = %s",
        (scope, digest),
    )


async def _lock_key(conn: AsyncConnection, scope: str, digest: bytes) -> None:
    """Take a transaction-scoped lock so concurrent requests for one key cannot exceed the limit."""
    await conn.execute(
        "SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))",
        (f"tutorlink-rate-limit:{scope}:{digest.hex()}",),
    )


async def _prune_expired(conn: AsyncConnection) -> None:
    """Remove at most 1000 events older than the maximum configured 24-hour window."""
    await conn.execute(
        """
        DELETE FROM public.auth_rate_limit_events
         WHERE ctid IN (
           SELECT ctid FROM public.auth_rate_limit_events
            WHERE attempted_at <= statement_timestamp() - interval '24 hours'
            ORDER BY attempted_at
            LIMIT 1000
         )
        """
    )
