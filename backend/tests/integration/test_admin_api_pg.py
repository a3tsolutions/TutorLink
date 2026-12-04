"""The seven admin endpoints end to end against REAL PostgreSQL: the real FastAPI app, the real connection pool, the
real SQL, triggers, admin-only functions (TL403) and grants. Only the cookie step is replaced: the signed-in person is
chosen by overriding `optional_user` (cookie signing is covered in tests/test_auth_flow.py)."""
from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.api.deps import optional_user
from app.core.config import Settings
from app.main import create_app
from tests.support import HEADERS, ORIGIN, Who, make_user



@pytest.fixture
def api(pg, db):
    who = Who(None)
    app = create_app(Settings(_env_file=None, database_url=pg["app"], session_secret="s" * 40, cors_origins=ORIGIN),
                     connect_database=True)

    async def fake_user():
        return who.user

    app.dependency_overrides[optional_user] = fake_user
    with TestClient(app) as client:
        yield client, who, db


def sign_in_admin(who: Who, db, **kw) -> int:
    admin = db.user("admin", **kw)
    who.user = make_user("admin", user_id=admin, account_status=kw.get("status", "active"))
    return admin


def test_lists_return_the_contract_shape_and_never_cache_or_leak_contact_details(api) -> None:
    client, who, db = api
    admin = sign_in_admin(who, db)
    tutor = db.tutor("pending_review")
    db.verification(tutor, "identity", "pending")
    review = db.review("visible")
    queue = client.get("/v1/admin/tutors")
    docs = client.get("/v1/admin/verifications/pending")
    reviews = client.get("/v1/admin/reviews")
    for res in (queue, docs, reviews):
        assert res.status_code == 200 and res.headers["cache-control"] == "no-store"
        assert "email" not in res.text and "phone" not in res.text and "password" not in res.text
    row = queue.json()[0]
    assert row["tutor_id"] == str(tutor) and row["profile_status"] == "pending_review"
    assert row["identity_status"] == "pending" and row["identity_document_reference"].startswith("https://")
    assert docs.json()[0]["tutor_id"] == str(tutor) and docs.json()[0]["verification_type"] == "identity"
    assert reviews.json()[0]["review_id"] == str(review) and reviews.json()[0]["moderation_status"] == "visible"
    assert admin  # the list functions were called with the session's id (a wrong id would be 403)


def test_pagination_and_filters(api) -> None:
    client, who, db = api
    sign_in_admin(who, db)
    for _ in range(3):
        db.tutor("pending_review")
    db.tutor("draft")
    assert len(client.get("/v1/admin/tutors?limit=2").json()) == 2
    assert len(client.get("/v1/admin/tutors?limit=2&offset=2").json()) == 1
    assert len(client.get("/v1/admin/tutors?status=draft").json()) == 1
    assert client.get("/v1/admin/tutors?status=bogus").status_code == 422
    assert len(client.get("/v1/admin/tutors?limit=1000").json()) == 3  # clamped, not an error
    hidden = db.review("hidden")
    db.review("visible")
    only_hidden = client.get("/v1/admin/reviews?moderation_status=hidden").json()
    assert [r["review_id"] for r in only_hidden] == [str(hidden)]
    assert client.get("/v1/admin/reviews?moderation_status=bogus").status_code == 422


READS = ["/v1/admin/tutors", "/v1/admin/verifications/pending", "/v1/admin/reviews"]


@pytest.mark.parametrize("path", READS)
def test_reads_401_for_anonymous_403_for_parent_tutor_and_suspended_admin(api, path) -> None:
    client, who, db = api
    assert client.get(path).status_code == 401
    for role in ("parent", "tutor"):
        who.user = make_user(role, user_id=db.user(role), tutor_id=1)
        assert client.get(path).status_code == 403
    suspended = db.user("admin", status="suspended")
    who.user = make_user("admin", user_id=suspended, account_status="suspended")
    assert client.get(path).status_code == 403  # refused by the database function (TL403), not just the route


def test_writes_401_403_and_suspended_admin_cannot_write(api) -> None:
    client, who, db = api
    tutor, review = db.tutor("pending_review"), db.review("visible")
    doc = db.verification(tutor, "identity")
    calls = [("patch", f"/v1/admin/verifications/{doc}", {"status": "approved"}),
             ("post", f"/v1/admin/tutors/{tutor}/moderation", {"decision": "approved"}),
             ("post", f"/v1/admin/tutors/{tutor}/publish", None),
             ("post", f"/v1/admin/reviews/{review}/moderation", {"decision": "hide", "reason": "x"})]
    def send(m, p, b):
        return getattr(client, m)(p, headers=HEADERS, **({} if b is None else {"json": b}))
    for m, p, b in calls:
        who.user = None
        assert send(m, p, b).status_code == 401
        for role in ("parent", "tutor"):
            who.user = make_user(role, user_id=db.user(role), tutor_id=1)
            assert send(m, p, b).status_code == 403
        suspended = db.user("admin", status="suspended")
        who.user = make_user("admin", user_id=suspended, account_status="suspended")
        assert send(m, p, b).status_code == 403
    assert db.profile_decisions(tutor) == [] and db.review_decisions(review) == []
    assert db.scalar("SELECT status FROM verification_records WHERE verification_id = %s", (doc,)) == "pending"


