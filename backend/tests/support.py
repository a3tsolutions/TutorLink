"""Shared helpers for the signed-in endpoint tests (Phase 4 onwards).

There is no database: repositories are replaced by in-memory fakes, `get_conn` is overridden, and the signed-in
person is chosen by overriding `optional_user` (the cookie and password-fingerprint logic is covered in
test_auth_flow.py). The real SQL is NOT exercised here (that needs the integration tests on a Neon branch).
"""
from collections.abc import Iterator
from contextlib import asynccontextmanager
from types import SimpleNamespace
from typing import Any

import psycopg
from fastapi.testclient import TestClient
from psycopg import errors as pg_errors

from app.api.deps import optional_user
from app.core.config import Settings
from app.db.connection import get_conn
from app.main import create_app
from app.services.auth_service import AuthenticatedUser

ORIGIN = "http://localhost:5173"
HEADERS = {"Origin": ORIGIN}


def make_user(
    role: str = "parent",
    *,
    user_id: int = 10,
    parent_profile_id: int | None = 500,
    tutor_id: int | None = None,
    account_status: str = "active",
) -> AuthenticatedUser:
    return AuthenticatedUser(
        user_id=user_id,
        full_name="Test Person",
        role=role,
        account_status=account_status,
        parent_profile_id=parent_profile_id if role == "parent" else None,
        tutor_id=tutor_id if role == "tutor" else None,
        preferred_contact_method=None,
    )


class FakeConn:
    """Stands in for a pooled connection. `transactions` counts committed blocks, `rolled_back` failed ones."""

    def __init__(self) -> None:
        self.transactions = 0
        self.rolled_back = 0

    @asynccontextmanager
    async def transaction(self):
        try:
            yield
        except BaseException:
            self.rolled_back += 1
            raise
        else:
            self.transactions += 1


class Who:
    """Mutable holder so a test can switch the signed-in person (or sign out with None)."""

    def __init__(self, user: AuthenticatedUser | None) -> None:
        self.user = user


def build_client(who: Who, conn: FakeConn) -> Iterator[TestClient]:
    app = create_app(
        Settings(database_url="postgresql://unused", session_secret="s" * 40, cors_origins=ORIGIN),
        connect_database=False,
    )

    async def fake_conn() -> Any:
        yield conn

    async def fake_user() -> AuthenticatedUser | None:
        return who.user

    app.dependency_overrides[get_conn] = fake_conn
    app.dependency_overrides[optional_user] = fake_user
    with TestClient(app) as client:
        yield client


class FakeDbError(psycopg.Error):
    """A database error with a chosen SQLSTATE and a private message that must never reach the browser."""

    def __init__(self, sqlstate: str, message_primary: str | None = None) -> None:
        super().__init__("private database detail")
        self._diag = SimpleNamespace(sqlstate=sqlstate, message_primary=message_primary, constraint_name=None)

    @property
    def diag(self) -> Any:  # type: ignore[override]
        return self._diag


def _with_constraint(base: type[psycopg.Error], name: str | None) -> psycopg.Error:
    class _Err(base):  # type: ignore[misc, valid-type]
        @property
        def diag(self) -> Any:  # type: ignore[override]
            return SimpleNamespace(sqlstate=base.sqlstate, message_primary="private", constraint_name=name)

    return _Err("private database detail")


def unique_violation(constraint: str | None) -> psycopg.Error:
    return _with_constraint(pg_errors.UniqueViolation, constraint)


def foreign_key_violation(constraint: str | None) -> psycopg.Error:
    return _with_constraint(pg_errors.ForeignKeyViolation, constraint)


def restrict_violation(constraint: str | None) -> psycopg.Error:
    return _with_constraint(pg_errors.RestrictViolation, constraint)
