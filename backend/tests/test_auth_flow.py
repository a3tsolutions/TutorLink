"""End-to-end auth behaviour through the real FastAPI app.

There is no database in this test: the users repository is replaced by an in-memory fake with the same
function signatures, and the connection dependency is overridden. The real SQL is NOT exercised here
(it needs the integration tests against a Neon branch).
"""
import time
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
from app.repositories import rate_limits
from app.repositories import security_state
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
        self.rate_limit_counters: dict[tuple[str, str], tuple[int, float]] = {}
        self.sessions: dict[str, tuple[str, int, bool]] = {}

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
            "email_verified_at": None,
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

    async def retry_after(conn, *, secret, scope, value, maximum, window_seconds):
        state = fake.rate_limit_counters.get((scope, value))
        if state is None or state[1] <= time.monotonic() or state[0] < maximum:
            return None
        return max(1, int(state[1] - time.monotonic()) + 1)

    async def record_failure(conn, *, secret, scope, value, window_seconds, maximum):
        current, expires = fake.rate_limit_counters.get((scope, value), (0, 0.0))
        if expires <= time.monotonic():
            current, expires = 0, time.monotonic() + window_seconds
        if current >= maximum:
            return max(1, int(expires - time.monotonic()) + 1)
        count = current + 1
        fake.rate_limit_counters[(scope, value)] = (count, expires)
        return None

    async def record_registration_attempt(conn, *, secret, client_ip, window_seconds, maximum):
        current, expires = fake.rate_limit_counters.get(("register_ip", client_ip), (0, 0.0))
        if expires <= time.monotonic():
            current, expires = 0, time.monotonic() + window_seconds
        count = min(current + 1, maximum + 1)
        fake.rate_limit_counters[("register_ip", client_ip)] = (count, expires)
        return max(1, int(expires - time.monotonic()) + 1) if count > maximum else None

    async def reset(conn, *, secret, scope, value):
        fake.rate_limit_counters.pop((scope, value), None)

    monkeypatch.setattr(rate_limits, "retry_after", retry_after)
    monkeypatch.setattr(rate_limits, "record_failure", record_failure)
    monkeypatch.setattr(rate_limits, "record_registration_attempt", record_registration_attempt)
    monkeypatch.setattr(rate_limits, "reset", reset)

    async def ensure_session(conn, *, session_id, token, user_id, max_age_seconds):
        current = fake.sessions.get(str(session_id))
        if current and (current[0] != token or current[2]):
            return False
        fake.sessions[str(session_id)] = (token, user_id, False)
        return True

    async def revoke_session(conn, *, session_id, token, user_id):
        fake.sessions[str(session_id)] = (token, user_id, True)

    async def no_op(*args, **kwargs):
        return None

    monkeypatch.setattr(security_state, "ensure_session", ensure_session)
    monkeypatch.setattr(security_state, "revoke_session", revoke_session)
    monkeypatch.setattr(security_state, "revoke_user_sessions", no_op)
    monkeypatch.setattr(security_state, "create_action_token", no_op)
    monkeypatch.setattr(security_state, "consume_action_token", no_op)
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


def create_session(client: TestClient, **changes: Any):
    register(client, **changes)
    return client.post("/v1/auth/login", json={"email": changes.get("email", GOOD["email"]).lower(), "password": GOOD["password"]}, headers={"Origin": ORIGIN})


def test_register_parent_is_generic_and_does_not_create_session(client: TestClient) -> None:
    res = register(client)
    assert res.status_code == 202 and "set-cookie" not in res.headers
    body = res.json()
    assert "message" in body
    login = client.post("/v1/auth/login", json={"email": GOOD["email"].lower(), "password": GOOD["password"]}, headers={"Origin": ORIGIN})
    assert login.status_code == 200 and client.get("/v1/auth/me").json()["full_name"] == "Asha Rao"
    cookie = login.headers["set-cookie"].lower()
    assert "httponly" in cookie and "samesite=lax" in cookie and "path=/" in cookie


