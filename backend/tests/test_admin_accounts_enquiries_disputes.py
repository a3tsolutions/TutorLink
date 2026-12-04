"""Admin accounts, enquiry overview and dispute list through the real FastAPI app with fake repository functions.

No database: only the HTTP layer, guards, service rules and response models run. The SQL is checked for shape at the end.
"""
import asyncio
from types import SimpleNamespace

import pytest
from psycopg.pq import TransactionStatus

from app.repositories import admin
from tests.support import HEADERS, FakeConn, Who, build_client, make_user

ADMIN = make_user("admin", user_id=7001)
TARGET = 55

ACCOUNT_ROW = {
    "user_id": 55, "full_name": "Asha Rao", "role": "parent", "account_status": "active",
    "created_at": "2026-10-01T09:00:00+00:00",
}
ENQUIRY_ROW = {
    "enquiry_id": 301, "status": "Pending", "created_at": "2026-11-02T09:00:00+00:00",
    "updated_at": "2026-11-02T09:30:00+00:00", "tutor_id": 7, "tutor_name": "Tanvi Shah",
    "parent_name": "Asha Rao", "subjects": ["Mathematics", "Science"], "pending_cancellation": False,
}
DISPUTE_ROW = {
    "interaction_id": 41, "enquiry_id": 301, "interaction_type": "ONGOING_TUITION", "interaction_status": "Active",
    "dispute_status": "Disputed", "tutor_id": 7, "tutor_name": "Tanvi Shah", "parent_name": "Asha Rao",
    "reported_at": "2026-11-03T09:00:00+00:00", "confirmed_at": "2026-11-03T10:00:00+00:00",
}
# Columns a careless query might return; none may reach the browser.
LEAKS = {"email": "leak@example.com", "phone": "+910000000000", "password_hash": "x", "message": "private text",
         "student_name": "Riya", "document_reference": "verifications/1/id.pdf"}


@pytest.fixture
def repo(monkeypatch):
    s = SimpleNamespace(calls=[], accounts=[ACCOUNT_ROW], enquiries=[ENQUIRY_ROW], disputes=[DISPUTE_ROW],
                        locked={"role": "parent", "account_status": "active"}, updated=True,
                        active_admins=[ADMIN.user_id])

    async def list_accounts(conn, **kw):
        s.calls.append(("list_accounts", kw))
        return [dict(r, **LEAKS) for r in s.accounts]

    async def list_enquiries(conn, **kw):
        s.calls.append(("list_enquiries", kw))
        return [dict(r, **LEAKS) for r in s.enquiries]

    async def list_disputes(conn, **kw):
        s.calls.append(("list_disputes", kw))
        return [dict(r, **LEAKS) for r in s.disputes]

    async def lock_active_admins(conn):
        s.calls.append(("lock_active_admins", {}))
        return list(s.active_admins)

    async def lock_account(conn, user_id):
        s.calls.append(("lock_account", {"user_id": user_id}))
        return s.locked

    async def update_account_status(conn, **kw):
        s.calls.append(("update_account_status", kw))
        return s.updated

    for fn in (list_accounts, list_enquiries, list_disputes, lock_active_admins, lock_account, update_account_status):
        monkeypatch.setattr(admin, fn.__name__, fn)
    s.names = lambda: [name for name, _ in s.calls]
    return s


@pytest.fixture
def who() -> Who:
    return Who(ADMIN)


@pytest.fixture
def conn() -> FakeConn:
    return FakeConn()


@pytest.fixture
def client(repo, who, conn):
    yield from build_client(who, conn)


READ_URLS = ["/v1/admin/accounts", "/v1/admin/enquiries", "/v1/admin/disputes"]
SUSPENDED_ADMIN = make_user("admin", user_id=7001, account_status="suspended")


# ---------- access control (every new route) ----------


@pytest.mark.parametrize("url", READ_URLS)
def test_reads_require_sign_in(client, repo, who, url):
    who.user = None
    assert client.get(url, headers=HEADERS).status_code == 401
    assert repo.calls == []


@pytest.mark.parametrize("url", READ_URLS)
@pytest.mark.parametrize("role", ["parent", "tutor"])
def test_reads_refuse_parents_and_tutors(client, repo, who, url, role):
    who.user = make_user(role, tutor_id=900)
    assert client.get(url, headers=HEADERS).status_code == 403
    assert repo.calls == []


