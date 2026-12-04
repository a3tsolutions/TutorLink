"""The application opens a DB pool only with configured settings and a least-privilege login."""
import asyncio
import os
from contextlib import asynccontextmanager
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app


class FakeCursor:
    def __init__(self, privileges: tuple[bool, ...]) -> None:
        self.privileges = privileges

    async def fetchone(self) -> tuple[bool, ...]:
        return self.privileges


class FakeConnection:
    def __init__(self, privileges: tuple[bool, ...]) -> None:
        self.privileges = privileges

    async def execute(self, query: str) -> FakeCursor:
        assert "neon_superuser" in query
        return FakeCursor(self.privileges)


class FakePool:
    def __init__(self, privileges: tuple[bool, ...], **options: Any) -> None:
        self.privileges = privileges
        self.options = options
        self.closed = False

    async def open(self) -> None:
        return None

    async def wait(self, *, timeout: int) -> None:
        self.wait_timeout = timeout

    @asynccontextmanager
    async def connection(self):
        yield FakeConnection(self.privileges)

    async def close(self) -> None:
        self.closed = True


def install_fake_pool(monkeypatch, privileges: tuple[bool, ...]) -> list[FakePool]:
    from app import main

    pools: list[FakePool] = []

    def build_pool(**options: Any) -> FakePool:
        pool = FakePool(privileges, **options)
        pools.append(pool)
        return pool

    monkeypatch.setattr(main, "AsyncConnectionPool", build_pool)
    return pools


@pytest.mark.skipif(os.name != "nt", reason="Psycopg's Windows selector-loop requirement is platform-specific")
def test_app_configures_selector_event_loop_for_async_psycopg() -> None:
    assert isinstance(asyncio.get_event_loop_policy(), asyncio.WindowsSelectorEventLoopPolicy)


def test_startup_passes_database_pool_and_timeout_settings_and_closes_pool(monkeypatch) -> None:
    pools = install_fake_pool(monkeypatch, (False, False, False, False, False, False))
    settings = Settings(
        database_url="postgresql://app@localhost/tutorlink?sslmode=require",
        public_database_url="",
        session_secret="s" * 40,
        database_pool_min_size=2,
        database_pool_max_size=3,
        database_connect_timeout_seconds=7,
        database_pool_timeout_seconds=8,
    )

    with TestClient(create_app(settings)):
        assert len(pools) == 1
        pool = pools[0]
        assert pool.options["conninfo"] == settings.database_url
        assert (pool.options["min_size"], pool.options["max_size"], pool.options["timeout"]) == (2, 3, 8)
        assert pool.options["kwargs"] == {
            "autocommit": True,
            "connect_timeout": 7,
            "prepare_threshold": None,
        }
        assert pool.wait_timeout == 7 and not pool.closed

    assert pools[0].closed


@pytest.mark.parametrize("privileges", [
    (True, False, False, False, False, False),  # PostgreSQL superuser
    (False, False, False, False, False, True),  # Neon role inherits neon_superuser
])
def test_startup_refuses_administrator_database_roles(monkeypatch, privileges) -> None:
    pools = install_fake_pool(monkeypatch, privileges)
    settings = Settings(database_url="postgresql://admin@localhost/tutorlink", session_secret="s" * 40)

    with pytest.raises(RuntimeError, match="least-privilege application role"):
        with TestClient(create_app(settings)):
            pass

    assert len(pools) == 1 and pools[0].closed