def test_register_tutor_has_no_profile_yet(client: TestClient) -> None:
    res = register(client, role="tutor", email="t@example.com")
    assert res.status_code == 202


def test_register_normalises_email_and_blocks_duplicates(client: TestClient, db: FakeDb) -> None:
    first = register(client)
    assert first.status_code == 202
    assert next(iter(db.rows.values()))["email"] == "asha@example.com"
    dup = register(client, email="ASHA@example.com")
    assert dup.status_code == 202 and dup.json() == first.json()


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
    create_session(client)
    # Replace the cookie at the same domain/path scope. Without these attributes HTTPX adds a
    # second, hostless cookie, so the request can carry both the tampered and valid session.
    session_cookie = next(cookie for cookie in client.cookies.jar if cookie.name == "tl_session")
    client.cookies.set("tl_session", "tampered", domain=session_cookie.domain, path=session_cookie.path)
    assert sum(cookie.name == "tl_session" for cookie in client.cookies.jar) == 1
    assert client.get("/v1/auth/me").status_code == 401


def test_logout_clears_cookie(client: TestClient) -> None:
    create_session(client)
    res = client.post("/v1/auth/logout", headers={"Origin": ORIGIN})
    assert res.status_code == 204
    assert "max-age=0" in res.headers["set-cookie"].lower()
    assert client.get("/v1/auth/me").status_code == 401


def test_password_change_ends_old_sessions(client: TestClient, db: FakeDb) -> None:
    create_session(client)
    assert client.get("/v1/auth/me").status_code == 200
    from app.core.security import hash_password
    next(iter(db.rows.values()))["password_hash"] = hash_password("BrandNew123")
    assert client.get("/v1/auth/me").status_code == 401


def test_deleted_user_session_is_rejected(client: TestClient, db: FakeDb) -> None:
    create_session(client)
    db.rows.clear()
    assert client.get("/v1/auth/me").status_code == 401


def test_role_guard_and_suspended_writes(client: TestClient, db: FakeDb) -> None:
    create_session(client)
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
    assert client.post("/v1/auth/register", json={**GOOD, "email": "n@example.com"}).status_code == 202  # no Origin: allowed
    assert client.get("/v1/auth/me", headers={"Origin": "https://evil.example"}).status_code == 401  # reads are not writes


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


def test_login_ip_limit_applies_across_different_emails(db: FakeDb) -> None:
    with make_client(login_max_attempts_per_ip=2) as client:
        for email in ("first@example.com", "second@example.com"):
            failed = client.post(
                "/v1/auth/login", json={"email": email, "password": "Wrong1234"}, headers={"Origin": ORIGIN}
            )
            assert failed.status_code == 401
        blocked = client.post(
            "/v1/auth/login", json={"email": "third@example.com", "password": "Wrong1234"},
            headers={"Origin": ORIGIN},
        )
        assert blocked.status_code == 429
        assert int(blocked.headers["retry-after"]) >= 1


def test_registration_is_limited_per_ip_and_returns_retry_after(db: FakeDb) -> None:
    with make_client(registration_max_attempts_per_ip=2) as client:
        assert register(client, email="one@example.com").status_code == 202
        assert register(client, email="two@example.com").status_code == 202
        blocked = register(client, email="three@example.com")
        assert blocked.status_code == 429
        assert blocked.json()["error"]["code"] == "rate_limited"
        assert int(blocked.headers["retry-after"]) >= 1
        assert len(db.rows) == 2


def test_secure_cookie_uses_host_prefix(db: FakeDb) -> None:
    with make_client(cookie_secure=True, cookie_samesite="none") as client:
        register(client)
        res = client.post("/v1/auth/login", json={"email": GOOD["email"].lower(), "password": GOOD["password"]}, headers={"Origin": ORIGIN})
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