def test_profile_moderation_flow_uses_the_session_admin_and_keeps_history(api) -> None:
    client, who, db = api
    admin = sign_in_admin(who, db)
    tutor = db.tutor("pending_review")
    url = f"/v1/admin/tutors/{tutor}/moderation"
    assert client.post(url, headers=HEADERS, json={"decision": "rejected"}).status_code == 422  # reason needed
    assert client.post(url, headers=HEADERS, json={"decision": "rejected", "reason": "x", "admin_user_id": 1}).status_code == 422
    assert client.post(url, headers=HEADERS, json={"decision": "rejected", "reason": "Blurry ID"}).status_code == 204
    assert db.scalar("SELECT admin_user_id FROM profile_moderation_records WHERE tutor_id = %s", (tutor,)) == admin
    assert db.scalar("SELECT profile_status FROM tutor_profiles WHERE tutor_id = %s", (tutor,)) == "rejected"
    again = client.post(url, headers=HEADERS, json={"decision": "approved"})
    assert again.status_code == 409 and again.headers["cache-control"] == "no-store"
    assert db.profile_decisions(tutor) == ["rejected"]
    assert client.post("/v1/admin/tutors/999999/moderation", headers=HEADERS, json={"decision": "approved"}).status_code == 404
    assert client.post("/v1/admin/tutors/abc/moderation", headers=HEADERS, json={"decision": "approved"}).status_code == 404


def test_publication_gate_message_then_publish_then_conflict(api) -> None:
    client, who, db = api
    sign_in_admin(who, db)
    tutor = db.tutor("pending_review")
    url = f"/v1/admin/tutors/{tutor}/publish"
    gate = client.post(url, headers=HEADERS)
    assert gate.status_code == 422 and "missing" in gate.json()["error"]["message"]
    assert "Traceback" not in gate.text and "tutor_profiles" not in gate.text
    db.make_publishable(tutor)
    assert client.post(url, headers=HEADERS).status_code == 204
    assert db.scalar("SELECT profile_status FROM tutor_profiles WHERE tutor_id = %s", (tutor,)) == "published"
    assert client.post(url, headers=HEADERS).status_code == 409
    draft = db.tutor("draft")
    assert client.post(f"/v1/admin/tutors/{draft}/publish", headers=HEADERS).status_code == 409


def test_verification_decision_flow_and_immutability(api) -> None:
    client, who, db = api
    admin = sign_in_admin(who, db)
    doc = db.verification(db.tutor("pending_review"), "qualification")
    url = f"/v1/admin/verifications/{doc}"
    assert client.patch(url, headers=HEADERS, json={"status": "pending"}).status_code == 422
    assert client.patch(url, headers=HEADERS, json={"status": "approved"}).status_code == 204
    assert db.scalar("SELECT reviewed_by_admin_id FROM verification_records WHERE verification_id = %s", (doc,)) == admin
    assert client.patch(url, headers=HEADERS, json={"status": "rejected"}).status_code == 409
    assert db.scalar("SELECT status FROM verification_records WHERE verification_id = %s", (doc,)) == "approved"
    assert client.patch("/v1/admin/verifications/999999", headers=HEADERS, json={"status": "approved"}).status_code == 404
    assert client.get("/v1/admin/verifications/pending").json() == []


def test_review_moderation_flow(api) -> None:
    client, who, db = api
    sign_in_admin(who, db)
    review = db.review("visible")
    url = f"/v1/admin/reviews/{review}/moderation"
    assert client.post(url, headers=HEADERS, json={"decision": "hide"}).status_code == 422
    assert client.post(url, headers=HEADERS, json={"decision": "restore"}).status_code == 409  # not hidden yet
    assert client.post(url, headers=HEADERS, json={"decision": "hide", "reason": "Abusive"}).status_code == 204
    row = client.get("/v1/admin/reviews").json()[0]
    assert row["moderation_status"] == "hidden" and row["last_decision"] == "hide" and row["last_reason"] == "Abusive"
    assert client.post(url, headers=HEADERS, json={"decision": "hide", "reason": "Abusive"}).status_code == 409
    assert client.post(url, headers=HEADERS, json={"decision": "restore"}).status_code == 204
    assert db.review_decisions(review) == ["hide", "restore"]
    assert client.post("/v1/admin/reviews/999999/moderation", headers=HEADERS, json={"decision": "restore"}).status_code == 404


def test_foreign_origin_is_refused_on_writes(api) -> None:
    client, who, db = api
    sign_in_admin(who, db)
    tutor = db.tutor("pending_review")
    res = client.post(f"/v1/admin/tutors/{tutor}/moderation", headers={"Origin": "https://evil.example"},
                      json={"decision": "approved"})
    assert res.status_code == 403 and db.profile_decisions(tutor) == []
