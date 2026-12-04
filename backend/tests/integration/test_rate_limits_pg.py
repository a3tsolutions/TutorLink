"""Shared auth rate-limit SQL and concurrency checks on the fenced scratch cluster."""
from __future__ import annotations

import asyncio
import pathlib

import psycopg
import pytest

from app.core.ratelimit import key_hash
from app.repositories import rate_limits

pytestmark = [pytest.mark.anyio]

SECRET = "integration-rate-limit-test-secret"
MIGRATION_005 = pathlib.Path(__file__).parents[3] / "database" / "migrations" / "005_shared_auth_rate_limits.sql"


def test_migration_created_table_with_minimal_api_privileges(pg: dict[str, str]) -> None:
    with psycopg.connect(pg["super"], autocommit=True) as conn:
        row = conn.execute(
            """
            SELECT to_regclass('public.auth_rate_limit_events') IS NOT NULL,
                   has_table_privilege(%s, 'public.auth_rate_limit_events', 'SELECT'),
                   has_table_privilege(%s, 'public.auth_rate_limit_events', 'INSERT'),
                   has_table_privilege(%s, 'public.auth_rate_limit_events', 'DELETE'),
                   has_table_privilege(%s, 'public.auth_rate_limit_events', 'UPDATE'),
                   EXISTS (
                     SELECT 1 FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
                      WHERE c.oid = 'public.auth_rate_limit_events'::regclass AND a.grantee = 0
                   )
            """,
            (pg["api_role"], pg["api_role"], pg["api_role"], pg["api_role"]),
        ).fetchone()
    assert row == (True, True, True, True, False, False)


def test_migration_duplicate_precondition_refuses_without_removing_table(pg: dict[str, str]) -> None:
    with psycopg.connect(pg["super"], autocommit=True) as conn:
        with pytest.raises(psycopg.Error) as exc_info:
            conn.execute(MIGRATION_005.read_text(encoding="utf-8"))
        assert exc_info.value.sqlstate == "P0001"
        if conn.info.transaction_status != psycopg.pq.TransactionStatus.IDLE:
            conn.execute("ROLLBACK")
        assert conn.execute("SELECT to_regclass('public.auth_rate_limit_events') IS NOT NULL").fetchone()[0]


def test_migration_rollback_removes_table_on_separate_disposable_database(pg: dict[str, str]) -> None:
    assert pg["rollback_verified"] == "true"
    with psycopg.connect(pg["rollback_super"], autocommit=True) as conn:
        assert conn.execute("SELECT to_regclass('public.auth_rate_limit_events') IS NULL").fetchone()[0]


async def test_failed_login_counts_are_shared_and_atomic(pg: dict[str, str]) -> None:
    async def fail_once() -> int | None:
        async with await psycopg.AsyncConnection.connect(pg["app"], autocommit=True) as conn:
            async with conn.transaction():
                return await rate_limits.record_failure(
                    conn,
                    secret=SECRET,
                    scope="login_email",
                    value="same@example.test",
                    window_seconds=300,
                    maximum=5,
                )

    results = await asyncio.gather(*(fail_once() for _ in range(12)))
    assert sum(wait is None for wait in results) == 5
    assert all(wait is None or wait >= 1 for wait in results)

    async with await psycopg.AsyncConnection.connect(pg["app"], autocommit=True) as conn:
        wait = await rate_limits.retry_after(
            conn,
            secret=SECRET,
            scope="login_email",
            value="same@example.test",
            maximum=5,
            window_seconds=300,
        )
        count = await (await conn.execute(
            "SELECT count(*) FROM public.auth_rate_limit_events WHERE scope = 'login_email'"
        )).fetchone()
    assert wait is not None and wait >= 1
    assert count[0] == 5


async def test_rolling_window_expires_and_success_can_clear_email_key(pg: dict[str, str]) -> None:
    async with await psycopg.AsyncConnection.connect(pg["app"], autocommit=True) as conn:
        digest = key_hash(SECRET, "login_email", "expires@example.test")
        async with conn.transaction():
            await rate_limits.record_failure(
                conn,
                secret=SECRET,
                scope="login_email",
                value="expires@example.test",
                window_seconds=300,
                maximum=5,
            )
        async with await psycopg.AsyncConnection.connect(pg["super"], autocommit=True) as admin:
            await admin.execute(
                "UPDATE public.auth_rate_limit_events SET attempted_at = statement_timestamp() - interval '301 seconds' "
                "WHERE scope = 'login_email' AND key_hash = %s",
                (digest,),
            )
        assert await rate_limits.retry_after(
            conn,
            secret=SECRET,
            scope="login_email",
            value="expires@example.test",
            maximum=5,
            window_seconds=300,
        ) is None
        async with conn.transaction():
            assert await rate_limits.record_failure(
                conn,
                secret=SECRET,
                scope="login_email",
                value="expires@example.test",
                window_seconds=300,
                maximum=5,
            ) is None
        await rate_limits.reset(conn, secret=SECRET, scope="login_email", value="expires@example.test")
        row = await (await conn.execute(
            "SELECT 1 FROM public.auth_rate_limit_events WHERE scope = 'login_email' AND key_hash = %s",
            (digest,),
        )).fetchone()
        assert row is None


async def test_registration_limit_is_separate_and_shared(pg: dict[str, str]) -> None:
    async with await psycopg.AsyncConnection.connect(pg["app"], autocommit=True) as conn:
        waits = [
            await rate_limits.record_registration_attempt(
                conn, secret=SECRET, client_ip="192.0.2.10", window_seconds=300, maximum=2
            )
            for _ in range(3)
        ]
    assert waits[:2] == [None, None]
    assert waits[2] is not None and waits[2] >= 1


def test_rate_limit_hashes_hide_values_and_separate_scopes() -> None:
    email = key_hash(SECRET, "login_email", "person@example.test")
    ip = key_hash(SECRET, "login_ip", "192.0.2.10")
    assert len(email) == 32
    assert email != ip
    assert b"person@example.test" not in email
    assert b"192.0.2.10" not in ip