@pytest.mark.parametrize("url", READ_URLS)
def test_reads_refuse_a_suspended_admin(client, repo, who, url):
    who.user = SUSPENDED_ADMIN
    assert client.get(url, headers=HEADERS).status_code == 403
    assert repo.calls == []


def test_status_change_requires_sign_in_and_the_admin_role(client, repo, who):
    body = {"account_status": "suspended"}
    who.user = None
    assert client.patch(f"/v1/admin/accounts/{TARGET}", headers=HEADERS, json=body).status_code == 401
    for role in ("parent", "tutor"):
        who.user = make_user(role, tutor_id=900)
        assert client.patch(f"/v1/admin/accounts/{TARGET}", headers=HEADERS, json=body).status_code == 403
    who.user = SUSPENDED_ADMIN
    assert client.patch(f"/v1/admin/accounts/{TARGET}", headers=HEADERS, json=body).status_code == 403
    assert repo.calls == []


def test_a_foreign_origin_cannot_change_an_account(client, repo):
    response = client.patch(f"/v1/admin/accounts/{TARGET}", headers={"Origin": "https://evil.example"},
                            json={"account_status": "suspended"})
    assert response.status_code == 403
    assert repo.calls == []


# ---------- accounts ----------


def test_accounts_list_returns_only_safe_fields(client, repo):
    response = client.get("/v1/admin/accounts", headers=HEADERS)

    assert response.status_code == 200
    (row,) = response.json()
    assert set(row) == {"user_id", "full_name", "role", "account_status", "created_at"}
    assert row["user_id"] == "55"
    for secret in LEAKS.values():
        assert secret not in response.text
    assert response.headers["cache-control"] == "no-store"
    assert repo.calls == [("list_accounts", {"role": None, "account_status": None, "limit": 20, "offset": 0})]


def test_accounts_filters_and_paging_are_passed_and_clamped(client, repo):
    client.get("/v1/admin/accounts?role=tutor&account_status=suspended&limit=9999&offset=-1", headers=HEADERS)

    assert repo.calls[-1] == ("list_accounts", {"role": "tutor", "account_status": "suspended", "limit": 100, "offset": 0})


@pytest.mark.parametrize("query", ["role=superuser", "account_status=banned"])
def test_accounts_reject_unknown_filter_values(client, repo, query):
    assert client.get(f"/v1/admin/accounts?{query}", headers=HEADERS).status_code == 422
    assert repo.calls == []


def test_accounts_empty_result_is_200(client, repo):
    repo.accounts = []
    response = client.get("/v1/admin/accounts", headers=HEADERS)
    assert (response.status_code, response.json()) == (200, [])


@pytest.mark.parametrize("current,new", [("active", "suspended"), ("suspended", "active")])
def test_admin_can_suspend_and_reactivate_a_parent_or_tutor(client, repo, conn, current, new):
    repo.locked = {"role": "tutor", "account_status": current}

    response = client.patch(f"/v1/admin/accounts/{TARGET}", headers=HEADERS, json={"account_status": new})

    assert response.status_code == 204
    assert repo.calls == [
        ("lock_active_admins", {}),
        ("lock_account", {"user_id": TARGET}),
        ("update_account_status", {"user_id": TARGET, "account_status": new}),
    ]
    assert conn.transactions == 1


def test_an_admin_cannot_change_their_own_account(client, repo):
    response = client.patch(f"/v1/admin/accounts/{ADMIN.user_id}", headers=HEADERS, json={"account_status": "suspended"})

    assert response.status_code == 403
    assert repo.calls == []


@pytest.mark.parametrize("current,new,active", [
    ("active", "suspended", [ADMIN.user_id, TARGET]),
    ("suspended", "active", [ADMIN.user_id]),
])
def test_another_admin_can_be_suspended_and_reactivated(client, repo, conn, current, new, active):
    repo.locked = {"role": "admin", "account_status": current}
    repo.active_admins = active

    response = client.patch(f"/v1/admin/accounts/{TARGET}", headers=HEADERS, json={"account_status": new})

    assert response.status_code == 204
    assert repo.calls[-1] == ("update_account_status", {"user_id": TARGET, "account_status": new})
    assert conn.transactions == 1


def test_the_last_active_admin_cannot_be_suspended(client, repo, conn):
    # The caller was suspended after the request started, leaving only the target active under the lock.
    repo.locked = {"role": "admin", "account_status": "active"}
    repo.active_admins = [TARGET]

    response = client.patch(f"/v1/admin/accounts/{TARGET}", headers=HEADERS, json={"account_status": "suspended"})

    assert response.status_code == 409
    assert "last active admin" in response.text
    assert "update_account_status" not in repo.names()
    assert conn.rolled_back == 1


