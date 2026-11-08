"""End-to-end auth behaviour through the real FastAPI app.

There is no database in this test: the users repository is replaced by an in-memory fake with the same
function signatures, and the connection dependency is overridden. The real SQL is NOT exercised here
(it needs the integration tests against a Neon branch).
"""
from collections.abc import Iterator
from contextlib import asynccontextmanager
from typing import Annotated, Any

import pytest
from fastapi import APIRouter, Depends
from fastapi.testclient import TestClient
from psycopg.errors import UniqueViolation

from app.api.deps import require_role
from app.core.config import Settings
from app.db.connection import get_conn
from app.main import create_app
from app.repositories import users
from app.services.auth_service import AuthenticatedUser

ORIGIN = "http://localhost:5173"
GOOD = {"full_name": "Asha Rao", "email": "Asha@Example.com", "password": "Passw0rdOK", "role": "parent"}


class FakeConn:
    @asynccontextmanager
    async def transaction(self):
        yield


class FakeDb:
    def __init__(self) -> None:
        self.rows: dict[int, dict[str, Any]] = {}
        self.parent_profiles: dict[int, int] = {}
        self.next_id = 100

    async def get_user_by_email(self, conn, email):
        return next((dict(r) for r in self.rows.values() if r["email"] == email), None)

    async def get_user_by_id(self, conn, user_id):
        row = self.rows.get(user_id)
        return dict(row) if row else None

    async def insert_user(self, conn, *, full_name, email, phone, password_hash, role):
        if any(r["email"] == email for r in self.rows.values()):
            raise UniqueViolation()
        self.next_id += 1
        self.rows[self.next_id] = {
            "user_id": self.next_id, "full_name": full_name, "email": email, "phone": phone,
            "password_hash": password_hash, "role": role, "account_status": "active",
        }
        return self.next_id

    async def insert_parent_profile(self, conn, user_id):
        self.parent_profiles[user_id] = user_id + 5000
        return user_id + 5000

    async def update_password_hash(self, conn, user_id, password_hash):
        self.rows[user_id]["password_hash"] = password_hash

    async def get_profile_ids(self, conn, user_id):
        return {"parent_profile_id": self.parent_profiles.get(user_id), "preferred_contact_method": None, "tutor_id": None}


@pytest.fixture
def db(monkeypatch) -> FakeDb:
    fake = FakeDb()
    for name in ("get_user_by_email", "get_user_by_id", "insert_user", "insert_parent_profile", "update_password_hash", "get_profile_ids"):
        monkeypatch.setattr(users, name, getattr(fake, name))
    return fake


def make_client(**overrides: Any) -> TestClient:
    settings = Settings(
        database_url="postgresql://unused", session_secret="s" * 40, cors_origins=ORIGIN, **overrides
    )
    app = create_app(settings, connect_database=False)

    async def fake_conn() -> Any:
        yield FakeConn()

    app.dependency_overrides[get_conn] = fake_conn

    probe = APIRouter(prefix="/probe")

    @probe.post("/parent-write")
    async def parent_write(user: Annotated[AuthenticatedUser, Depends(require_role("parent", write=True))]) -> dict[str, str]:
        return {"ok": "yes"}

    @probe.get("/admin-read")
    async def admin_read(user: Annotated[AuthenticatedUser, Depends(require_role("admin"))]) -> dict[str, str]:
        return {"ok": "yes"}

    app.include_router(probe)
    return TestClient(app)


@pytest.fixture
def client(db: FakeDb) -> Iterator[TestClient]:
    with make_client() as c:
        yield c


def register(client: TestClient, **changes: Any):
    return client.post("/v1/auth/register", json={**GOOD, **changes}, headers={"Origin": ORIGIN})


def test_register_parent_sets_cookie_and_returns_string_ids(client: TestClient) -> None:
    res = register(client)
    assert res.status_code == 201
    body = res.json()
    assert body["role"] == "parent" and body["account_status"] == "active"
    assert isinstance(body["user_id"], str) and isinstance(body["parent_profile_id"], str)
    assert body["tutor_id"] is None
    assert set(body) == {"user_id", "full_name", "role", "account_status", "parent_profile_id", "tutor_id", "preferred_contact_method"}
    cookie = res.headers["set-cookie"].lower()
    assert "httponly" in cookie and "samesite=lax" in cookie and "path=/" in cookie
    assert client.get("/v1/auth/me").json()["full_name"] == "Asha Rao"


def test_register_tutor_has_no_profile_yet(client: TestClient) -> None:
    body = register(client, role="tutor", email="t@example.com").json()
    assert body["role"] == "tutor" and body["tutor_id"] is None and body["parent_profile_id"] is None


def test_register_normalises_email_and_blocks_duplicates(client: TestClient, db: FakeDb) -> None:
    assert register(client).status_code == 201
    assert next(iter(db.rows.values()))["email"] == "asha@example.com"
    dup = register(client, email="ASHA@example.com")
    assert dup.status_code == 409
    err = dup.json()["error"]
    assert err["code"] == "duplicate" and "email" in err["fields"]


def test_register_cannot_create_admin_or_send_extra_fields(client: TestClient) -> None:
    res = register(client, role="admin")
    assert res.status_code == 422 and "role" in res.json()["error"]["fields"]
    res = client.post("/v1/auth/register", json={**GOOD, "account_status": "suspended"}, headers={"Origin": ORIGIN})
    assert res.status_code == 422


