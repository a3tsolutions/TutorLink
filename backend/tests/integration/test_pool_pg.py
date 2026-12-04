"""Pool behaviour against REAL PostgreSQL (see conftest.py): a connection killed while idle in the pool, which is what a
suspended Neon compute does, is replaced when it is taken from the pool instead of failing the request."""
from __future__ import annotations

import psycopg
import pytest
from psycopg_pool import AsyncConnectionPool

from app.main import _CHECK_CONNECTION

pytestmark = [pytest.mark.anyio]


async def _kill_idle_backend_and_reuse(url: str, admin_url: str, check) -> int:
    pool = AsyncConnectionPool(url, min_size=1, max_size=1, check=check, kwargs={"autocommit": True}, open=False)
    await pool.open()
    try:
        async with pool.connection() as conn:
            pid = (await (await conn.execute("SELECT pg_backend_pid()")).fetchone())[0]
        with psycopg.connect(admin_url, autocommit=True) as admin:
            admin.execute("SELECT pg_terminate_backend(%s)", (pid,))
        async with pool.connection() as conn:
            row = await (await conn.execute("SELECT pg_backend_pid()")).fetchone()
        return row[0] - pid  # non-zero: a fresh backend served the request
    finally:
        await pool.close()


async def test_a_connection_killed_while_idle_is_replaced_by_the_pool_check(pg) -> None:
    assert await _kill_idle_backend_and_reuse(pg["app"], pg["super"], _CHECK_CONNECTION) != 0


async def test_without_the_check_the_dead_connection_is_handed_out(pg) -> None:
    with pytest.raises(psycopg.OperationalError):
        await _kill_idle_backend_and_reuse(pg["app"], pg["super"], None)
