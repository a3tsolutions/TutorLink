"""GET /v1/me/reviews: the signed-in parent's own reviews, through the real FastAPI app with a fake repository.

No database: the SQL itself is only checked for its shape (the ownership filter and paging), the rest runs through the
real routes, guards, service and response model.
"""
import asyncio
from types import SimpleNamespace

import pytest

from app.repositories import reviews
from tests.support import HEADERS, FakeConn, Who, build_client, make_user

ROW = {
    "review_id": 91,
    "tutor_id": 7,
    "tutor_name": "Tanvi Shah",
    "rating": 5,
    "review_text": "Patient and clear.",
    "moderation_status": "visible",
    "created_at": "2026-11-01T10:00:00+00:00",
}
HIDDEN_ROW = dict(ROW, review_id=90, moderation_status="hidden", review_text=None)


@pytest.fixture
def repo(monkeypatch):
    state = SimpleNamespace(calls=[], rows=[ROW, HIDDEN_ROW])

    async def list_reviews_by_parent(conn, **kw):
        state.calls.append(kw)
        # Extra columns a careless query might return must never reach the browser.
        return [dict(r, parent_profile_id=500, email="leak@example.com", password_hash="x") for r in state.rows]

    monkeypatch.setattr(reviews, "list_reviews_by_parent", list_reviews_by_parent)
    return state


@pytest.fixture
def who() -> Who:
    return Who(make_user("parent", parent_profile_id=500))


@pytest.fixture
def client(repo, who):
    yield from build_client(who, FakeConn())


def test_returns_own_reviews_including_hidden_with_string_ids_and_no_private_fields(client, repo):
    response = client.get("/v1/me/reviews", headers=HEADERS)

    assert response.status_code == 200
    body = response.json()
    assert [r["review_id"] for r in body] == ["91", "90"]
    assert body[0]["tutor_id"] == "7"
    assert body[0]["tutor_name"] == "Tanvi Shah"
    assert body[1]["moderation_status"] == "hidden"
    for row in body:
        assert set(row) == {"review_id", "tutor_id", "tutor_name", "rating", "review_text", "moderation_status", "created_at"}
    assert "leak@example.com" not in response.text
    assert response.headers["cache-control"] == "no-store"


def test_uses_the_session_parent_profile_and_ignores_client_supplied_ids(client, repo):
    response = client.get("/v1/me/reviews?parent_profile_id=999&user_id=1&parent_id=999", headers=HEADERS)

    assert response.status_code == 200
    assert repo.calls == [{"parent_profile_id": 500, "limit": 100, "offset": 0}]


def test_another_parent_signed_in_only_ever_queries_their_own_profile(client, repo, who):
    who.user = make_user("parent", user_id=11, parent_profile_id=777)

    client.get("/v1/me/reviews", headers=HEADERS)

    assert repo.calls[-1]["parent_profile_id"] == 777


def test_empty_list_is_200_not_an_error(client, repo):
    repo.rows = []

    response = client.get("/v1/me/reviews", headers=HEADERS)

    assert response.status_code == 200
    assert response.json() == []


def test_paging_is_clamped(client, repo):
    client.get("/v1/me/reviews?limit=100000&offset=-5", headers=HEADERS)

    assert repo.calls[-1] == {"parent_profile_id": 500, "limit": 100, "offset": 0}


def test_requires_sign_in(client, repo, who):
    who.user = None

    response = client.get("/v1/me/reviews", headers=HEADERS)

    assert response.status_code == 401
    assert repo.calls == []


@pytest.mark.parametrize("role", ["tutor", "admin"])
def test_other_roles_are_refused(client, repo, who, role):
    who.user = make_user(role, tutor_id=900)

    response = client.get("/v1/me/reviews", headers=HEADERS)

    assert response.status_code == 403
    assert repo.calls == []


def test_a_parent_without_a_profile_gets_404(client, repo, who):
    who.user = make_user("parent", parent_profile_id=None)

    response = client.get("/v1/me/reviews", headers=HEADERS)

    assert response.status_code == 404
    assert repo.calls == []


def test_a_suspended_parent_can_still_read_their_reviews(client, repo, who):
    who.user = make_user("parent", parent_profile_id=500, account_status="suspended")

    assert client.get("/v1/me/reviews", headers=HEADERS).status_code == 200


def test_the_endpoint_is_read_only(client):
    assert client.post("/v1/me/reviews", headers=HEADERS, json={"rating": 5}).status_code == 405
    assert client.delete("/v1/me/reviews", headers=HEADERS).status_code == 405


# ---------- SQL shape ----------


class _Cursor:
    def __init__(self, rows):
        self.rows, self.query, self.params = rows, "", None

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    async def execute(self, query, params):
        self.query = " ".join(str(query).split()).lower()
        self.params = params

    async def fetchall(self):
        return self.rows


class _Conn:
    def __init__(self, cursor):
        self._cursor = cursor

    def cursor(self, *, row_factory):
        return self._cursor


def test_query_is_filtered_by_the_parent_profile_and_paged():
    cursor = _Cursor([ROW])

    result = asyncio.run(reviews.list_reviews_by_parent(_Conn(cursor), parent_profile_id=500, limit=25, offset=50))

    assert result == [ROW]
    assert "where r.parent_profile_id = %s" in cursor.query
    assert "order by r.created_at desc, r.review_id desc" in cursor.query
    assert cursor.query.endswith("limit %s offset %s")
    assert cursor.params == (500, 25, 50)
    for private in ("email", "phone", "password_hash"):
        assert private not in cursor.query
