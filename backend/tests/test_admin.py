"""Phase 6: admin lists, document decisions, profile moderation, publication and review moderation, through the real
FastAPI app with a fake repository. MOCKED: no database, so the real SQL, locks, triggers and TL403 are NOT exercised
here; see tests/integration/ for the real PostgreSQL tests."""
from datetime import datetime, timezone
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.repositories import admin as repo
from tests.support import (
    HEADERS,
    FakeConn,
    FakeDbError,
    FakeStorage,
    Who,
    build_client,
    check_violation_text,
    make_user,
)

NOW = datetime(2026, 11, 1, 9, 0, tzinfo=timezone.utc)
ADMIN_ID = 7001

QUEUE_ROW = {
    "tutor_id": 12, "full_name": "Tanvi Shah", "profile_status": "pending_review", "submitted_for_review_at": NOW,
    "identity_status": "pending", "identity_document_reference": "https://drive.example/id",
    "qualification_status": None, "qualification_document_reference": None,
    "latest_decision": None, "latest_decision_at": None,
}
DOC_ROW = {"verification_id": 31, "tutor_id": 12, "tutor_name": "Tanvi Shah", "verification_type": "identity",
           "document_reference": "https://drive.example/id"}
REVIEW_ROW = {"review_id": 44, "tutor_id": 12, "tutor_name": "Tanvi Shah", "parent_name": "A Parent", "rating": 4,
              "review_text": "Good", "moderation_status": "visible", "created_at": NOW, "dispute_status": "None",
              "last_decision": None, "last_reason": None}


class Recorder:
    def __init__(self) -> None:
        self.calls: list[tuple[str, dict[str, Any]]] = []
        self.fail: dict[str, Exception] = {}
        self.result: dict[str, Any] = {}

    def seen(self, name: str) -> dict[str, Any]:
        return next(kw for call, kw in self.calls if call == name)


@pytest.fixture
def rec(monkeypatch) -> Recorder:
    r = Recorder()
    defaults = {
        "list_tutor_queue": [QUEUE_ROW], "list_pending_verifications": [DOC_ROW], "list_reviews": [REVIEW_ROW],
        "list_tutor_trial_pairs": [{"tutor_id": 12, "tutor_name": "Tanvi Shah", "distinct_parent_tutor_pairs": 2}],
        "verification_document_row": {"verification_id": 31, "tutor_id": 12, "verification_type": "identity",
                                      "document_reference": "verifications/12/identity/" + "a" * 32 + ".pdf"},
        "decide_verification": True, "verification_status": "approved",
        "lock_profile": {"profile_status": "pending_review", "submitted_for_review_at": NOW},
        "profile_decided_since": False, "insert_profile_moderation": None,
        "publish_profile": True, "profile_status": "published",
        "lock_review": "visible", "insert_review_moderation": None, "review_moderation_status": "hidden",
    }
    for name, default in defaults.items():
        r.result[name] = default

        def make(n):
            async def fn(conn, *args, **kw):
                if n in r.fail:
                    raise r.fail[n]
                r.calls.append((n, {"args": args, **kw}))
                return r.result[n]
            fn.__name__ = n
            return fn

        monkeypatch.setattr(repo, name, make(name))
    return r


@pytest.fixture
def who() -> Who:
    return Who(make_user("admin", user_id=ADMIN_ID))


@pytest.fixture
def storage():
    return FakeStorage()


@pytest.fixture
def client(rec, who, monkeypatch, storage):
    async def document_row(conn, verification_id):
        rec.calls.append(("verification_document_row", {"verification_id": verification_id}))
        return rec.result["verification_document_row"]
    monkeypatch.setattr(repo, "verification_document_row", document_row)
    yield from build_client(who, FakeConn(), storage)


READS = ["/v1/admin/tutors", "/v1/admin/verifications/pending", "/v1/admin/reviews", "/v1/admin/trial-pairs/tutors"]
WRITES = [
    ("patch", "/v1/admin/verifications/31", {"status": "approved"}),
    ("post", "/v1/admin/tutors/12/moderation", {"decision": "approved"}),
    ("post", "/v1/admin/tutors/12/publish", None),
    ("post", "/v1/admin/reviews/44/moderation", {"decision": "restore"}),
]


