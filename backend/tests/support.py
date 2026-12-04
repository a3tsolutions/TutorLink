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

from app.api.deps import get_storage, optional_user
from app.core.config import Settings
from app.core.storage import FileMissingError
from app.db.connection import get_conn, get_public_conn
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


def build_client(who: Who, conn: FakeConn, storage: Any | None = None) -> Iterator[TestClient]:
    app = create_app(
        Settings(database_url="postgresql://unused", session_secret="s" * 40, cors_origins=ORIGIN),
        connect_database=False,
    )

    async def fake_conn() -> Any:
        yield conn

    async def fake_user() -> AuthenticatedUser | None:
        return who.user

    app.dependency_overrides[get_conn] = fake_conn
    app.dependency_overrides[get_public_conn] = fake_conn
    app.dependency_overrides[optional_user] = fake_user
    if storage is not None:
        app.dependency_overrides[get_storage] = lambda: storage
    with TestClient(app) as client:
        yield client


class FakeStorage:
    """In-memory stand-in for the private bucket. `fail` makes one operation raise."""

    def __init__(self) -> None:
        self.objects: dict[str, tuple[bytes, str]] = {}
        self.calls: list[tuple[str, str]] = []
        self.fail: dict[str, Exception] = {}

    async def put(self, key: str, data: bytes, content_type: str) -> None:
        self.calls.append(("put", key))
        if "put" in self.fail:
            raise self.fail["put"]
        self.objects[key] = (data, content_type)

    async def get(self, key: str) -> bytes:
        self.calls.append(("get", key))
        if "get" in self.fail:
            raise self.fail["get"]
        if key not in self.objects:
            raise FileMissingError(key)
        return self.objects[key][0]

    async def delete(self, key: str) -> None:
        self.calls.append(("delete", key))
        if "delete" in self.fail:
            raise self.fail["delete"]
        self.objects.pop(key, None)

    async def create_signed_url(self, key: str, expires_in: int) -> str:
        self.calls.append(("sign", key))
        if "sign" in self.fail:
            raise self.fail["sign"]
        if key not in self.objects:
            raise FileMissingError(key)
        return f"https://storage.example/signed/{key}?expires={expires_in}"

    async def aclose(self) -> None:
        return None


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


def check_violation(constraint: str | None, message: str = "private") -> psycopg.Error:
    class _Err(pg_errors.CheckViolation):  # type: ignore[misc]
        @property
        def diag(self) -> Any:  # type: ignore[override]
            return SimpleNamespace(sqlstate="23514", message_primary=message, constraint_name=constraint)

    return _Err("private database detail")


def exclusion_violation(constraint: str | None = "ex_availability_no_overlap") -> psycopg.Error:
    return _with_constraint(pg_errors.ExclusionViolation, constraint)


def check_violation_text(message: str) -> psycopg.Error:
    """A trigger-raised check_violation (no constraint name) with the trigger's own text."""
    return check_violation(None, message)