def test_a_caller_suspended_while_waiting_for_the_lock_changes_nothing(client, repo, conn):
    repo.active_admins = [9999]

    response = client.patch(f"/v1/admin/accounts/{TARGET}", headers=HEADERS, json={"account_status": "suspended"})

    assert response.status_code == 403
    assert "update_account_status" not in repo.names()
    assert conn.rolled_back == 1


def test_unknown_account_is_404(client, repo):
    repo.locked = None
    response = client.patch("/v1/admin/accounts/999", headers=HEADERS, json={"account_status": "suspended"})
    assert response.status_code == 404
    assert "update_account_status" not in repo.names()


@pytest.mark.parametrize("raw", ["abc", "0", "-3", "99999999999999999999"])
def test_an_impossible_account_id_is_404_without_touching_the_database(client, repo, raw):
    response = client.patch(f"/v1/admin/accounts/{raw}", headers=HEADERS, json={"account_status": "suspended"})
    assert response.status_code == 404
    assert repo.calls == []


def test_setting_the_state_an_account_already_has_is_409(client, repo):
    repo.locked = {"role": "parent", "account_status": "suspended"}

    response = client.patch(f"/v1/admin/accounts/{TARGET}", headers=HEADERS, json={"account_status": "suspended"})

    assert response.status_code == 409
    assert "update_account_status" not in repo.names()


@pytest.mark.parametrize("body", [
    {"account_status": "banned"},
    {"account_status": "suspended", "role": "admin"},
    {"role": "admin"},
    {},
])
def test_only_the_account_status_can_be_sent(client, repo, body):
    response = client.patch(f"/v1/admin/accounts/{TARGET}", headers=HEADERS, json=body)
    assert response.status_code == 422
    assert repo.calls == []


# ---------- enquiry overview ----------


def test_enquiry_overview_returns_only_overview_fields(client, repo):
    response = client.get("/v1/admin/enquiries", headers=HEADERS)

    assert response.status_code == 200
    (row,) = response.json()
    assert set(row) == {"enquiry_id", "status", "created_at", "updated_at", "tutor_id", "tutor_name", "parent_name",
                        "subjects", "pending_cancellation"}
    assert row["enquiry_id"] == "301" and row["subjects"] == ["Mathematics", "Science"]
    for secret in LEAKS.values():
        assert secret not in response.text
    assert repo.calls == [("list_enquiries", {"status": None, "limit": 20, "offset": 0})]


def test_enquiry_status_filter_and_paging(client, repo):
    client.get("/v1/admin/enquiries?status=Accepted&limit=50&offset=100", headers=HEADERS)
    assert repo.calls[-1] == ("list_enquiries", {"status": "Accepted", "limit": 50, "offset": 100})


def test_enquiry_status_must_be_a_real_status(client, repo):
    assert client.get("/v1/admin/enquiries?status=Archived", headers=HEADERS).status_code == 422
    assert repo.calls == []


def test_enquiry_overview_empty_result_is_200(client, repo):
    repo.enquiries = []
    assert client.get("/v1/admin/enquiries", headers=HEADERS).json() == []


def test_enquiry_overview_is_read_only(client):
    assert client.patch("/v1/admin/enquiries/301", headers=HEADERS, json={"status": "Closed"}).status_code in (404, 405)
    assert client.delete("/v1/admin/enquiries/301", headers=HEADERS).status_code in (404, 405)


# ---------- disputes ----------


def test_disputes_default_to_open_ones_and_return_only_safe_fields(client, repo):
    response = client.get("/v1/admin/disputes", headers=HEADERS)

    assert response.status_code == 200
    (row,) = response.json()
    assert set(row) == {"interaction_id", "enquiry_id", "interaction_type", "interaction_status", "dispute_status",
                        "tutor_id", "tutor_name", "parent_name", "reported_at", "confirmed_at"}
    assert row["interaction_id"] == "41"
    for secret in LEAKS.values():
        assert secret not in response.text
    assert repo.calls == [("list_disputes", {"dispute_status": "Disputed", "limit": 20, "offset": 0})]