def send(client: TestClient, method: str, path: str, body: Any = None, headers: dict | None = None):
    kw = {} if body is None else {"json": body}
    return getattr(client, method)(path, headers=HEADERS if headers is None else headers, **kw)


# ---------- access ----------

@pytest.mark.parametrize("path", READS)
def test_reads_are_admin_only(client, who, rec, path) -> None:
    who.user = None
    assert client.get(path).status_code == 401
    for role in ("parent", "tutor"):
        who.user = make_user(role, tutor_id=900)
        assert client.get(path).status_code == 403
    assert rec.calls == []


@pytest.mark.parametrize("method,path,body", WRITES)
def test_writes_are_admin_only_and_refuse_suspended_admins(client, who, rec, method, path, body) -> None:
    who.user = None
    assert send(client, method, path, body).status_code == 401
    for role in ("parent", "tutor"):
        who.user = make_user(role, tutor_id=900)
        assert send(client, method, path, body).status_code == 403
    who.user = make_user("admin", user_id=ADMIN_ID, account_status="suspended")
    assert send(client, method, path, body).status_code == 403
    assert rec.calls == []


@pytest.mark.parametrize("method,path,body", WRITES)
def test_foreign_origin_is_refused(client, rec, method, path, body) -> None:
    assert send(client, method, path, body, {"Origin": "https://evil.example"}).status_code == 403
    assert rec.calls == []


# ---------- lists ----------

def test_queue_defaults_to_pending_review_and_passes_session_admin_id(client, rec) -> None:
    res = client.get("/v1/admin/tutors")
    assert res.status_code == 200
    kw = rec.seen("list_tutor_queue")
    assert (kw["admin_user_id"], kw["status"], kw["limit"], kw["offset"]) == (ADMIN_ID, "pending_review", 20, 0)
    row = res.json()[0]
    assert row["tutor_id"] == "12" and row["identity_document_reference"] == "https://drive.example/id"
    assert res.headers["cache-control"] == "no-store"


def test_queue_accepts_each_status_the_frontend_sends_and_rejects_others(client, rec) -> None:
    for status in ("pending_review", "changes_requested", "rejected", "published"):
        assert client.get("/v1/admin/tutors", params={"status": status}).status_code == 200
        assert rec.calls[-1][1]["status"] == status
    assert client.get("/v1/admin/tutors", params={"status": "bogus"}).status_code == 422


def test_paging_is_clamped_and_an_admin_id_in_the_query_is_ignored(client, rec) -> None:
    client.get("/v1/admin/verifications/pending", params={"limit": 5000, "offset": -4, "admin_user_id": 1})
    kw = rec.seen("list_pending_verifications")
    assert (kw["admin_user_id"], kw["limit"], kw["offset"]) == (ADMIN_ID, 100, 0)


def test_tutor_trial_pairs_returns_rows_and_clamps_paging(client, rec) -> None:
    response = client.get("/v1/admin/trial-pairs/tutors", params={"limit": 5000, "offset": -4})
    assert response.status_code == 200
    assert response.json() == [{"tutor_id": "12", "tutor_name": "Tanvi Shah", "distinct_parent_tutor_pairs": 2}]
    kwargs = rec.seen("list_tutor_trial_pairs")
    assert (kwargs["limit"], kwargs["offset"]) == (100, 0)


def test_suspended_admin_cannot_list_tutor_trial_pairs(client, who, rec) -> None:
    who.user = make_user("admin", user_id=ADMIN_ID, account_status="suspended")
    response = client.get("/v1/admin/trial-pairs/tutors")
    assert response.status_code == 403 and rec.calls == []


