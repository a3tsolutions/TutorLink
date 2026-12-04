"""Database-backed revocation and single-use email actions; raw tokens are never stored."""
import hashlib
from uuid import UUID, uuid4

from psycopg import AsyncConnection


def token_digest(token: str) -> bytes:
    return hashlib.sha256(token.encode("utf-8")).digest()


async def ensure_session(conn: AsyncConnection, *, session_id: UUID, token: str, user_id: int, max_age_seconds: int) -> bool:
    digest = token_digest(token)
    async with conn.transaction():
        inserted = await conn.execute(
            """INSERT INTO public.user_sessions(session_id, token_hash, user_id, expires_at)
               VALUES (%s, %s, %s, statement_timestamp() + make_interval(secs => %s))
               ON CONFLICT (session_id) DO NOTHING RETURNING session_id""",
            (session_id, digest, user_id, max_age_seconds),
        )
        if await inserted.fetchone() is not None:
            await conn.execute("""DELETE FROM public.user_sessions WHERE ctid IN
              (SELECT ctid FROM public.user_sessions WHERE expires_at<=statement_timestamp() OR revoked_at IS NOT NULL
               ORDER BY expires_at LIMIT 100)""")
        cur = await conn.execute(
            "SELECT 1 FROM public.user_sessions WHERE session_id=%s AND token_hash=%s AND user_id=%s AND revoked_at IS NULL AND expires_at>statement_timestamp()",
            (session_id, digest, user_id),
        )
        return await cur.fetchone() is not None


async def revoke_session(conn: AsyncConnection, *, session_id: UUID, token: str, user_id: int) -> None:
    await conn.execute(
        "UPDATE public.user_sessions SET revoked_at=coalesce(revoked_at, statement_timestamp()) WHERE session_id=%s AND token_hash=%s AND user_id=%s",
        (session_id, token_digest(token), user_id),
    )


async def revoke_user_sessions(conn: AsyncConnection, user_id: int) -> None:
    await conn.execute(
        "UPDATE public.user_sessions SET revoked_at=statement_timestamp() WHERE user_id=%s AND revoked_at IS NULL",
        (user_id,),
    )


async def create_action_token(conn: AsyncConnection, *, token: str, user_id: int, action: str, lifetime_seconds: int) -> None:
    async with conn.transaction():
        await conn.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", (f"tutorlink-email-action:{user_id}:{action}",))
        await conn.execute(
            "UPDATE public.email_action_tokens SET used_at=statement_timestamp() WHERE user_id=%s AND action=%s AND used_at IS NULL",
            (user_id, action),
        )
        await conn.execute("""DELETE FROM public.email_action_tokens WHERE ctid IN
          (SELECT ctid FROM public.email_action_tokens WHERE expires_at<=statement_timestamp() OR used_at IS NOT NULL
           ORDER BY expires_at LIMIT 100)""")
        await conn.execute(
            """INSERT INTO public.email_action_tokens(token_id, token_hash, user_id, action, expires_at)
               VALUES (%s,%s,%s,%s,statement_timestamp()+make_interval(secs => %s))""",
            (uuid4(), token_digest(token), user_id, action, lifetime_seconds),
        )


async def consume_action_token(conn: AsyncConnection, *, token: str, action: str) -> int | None:
    async with conn.transaction():
        cur = await conn.execute(
            """UPDATE public.email_action_tokens SET used_at=statement_timestamp()
                 WHERE token_hash=%s AND action=%s AND used_at IS NULL AND expires_at>statement_timestamp()
                 RETURNING user_id""",
            (token_digest(token), action),
        )
        row = await cur.fetchone()
        return int(row[0]) if row else None


async def action_token_is_live(conn: AsyncConnection, *, token: str, action: str) -> bool:
    cur = await conn.execute(
        "SELECT 1 FROM public.email_action_tokens WHERE token_hash=%s AND action=%s AND used_at IS NULL AND expires_at>statement_timestamp()",
        (token_digest(token), action),
    )
    return await cur.fetchone() is not None