def test_resolved_disputes_can_be_listed(client, repo):
    repo.disputes = [dict(DISPUTE_ROW, dispute_status="Resolved")]

    response = client.get("/v1/admin/disputes?dispute_status=Resolved", headers=HEADERS)

    assert response.json()[0]["dispute_status"] == "Resolved"
    assert repo.calls[-1][1]["dispute_status"] == "Resolved"


def test_a_lesson_with_no_dispute_cannot_be_listed(client, repo):
    assert client.get("/v1/admin/disputes?dispute_status=None", headers=HEADERS).status_code == 422
    assert repo.calls == []


def test_disputes_empty_result_is_200(client, repo):
    repo.disputes = []
    assert client.get("/v1/admin/disputes", headers=HEADERS).json() == []


@pytest.mark.parametrize(("method", "path"), [
    ("get", "/v1/admin/disputes/cases"),
    ("get", "/v1/admin/disputes/cases/41"),
    ("post", "/v1/admin/disputes/enquiries/301"),
    ("post", "/v1/admin/disputes/cases/41/review"),
    ("post", "/v1/admin/disputes/cases/41/decision"),
])
@pytest.mark.parametrize("role", ["parent", "tutor"])
def test_dispute_case_admin_routes_refuse_participants(client, repo, who, method, path, role):
    who.user = make_user(role, user_id=55, tutor_id=7 if role == "tutor" else None)
    request = getattr(client, method)
    response = request(path, headers=HEADERS) if method == "get" else request(path, headers=HEADERS, json={})
    assert response.status_code == 403
    assert repo.calls == []


@pytest.mark.parametrize("method,path", [
    ("patch", "/v1/admin/disputes/41"),
    ("post", "/v1/admin/disputes/41/resolve"),
    ("post", "/v1/admin/disputes/41/resolution"),
    ("put", "/v1/admin/disputes/41"),
])
def test_no_route_resolves_a_dispute(client, repo, method, path):
    """The schema gives no rule for who may resolve a dispute, so nothing may offer to."""
    response = getattr(client, method)(path, headers=HEADERS, json={"dispute_status": "Resolved"})
    assert response.status_code in (404, 405)
    assert repo.calls == []


# ---------- SQL shape ----------


class _Cursor:
    def __init__(self):
        self.query, self.params = "", None

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    async def execute(self, query, params):
        self.query = " ".join(str(query).split()).lower()
        self.params = params

    async def fetchall(self):
        return []


class _Conn:
    def __init__(self, cursor):
        self._cursor = cursor

    def cursor(self, *, row_factory):
        return self._cursor


def _run(coro_fn, **kw):
    cursor = _Cursor()
    asyncio.run(coro_fn(_Conn(cursor), **kw))
    return cursor


def test_account_query_never_selects_contact_or_credential_columns():
    cursor = _run(admin.list_accounts, role="parent", account_status=None, limit=10, offset=20)

    assert cursor.query.startswith("select user_id, full_name, role, account_status, created_at from users")
    for private in ("email", "phone", "password_hash"):
        assert private not in cursor.query
    assert cursor.query.endswith("limit %s offset %s")
    assert cursor.params == ("parent", "parent", None, None, 10, 20)


def test_enquiry_query_never_selects_message_student_or_contact_columns():
    cursor = _run(admin.list_enquiries, status="Pending", limit=10, offset=0)

    for private in ("e.message", "student_name", "email", "phone", "password_hash"):
        assert private not in cursor.query
    assert "order by e.updated_at desc, e.enquiry_id desc" in cursor.query
    assert cursor.params == ("Pending", "Pending", 10, 0)


def test_active_admin_rows_are_locked_in_a_fixed_order():
    class _LockCursor(_Cursor):
        async def execute(self, query, params=None):
            await super().execute(query, params)

        async def fetchall(self):
            return [(1,), (2,)]

    cursor = _LockCursor()
    conn = SimpleNamespace(cursor=lambda: cursor, info=SimpleNamespace(transaction_status=TransactionStatus.INTRANS))

    assert asyncio.run(admin.lock_active_admins(conn)) == [1, 2]
    assert "where role = 'admin' and account_status = 'active'" in cursor.query
    assert cursor.query.endswith("order by user_id for update")


def test_dispute_query_is_filtered_by_dispute_status_and_selects_no_contact_columns():
    cursor = _run(admin.list_disputes, dispute_status="Disputed", limit=10, offset=0)

    assert "where ti.dispute_status = %s" in cursor.query
    for private in ("email", "phone", "password_hash", "student_name"):
        assert private not in cursor.query
    assert cursor.params == ("Disputed", 10, 0)