def test_admin_receives_a_short_lived_view_url_for_the_matching_private_file(client, storage, rec) -> None:
    key = rec.result["verification_document_row"]["document_reference"]
    storage.objects[key] = (b"%PDF-1.7", "application/pdf")
    response = client.get("/v1/admin/verifications/31/document", headers=HEADERS)
    assert response.status_code == 200 and response.headers["cache-control"] == "no-store"
    assert response.json() == {"url": f"https://storage.example/signed/{key}?expires=60", "expires_in": 60}
    assert storage.calls == [("sign", key)]


def test_non_admin_cannot_request_a_document_url(client, who, storage) -> None:
    who.user = make_user("tutor", tutor_id=12)
    response = client.get("/v1/admin/verifications/31/document", headers=HEADERS)
    assert response.status_code == 403 and storage.calls == []


def test_suspended_admin_cannot_request_a_document_url(client, who, storage, rec) -> None:
    who.user = make_user("admin", user_id=ADMIN_ID, account_status="suspended")
    response = client.get("/v1/admin/verifications/31/document", headers=HEADERS)
    assert response.status_code == 403 and storage.calls == [] and rec.calls == []


@pytest.mark.parametrize("tutor_id,verification_type,reference", [
    (12, "identity", "verifications/13/identity/" + "a" * 32 + ".pdf"),
    (12, "identity", "verifications/12/qualification/" + "a" * 32 + ".pdf"),
    (13, "identity", "verifications/12/identity/" + "a" * 32 + ".pdf"),
    (12, "qualification", "verifications/12/identity/" + "a" * 32 + ".pdf"),
    (12, "identity", "https://files.example/private.pdf"),
])
def test_document_url_rejects_mismatched_tutor_type_or_object_key(
    client, rec, storage, tutor_id, verification_type, reference
) -> None:
    rec.result["verification_document_row"] = {
        "verification_id": 31,
        "tutor_id": tutor_id,
        "verification_type": verification_type,
        "document_reference": reference,
    }
    response = client.get("/v1/admin/verifications/31/document", headers=HEADERS)
    assert response.status_code == 404 and storage.calls == []


def test_review_filter(client, rec) -> None:
    res = client.get("/v1/admin/reviews", params={"moderation_status": "hidden"})
    assert res.status_code == 200 and rec.seen("list_reviews")["moderation_status"] == "hidden"
    assert res.json()[0]["review_id"] == "44"
    assert client.get("/v1/admin/reviews", params={"moderation_status": "x"}).status_code == 422


def test_database_admin_refusal_becomes_403(client, rec) -> None:
    rec.fail["list_tutor_queue"] = FakeDbError("TL403", "Admin access required")
    res = client.get("/v1/admin/tutors")
    assert res.status_code == 403 and "private" not in res.text


# ---------- verification decision ----------

@pytest.mark.parametrize("status", ["approved", "rejected"])
def test_decide_verification(client, rec, status) -> None:
    res = send(client, "patch", "/v1/admin/verifications/31", {"status": status})
    assert res.status_code == 204
    kw = rec.seen("decide_verification")
    assert (kw["admin_user_id"], kw["verification_id"], kw["status"]) == (ADMIN_ID, 31, status)


@pytest.mark.parametrize("body", [{"status": "pending"}, {"status": "x"}, {}, {"status": "approved", "reviewed_by_admin_id": 1}])
def test_decide_verification_rejects_bad_bodies(client, rec, body) -> None:
    assert send(client, "patch", "/v1/admin/verifications/31", body).status_code == 422
    assert rec.calls == []


def test_decide_verification_conflict_and_not_found(client, rec) -> None:
    rec.result["decide_verification"] = False
    res = send(client, "patch", "/v1/admin/verifications/31", {"status": "rejected"})
    assert res.status_code == 409 and "already approved" in res.json()["error"]["message"]
    rec.result["verification_status"] = None
    assert send(client, "patch", "/v1/admin/verifications/31", {"status": "rejected"}).status_code == 404