def test_register_validation_messages_are_clean(client: TestClient) -> None:
    res = register(client, password="short", email="nope")
    fields = res.json()["error"]["fields"]
    assert res.status_code == 422
    assert fields["password"] == "Use at least 8 characters with a letter and a digit."
    assert fields["email"] == "Enter a valid email address."


def test_login_success_and_wrong_password(client: TestClient) -> None:
    register(client)
    client.cookies.clear()
    bad = client.post("/v1/auth/login", json={"email": "asha@example.com", "password": "Wrong1234"}, headers={"Origin": ORIGIN})
    assert bad.status_code == 401
    assert bad.json()["error"]["message"] == "Incorrect email or password."
    missing = client.post("/v1/auth/login", json={"email": "nobody@example.com", "password": "Wrong1234"}, headers={"Origin": ORIGIN})
    assert missing.status_code == 401 and missing.json() == bad.json()  # no account enumeration
    ok = client.post("/v1/auth/login", json={"email": " ASHA@example.com ", "password": "Passw0rdOK"}, headers={"Origin": ORIGIN})
    assert ok.status_code == 200 and ok.json()["full_name"] == "Asha Rao"
    assert client.get("/v1/auth/me").status_code == 200


def test_me_requires_a_valid_session(client: TestClient) -> None:
    res = client.get("/v1/auth/me")
    assert res.status_code == 401 and res.json()["error"]["code"] == "unauthenticated"
    register(client)
    client.cookies.clear()
    client.cookies.set("tl_session", "tampered")
    assert client.get("/v1/auth/me").status_code == 401


def test_logout_clears_cookie(client: TestClient) -> None:
    register(client)
    res = client.post("/v1/auth/logout", headers={"Origin": ORIGIN})
    assert res.status_code == 204
    assert "max-age=0" in res.headers["set-cookie"].lower()
    assert client.get("/v1/auth/me").status_code == 401


def test_password_change_ends_old_sessions(client: TestClient, db: FakeDb) -> None:
    register(client)
    assert client.get("/v1/auth/me").status_code == 200
    from app.core.security import hash_password
    next(iter(db.rows.values()))["password_hash"] = hash_password("BrandNew123")
    assert client.get("/v1/auth/me").status_code == 401


def test_deleted_user_session_is_rejected(client: TestClient, db: FakeDb) -> None:
    register(client)
    db.rows.clear()
    assert client.get("/v1/auth/me").status_code == 401


def test_role_guard_and_suspended_writes(client: TestClient, db: FakeDb) -> None:
    register(client)
    assert client.post("/probe/parent-write", headers={"Origin": ORIGIN}).status_code == 200
    assert client.get("/probe/admin-read").status_code == 403
    next(iter(db.rows.values()))["account_status"] = "suspended"
    me = client.get("/v1/auth/me")
    assert me.status_code == 200 and me.json()["account_status"] == "suspended"  # reads still work
    res = client.post("/probe/parent-write", headers={"Origin": ORIGIN})
    assert res.status_code == 403 and "suspended" in res.json()["error"]["message"]


def test_origin_check_blocks_foreign_browser_writes(client: TestClient) -> None:
    res = client.post("/v1/auth/register", json=GOOD, headers={"Origin": "https://evil.example"})
    assert res.status_code == 403 and res.json()["error"]["code"] == "forbidden"
    assert client.post("/v1/auth/register", json={**GOOD, "email": "n@example.com"}).status_code == 201  # no Origin: allowed
    assert client.get("/v1/auth/me", headers={"Origin": "https://evil.example"}).status_code == 200  # reads are not writes


def test_login_is_throttled_after_repeated_failures(db: FakeDb) -> None:
    with make_client(login_max_attempts_per_email=3) as client:
        register(client)
        client.cookies.clear()
        for _ in range(3):
            res = client.post("/v1/auth/login", json={"email": "asha@example.com", "password": "Wrong1234"}, headers={"Origin": ORIGIN})
            assert res.status_code == 401
        blocked = client.post("/v1/auth/login", json={"email": "asha@example.com", "password": "Passw0rdOK"}, headers={"Origin": ORIGIN})
        assert blocked.status_code == 429
        assert blocked.json()["error"]["code"] == "rate_limited"
        assert int(blocked.headers["retry-after"]) >= 1


def test_secure_cookie_uses_host_prefix(db: FakeDb) -> None:
    with make_client(cookie_secure=True, cookie_samesite="none") as client:
        res = client.post("/v1/auth/register", json=GOOD, headers={"Origin": ORIGIN})
        cookie = res.headers["set-cookie"]
        assert cookie.startswith("__Host-tl_session=")
        assert "Secure" in cookie and "SameSite=none" in cookie


def test_app_refuses_to_start_without_a_session_secret() -> None:
    app = create_app(Settings(database_url="postgresql://unused", session_secret="short"), connect_database=False)
    with pytest.raises(RuntimeError, match="SESSION_SECRET"):
        with TestClient(app):
            pass


def test_samesite_none_requires_secure() -> None:
    with pytest.raises(ValueError):
        Settings(session_secret="s" * 40, cookie_samesite="none", cookie_secure=False)
