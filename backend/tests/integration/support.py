"""Helpers for the real-PostgreSQL tests: independent connections that behave like the application's pool."""
from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from typing import Any

import psycopg

from app.core.errors import AppError
from tests.support import make_user


@asynccontextmanager
async def app_conn(pg: dict[str, str]):
    """One autocommit connection as the application role, exactly how the pool hands them out."""
    conn = await psycopg.AsyncConnection.connect(pg["app"], autocommit=True)
    try:
        yield conn
    finally:
        await conn.close()


def admin_user(user_id: int):
    return make_user("admin", user_id=user_id)


async def run_concurrently(pg: dict[str, str], jobs: list) -> list[Any]:
    """Runs each `job(conn)` on its OWN connection at the same moment (all connections are opened first, then released
    together). Returns each result, or the exception it raised."""
    conns = [await psycopg.AsyncConnection.connect(pg["app"], autocommit=True) for _ in jobs]
    start = asyncio.Event()

    async def go(job, conn):
        await start.wait()
        try:
            return await job(conn)
        except BaseException as exc:  # noqa: BLE001 - the test inspects every outcome
            return exc

    tasks = [asyncio.create_task(go(job, conn)) for job, conn in zip(jobs, conns)]
    await asyncio.sleep(0.05)
    start.set()
    try:
        return await asyncio.gather(*tasks)
    finally:
        for conn in conns:
            await conn.close()


def conflicts(results: list[Any]) -> int:
    return sum(isinstance(r, AppError) and r.status_code == 409 for r in results)


def successes(results: list[Any]) -> int:
    return sum(r is None for r in results)


async def wait_until_blocked(db, *, count: int = 1, timeout: float = 5.0) -> None:
    """Waits until `count` backends are waiting on a lock, so a test can prove a request really queued behind a lock."""
    loop = asyncio.get_running_loop()
    end = loop.time() + timeout
    while loop.time() < end:
        if db.blocked_backends() >= count:
            return
        await asyncio.sleep(0.02)
    raise AssertionError("no backend became blocked on a lock")