@pytest.mark.parametrize("bad", ["abc", "0", "-3", "99999999999999999999", "1.5"])
def test_malformed_ids_are_404(client, rec, bad) -> None:
    for method, path, body in WRITES:
        url = path.rsplit("/", 2)[0] + f"/{bad}/" + path.rsplit("/", 1)[1] if path.count("/") == 5 else path.rsplit("/", 1)[0] + f"/{bad}"
        assert send(client, method, url, body).status_code == 404
    assert rec.calls == []


# ---------- profile moderation ----------

def test_approve_needs_no_reason_and_is_only_for_pending_review(client, rec) -> None:
    assert send(client, "post", "/v1/admin/tutors/12/moderation", {"decision": "approved"}).status_code == 204
    kw = rec.seen("insert_profile_moderation")
    assert (kw["admin_user_id"], kw["tutor_id"], kw["reason"]) == (ADMIN_ID, 12, None)
    assert [c for c, _ in rec.calls] == ["lock_profile", "profile_decided_since", "insert_profile_moderation"]


def test_approve_is_refused_outside_pending_review(client, rec) -> None:
    for status in ("draft", "published", "rejected", "changes_requested"):
        rec.result["lock_profile"] = {"profile_status": status, "submitted_for_review_at": NOW}
        assert send(client, "post", "/v1/admin/tutors/12/moderation", {"decision": "approved"}).status_code == 409
    assert "insert_profile_moderation" not in [c for c, _ in rec.calls]


@pytest.mark.parametrize("decision", ["rejected", "changes_requested"])
@pytest.mark.parametrize("reason", [None, "", "   "])
def test_reject_and_changes_need_a_reason(client, rec, decision, reason) -> None:
    res = send(client, "post", "/v1/admin/tutors/12/moderation", {"decision": decision, "reason": reason})
    assert res.status_code == 422 and "reason" in res.json()["error"]["fields"]
    assert rec.calls == []


def test_reason_is_trimmed_and_capped(client, rec) -> None:
    ok = send(client, "post", "/v1/admin/tutors/12/moderation", {"decision": "rejected", "reason": "  Blurry ID  "})
    assert ok.status_code == 204 and rec.seen("insert_profile_moderation")["reason"] == "Blurry ID"
    long = send(client, "post", "/v1/admin/tutors/12/moderation", {"decision": "rejected", "reason": "x" * 1001})
    assert long.status_code == 422


@pytest.mark.parametrize("body", [{"decision": "published"}, {"decision": "approved", "admin_user_id": 5}, {}])
def test_profile_moderation_rejects_bad_bodies(client, rec, body) -> None:
    assert send(client, "post", "/v1/admin/tutors/12/moderation", body).status_code == 422
    assert rec.calls == []


def test_profile_moderation_conflict_and_not_found(client, rec) -> None:
    rec.result["lock_profile"] = {"profile_status": "draft", "submitted_for_review_at": None}
    assert send(client, "post", "/v1/admin/tutors/12/moderation", {"decision": "approved"}).status_code == 409
    rec.result["lock_profile"] = None
    assert send(client, "post", "/v1/admin/tutors/12/moderation", {"decision": "approved"}).status_code == 404
    assert "insert_profile_moderation" not in [c for c, _ in rec.calls]


def test_second_approval_in_the_same_review_cycle_is_a_conflict(client, rec) -> None:
    rec.result["profile_decided_since"] = True
    res = send(client, "post", "/v1/admin/tutors/12/moderation", {"decision": "approved"})
    assert res.status_code == 409 and "already has an admin decision" in res.json()["error"]["message"]
    assert "insert_profile_moderation" not in [c for c, _ in rec.calls]


@pytest.mark.parametrize("decision", ["rejected", "changes_requested"])
def test_an_approved_submission_can_still_be_rejected_or_sent_back(client, rec, decision) -> None:
    rec.result["profile_decided_since"] = True  # already approved in this cycle
    res = send(client, "post", "/v1/admin/tutors/12/moderation", {"decision": decision, "reason": "Found a problem"})
    assert res.status_code == 204 and rec.seen("insert_profile_moderation")["decision"] == decision


def test_a_published_profile_can_still_be_taken_down(client, rec) -> None:
    rec.result["lock_profile"] = {"profile_status": "published", "submitted_for_review_at": NOW}
    rec.result["profile_decided_since"] = True  # its approval is in the current cycle; irrelevant once published
    res = send(client, "post", "/v1/admin/tutors/12/moderation", {"decision": "rejected", "reason": "Complaint"})
    assert res.status_code == 204
    assert "profile_decided_since" not in [c for c, _ in rec.calls]


# ---------- publish ----------

def test_publish(client, rec) -> None:
    assert send(client, "post", "/v1/admin/tutors/12/publish").status_code == 204
    assert [c for c, _ in rec.calls] == ["publish_profile"]
    assert rec.seen("publish_profile")["args"] == (12,)


def test_publish_wrong_state_and_unknown_tutor(client, rec) -> None:
    rec.result["publish_profile"] = False
    res = send(client, "post", "/v1/admin/tutors/12/publish")
    assert res.status_code == 409 and "published" in res.json()["error"]["message"]
    rec.result["profile_status"] = None
    assert send(client, "post", "/v1/admin/tutors/12/publish").status_code == 404


def test_publish_gate_message_is_shown_as_written(client, rec) -> None:
    rec.fail["publish_profile"] = check_violation_text(
        "Cannot publish tutor 12: missing qualification verification, active fee option"
    )
    res = send(client, "post", "/v1/admin/tutors/12/publish")
    assert res.status_code == 422
    assert "qualification verification" in res.json()["error"]["message"]


# ---------- review moderation ----------

def test_hide_needs_a_reason_restore_does_not(client, rec) -> None:
    assert send(client, "post", "/v1/admin/reviews/44/moderation", {"decision": "hide"}).status_code == 422
    assert send(client, "post", "/v1/admin/reviews/44/moderation", {"decision": "hide", "reason": " "}).status_code == 422
    assert rec.calls == []
    assert send(client, "post", "/v1/admin/reviews/44/moderation", {"decision": "hide", "reason": "Abusive"}).status_code == 204
    kw = rec.seen("insert_review_moderation")
    assert (kw["admin_user_id"], kw["review_id"], kw["decision"]) == (ADMIN_ID, 44, "hide")
    rec.result["lock_review"] = "hidden"
    assert send(client, "post", "/v1/admin/reviews/44/moderation", {"decision": "restore"}).status_code == 204
    assert rec.calls[-1][1]["decision"] == "restore"


def test_review_moderation_conflict_and_not_found(client, rec) -> None:
    rec.result["lock_review"] = "visible"  # restore needs a hidden review
    res = send(client, "post", "/v1/admin/reviews/44/moderation", {"decision": "restore"})
    assert res.status_code == 409 and "already visible" in res.json()["error"]["message"]
    rec.result["lock_review"] = "hidden"  # hide needs a visible review
    res = send(client, "post", "/v1/admin/reviews/44/moderation", {"decision": "hide", "reason": "Abusive"})
    assert res.status_code == 409 and "already hidden" in res.json()["error"]["message"]
    rec.result["lock_review"] = None
    assert send(client, "post", "/v1/admin/reviews/44/moderation", {"decision": "restore"}).status_code == 404
    assert "insert_review_moderation" not in [c for c, _ in rec.calls]


@pytest.mark.parametrize("body", [{"decision": "delete"}, {"decision": "restore", "admin_user_id": 1}])
def test_review_moderation_rejects_bad_bodies(client, rec, body) -> None:
    assert send(client, "post", "/v1/admin/reviews/44/moderation", body).status_code == 422
    assert rec.calls == []


# ---------- errors never leak ----------

def test_unexpected_database_error_is_generic(client, rec) -> None:
    rec.fail["decide_verification"] = FakeDbError("XX000", "relation secret_table")
    res = send(client, "patch", "/v1/admin/verifications/31", {"status": "approved"})
    assert res.status_code == 500 and "secret_table" not in res.text and "private" not in res.text
