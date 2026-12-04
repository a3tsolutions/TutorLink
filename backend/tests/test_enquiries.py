"""Phase 4a: enquiry inbox, thread, create, respond, withdraw, close, through the real app with a fake repository.

The database triggers (state machine, published tutors only, subjects the tutor teaches) are NOT run here. These
tests prove what the backend adds on top: who may ask, ownership, 404 for strangers, one transaction per write,
and readable errors.
"""
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.repositories import enquiries
from tests.support import (
    HEADERS,
    FakeConn,
    FakeDbError,
    Who,
    build_client,
    foreign_key_violation,
    make_user,
    unique_violation,
)

PARENT_USER, TUTOR_USER = 10, 20

INBOX_ROW = {
    "enquiry_id": 5, "my_role": "parent", "status": "Pending", "message": "Need Maths help",
    "created_at": "2026-11-01T10:00:00+00:00", "updated_at": "2026-11-01T10:00:00+00:00",
    "student_id": 31, "student_name": "Riya", "board_name": "CBSE", "grade_name": "Class 3",
    "tutor_id": 7, "tutor_name": "Tanvi Shah", "parent_name": "Asha Rao", "other_party_name": "Tanvi Shah",
    "subjects": ["Maths"], "last_response_type": None, "last_response_text": None, "last_response_at": None,
    "pending_cancellation": False,
}

THREAD = {
    "enquiry": {k: v for k, v in INBOX_ROW.items() if k in {
        "enquiry_id", "status", "message", "created_at", "updated_at", "student_id", "student_name",
        "board_name", "grade_name", "tutor_id", "tutor_name", "parent_name", "my_role"}},
    "subjects": [{"subject_id": 12, "subject_name": "Maths"}],
    "responses": [{"response_id": 1, "responder_user_id": 20, "responder_name": "Tanvi Shah",
                   "response_type": "Accepted", "response_text": "Happy to help", "created_at": "2026-11-02T09:00:00+00:00"}],
    "cancellation_requests": [{"cancellation_request_id": 2, "requested_by_user_id": 10, "status": "Pending",
                               "reason": None, "requested_at": "2026-11-03T09:00:00+00:00",
                               "responded_by_user_id": None, "responded_at": None}],
    "interactions": [{"interaction_id": 3, "interaction_type": "TRIAL_LESSON", "interaction_status": "Scheduled",
                      "reported_by_user_id": 20, "reported_at": "2026-11-04T09:00:00+00:00",
                      "confirmed_by_user_id": None, "confirmed_at": None, "dispute_status": "None"}],
    "reviews": [{"review_id": 4, "interaction_id": 3, "rating": 5, "review_text": "Great",
                 "moderation_status": "visible", "created_at": "2026-11-05T09:00:00+00:00"}],
}
THREAD["enquiry"]["email"] = "leak@example.com"  # must never be returned even if a function started to include it

CREATE = {"tutor_id": 7, "student_id": 31, "subject_ids": [12, 13, 12], "message": "  Need Maths help  "}


class Recorder:
    def __init__(self) -> None:
        self.calls: list[tuple[str, dict[str, Any]]] = []
        self.status = "Pending"
        self.parties_exist = True
        self.status_changes_row = True  # False simulates someone else changing the status first
        self.fail_on_insert_enquiry: Exception | None = None
        self.fail_on_insert_subjects: Exception | None = None
        self.fail_on_response: Exception | None = None

    def seen(self, name: str) -> dict[str, Any]:
        return next(args for call, args in self.calls if call == name)

    def names(self) -> list[str]:
        return [call for call, _ in self.calls]


@pytest.fixture
def rec(monkeypatch) -> Recorder:
    r = Recorder()

    async def list_my_enquiries(conn, **kw):
        r.calls.append(("inbox", kw))
        return [dict(INBOX_ROW, parent_email="leak@example.com")]

    async def get_enquiry_thread(conn, *, user_id, enquiry_id):
        r.calls.append(("thread", {"user_id": user_id, "enquiry_id": enquiry_id}))
        if enquiry_id == 404:
            raise FakeDbError("TL404")
        return THREAD

    async def get_enquiry_parties(conn, enquiry_id):
        r.calls.append(("parties", {"enquiry_id": enquiry_id}))
        if not r.parties_exist or enquiry_id == 404:
            return None
        return {"status": r.status, "parent_user_id": PARENT_USER, "tutor_user_id": TUTOR_USER}

    async def insert_enquiry(conn, **kw):
        if r.fail_on_insert_enquiry:
            raise r.fail_on_insert_enquiry
        r.calls.append(("insert_enquiry", kw))
        return 55

    async def insert_enquiry_subjects(conn, enquiry_id, subject_ids):
        if r.fail_on_insert_subjects:
            raise r.fail_on_insert_subjects
        r.calls.append(("insert_subjects", {"enquiry_id": enquiry_id, "subject_ids": subject_ids}))

    async def insert_enquiry_response(conn, **kw):
        if r.fail_on_response:
            raise r.fail_on_response
        r.calls.append(("insert_response", kw))

    async def set_status_if(conn, **kw):
        r.calls.append(("set_status", kw))
        return r.status_changes_row

    for fn in (list_my_enquiries, get_enquiry_thread, get_enquiry_parties, insert_enquiry,
               insert_enquiry_subjects, insert_enquiry_response, set_status_if):
        monkeypatch.setattr(enquiries, fn.__name__, fn)
    return r


@pytest.fixture
def who() -> Who:
    return Who(make_user("parent", user_id=PARENT_USER))


@pytest.fixture
def conn() -> FakeConn:
    return FakeConn()


@pytest.fixture
def client(rec, who, conn):
    yield from build_client(who, conn)


def as_tutor(who: Who) -> None:
    who.user = make_user("tutor", user_id=TUTOR_USER, tutor_id=7)


# ---------- inbox ----------

def test_inbox_for_a_parent_passes_the_session_user_and_defaults(client: TestClient, rec: Recorder) -> None:
    res = client.get("/v1/me/enquiries")
    assert res.status_code == 200
    assert rec.seen("inbox") == {"user_id": PARENT_USER, "status": None, "limit": 20, "offset": 0}
    row = res.json()[0]
    assert row["enquiry_id"] == "5" and row["student_id"] == "31" and row["tutor_id"] == "7"
    assert row["my_role"] == "parent" and row["subjects"] == ["Maths"] and row["pending_cancellation"] is False
    assert "parent_email" not in row and "leak@example.com" not in res.text
    assert "needs_my_action" not in row  # not in the database contract, never invented


def test_inbox_works_for_a_tutor(client: TestClient, who: Who, rec: Recorder) -> None:
    as_tutor(who)
    assert client.get("/v1/me/enquiries", params={"status": "Pending"}).status_code == 200
    assert rec.seen("inbox")["user_id"] == TUTOR_USER and rec.seen("inbox")["status"] == "Pending"


def test_inbox_paging_is_clamped(client: TestClient, rec: Recorder) -> None:
    client.get("/v1/me/enquiries", params={"limit": 1000, "offset": -4})
    assert rec.seen("inbox")["limit"] == 100 and rec.seen("inbox")["offset"] == 0
    rec.calls.clear()
    client.get("/v1/me/enquiries", params={"limit": 0, "offset": 9})
    assert rec.seen("inbox")["limit"] == 1 and rec.seen("inbox")["offset"] == 9


@pytest.mark.parametrize("params, field", [({"status": "Bogus"}, "status"), ({"limit": "many"}, "limit")])
def test_inbox_validation_names_the_field(client: TestClient, params: dict[str, Any], field: str) -> None:
    res = client.get("/v1/me/enquiries", params=params)
    assert res.status_code == 422 and field in res.json()["error"]["fields"]


def test_inbox_needs_sign_in_and_refuses_admins(client: TestClient, who: Who) -> None:
    who.user = None
    assert client.get("/v1/me/enquiries").status_code == 401
    who.user = make_user("admin", user_id=1)
    assert client.get("/v1/me/enquiries").status_code == 403


# ---------- thread ----------

def test_thread_has_every_section_with_string_ids_and_no_private_fields(client: TestClient, rec: Recorder) -> None:
    res = client.get("/v1/me/enquiries/5")
    assert res.status_code == 200
    assert rec.seen("thread") == {"user_id": PARENT_USER, "enquiry_id": 5}
    body = res.json()
    assert set(body) == {"enquiry", "subjects", "responses", "cancellation_requests", "interactions", "reviews"}
    assert body["enquiry"]["enquiry_id"] == "5" and body["enquiry"]["my_role"] == "parent"
    assert body["subjects"] == [{"subject_id": "12", "subject_name": "Maths"}]
    assert body["responses"][0]["response_id"] == "1" and body["responses"][0]["responder_user_id"] == "20"
    assert body["cancellation_requests"][0]["cancellation_request_id"] == "2"
    assert body["cancellation_requests"][0]["responded_by_user_id"] is None
    assert body["interactions"][0]["interaction_id"] == "3" and body["interactions"][0]["dispute_status"] == "None"
    assert body["reviews"][0]["review_id"] == "4" and body["reviews"][0]["rating"] == 5
    assert "email" not in body["enquiry"] and "leak@example.com" not in res.text


def test_thread_of_someone_elses_enquiry_is_404_without_database_text(client: TestClient) -> None:
    res = client.get("/v1/me/enquiries/404")  # the fake raises TL404, as the database does for strangers
    assert res.status_code == 404 and res.json()["error"]["code"] == "not_found"
    assert "private database detail" not in res.text


@pytest.mark.parametrize("raw", ["abc", "0", "-3", "1.5", "99999999999999999999"])
def test_thread_ids_that_cannot_exist_are_404_before_the_database(client: TestClient, rec: Recorder, raw: str) -> None:
    assert client.get(f"/v1/me/enquiries/{raw}").status_code == 404
    assert not rec.calls


# ---------- create ----------

def test_create_enquiry_is_one_transaction_with_the_parent_from_the_session(
    client: TestClient, rec: Recorder, conn: FakeConn
) -> None:
    res = client.post("/v1/enquiries", json=CREATE, headers=HEADERS)
    assert res.status_code == 201 and res.json() == {"enquiry_id": "55"}
    assert rec.seen("insert_enquiry") == {"parent_profile_id": 500, "student_id": 31, "tutor_id": 7, "message": "Need Maths help"}
    assert rec.seen("insert_subjects") == {"enquiry_id": 55, "subject_ids": [12, 13]}  # repeats dropped
    assert conn.transactions == 1


def test_create_enquiry_never_accepts_a_parent_id_from_the_browser(client: TestClient, rec: Recorder) -> None:
    res = client.post("/v1/enquiries", json={**CREATE, "parent_profile_id": 999}, headers=HEADERS)
    assert res.status_code == 422 and "parent_profile_id" in res.json()["error"]["fields"] and not rec.calls


@pytest.mark.parametrize(
    "changes, field",
    [
        ({"message": "   "}, "message"),
        ({"message": "x" * 2001}, "message"),
        ({"subject_ids": []}, "subject_ids"),
        ({"tutor_id": 0}, "tutor_id"),
        ({"student_id": "abc"}, "student_id"),
        ({"subject_ids": [0]}, "subject_ids.0"),
    ],
)
def test_create_enquiry_validation_names_the_field(client: TestClient, rec: Recorder, changes: dict[str, Any], field: str) -> None:
    res = client.post("/v1/enquiries", json={**CREATE, **changes}, headers=HEADERS)
    assert res.status_code == 422 and field in res.json()["error"]["fields"] and not rec.calls


def test_second_active_enquiry_for_the_same_tutor_is_409(client: TestClient, rec: Recorder, conn: FakeConn) -> None:
    rec.fail_on_insert_enquiry = unique_violation("uq_enquiry_active_pair")
    res = client.post("/v1/enquiries", json=CREATE, headers=HEADERS)
    assert res.status_code == 409 and res.json()["error"]["code"] == "duplicate"
    assert "active enquiry" in res.json()["error"]["message"] and "private database detail" not in res.text
    assert conn.rolled_back == 1


def test_enquiry_for_a_student_that_is_not_yours_names_the_field(client: TestClient, rec: Recorder) -> None:
    rec.fail_on_insert_enquiry = foreign_key_violation("fk_enquiry_student_owner")
    res = client.post("/v1/enquiries", json=CREATE, headers=HEADERS)
    assert res.status_code == 422 and "student_id" in res.json()["error"]["fields"]


def test_enquiry_subject_that_does_not_exist_rolls_back_and_names_the_field(client: TestClient, rec: Recorder, conn: FakeConn) -> None:
    rec.fail_on_insert_subjects = foreign_key_violation("enquiry_subjects_subject_id_fkey")
    res = client.post("/v1/enquiries", json=CREATE, headers=HEADERS)
    assert res.status_code == 422 and "subject_ids" in res.json()["error"]["fields"]
    assert conn.rolled_back == 1 and conn.transactions == 0


def test_enquiry_rule_from_a_trigger_is_shown_to_the_person(client: TestClient, rec: Recorder) -> None:
    rec.fail_on_insert_subjects = FakeDbError("23514", "Subject 13 is not taught by the tutor of enquiry 55")
    res = client.post("/v1/enquiries", json=CREATE, headers=HEADERS)
    assert res.status_code == 422 and "not taught by the tutor" in res.json()["error"]["message"]


def test_only_parents_can_create_and_suspended_parents_cannot(client: TestClient, who: Who, rec: Recorder) -> None:
    as_tutor(who)
    assert client.post("/v1/enquiries", json=CREATE, headers=HEADERS).status_code == 403
    who.user = make_user("parent", user_id=PARENT_USER, account_status="suspended")
    assert client.post("/v1/enquiries", json=CREATE, headers=HEADERS).status_code == 403
    who.user = make_user("parent", user_id=PARENT_USER, parent_profile_id=None)
    assert client.post("/v1/enquiries", json=CREATE, headers=HEADERS).status_code == 404
    assert not rec.calls


# ---------- respond ----------

def test_tutor_accepts_a_pending_enquiry(client: TestClient, who: Who, rec: Recorder, conn: FakeConn) -> None:
    as_tutor(who)
    res = client.post("/v1/enquiries/5/responses", json={"response_type": "Accepted", "response_text": "  Happy to help "}, headers=HEADERS)
    assert res.status_code == 204
    assert rec.seen("insert_response") == {
        "enquiry_id": 5, "responder_user_id": TUTOR_USER, "response_type": "Accepted", "response_text": "Happy to help"}
    assert conn.transactions == 1


def test_tutor_can_decline_without_text(client: TestClient, who: Who, rec: Recorder) -> None:
    as_tutor(who)
    assert client.post("/v1/enquiries/5/responses", json={"response_type": "Declined"}, headers=HEADERS).status_code == 204
    assert rec.seen("insert_response")["response_text"] is None


def test_parent_cannot_accept_or_decline(client: TestClient, rec: Recorder) -> None:
    for kind in ("Accepted", "Declined"):
        res = client.post("/v1/enquiries/5/responses", json={"response_type": kind}, headers=HEADERS)
        assert res.status_code == 403 and "tutor" in res.json()["error"]["message"]
    assert "insert_response" not in rec.names()


def test_either_party_can_send_a_message_but_not_an_empty_one(client: TestClient, who: Who, rec: Recorder) -> None:
    rec.status = "Accepted"
    assert client.post("/v1/enquiries/5/responses", json={"response_type": "Message", "response_text": "Hello"}, headers=HEADERS).status_code == 204
    assert rec.seen("insert_response")["responder_user_id"] == PARENT_USER
    as_tutor(who)
    assert client.post("/v1/enquiries/5/responses", json={"response_type": "Message", "response_text": "Hi"}, headers=HEADERS).status_code == 204
    empty = client.post("/v1/enquiries/5/responses", json={"response_type": "Message", "response_text": "  "}, headers=HEADERS)
    assert empty.status_code == 422 and "response_text" in empty.json()["error"]["fields"]


@pytest.mark.parametrize("status", ["Pending", "Declined", "Cancelled", "Closed"])
def test_messages_are_only_for_accepted_enquiries(client: TestClient, who: Who, rec: Recorder, status: str) -> None:
    rec.status = status
    for tutor in (False, True):
        if tutor:
            as_tutor(who)
        res = client.post("/v1/enquiries/5/responses", json={"response_type": "Message", "response_text": "Hello"}, headers=HEADERS)
        assert res.status_code == 409 and "accepts" in res.json()["error"]["message"]
    assert "insert_response" not in rec.names()


def test_the_tutor_can_still_add_a_note_when_accepting_or_declining(client: TestClient, who: Who, rec: Recorder) -> None:
    as_tutor(who)  # status is Pending
    for kind in ("Accepted", "Declined"):
        res = client.post("/v1/enquiries/5/responses", json={"response_type": kind, "response_text": "Note"}, headers=HEADERS)
        assert res.status_code == 204


def test_a_stranger_cannot_respond_and_cannot_tell_the_enquiry_exists(client: TestClient, who: Who, rec: Recorder) -> None:
    who.user = make_user("parent", user_id=99, parent_profile_id=900)
    res = client.post("/v1/enquiries/5/responses", json={"response_type": "Message", "response_text": "Hi"}, headers=HEADERS)
    assert res.status_code == 404 and "insert_response" not in rec.names()
    missing = client.post("/v1/enquiries/404/responses", json={"response_type": "Message", "response_text": "Hi"}, headers=HEADERS)
    assert missing.status_code == 404 and missing.json() == res.json()


def test_a_database_rule_on_responses_is_shown(client: TestClient, who: Who, rec: Recorder) -> None:
    as_tutor(who)
    rec.fail_on_response = FakeDbError("23514", "Only a Pending enquiry can be accepted or declined")
    res = client.post("/v1/enquiries/5/responses", json={"response_type": "Accepted"}, headers=HEADERS)
    assert res.status_code == 422 and "Only a Pending enquiry" in res.json()["error"]["message"]


def test_response_validation_and_extra_fields(client: TestClient, rec: Recorder) -> None:
    assert client.post("/v1/enquiries/5/responses", json={"response_type": "Shout"}, headers=HEADERS).status_code == 422
    extra = client.post("/v1/enquiries/5/responses", json={"response_type": "Message", "response_text": "x", "responder_user_id": 20}, headers=HEADERS)
    assert extra.status_code == 422 and "responder_user_id" in extra.json()["error"]["fields"]
    assert not rec.calls


def test_suspended_users_cannot_respond(client: TestClient, who: Who, rec: Recorder) -> None:
    who.user = make_user("tutor", user_id=TUTOR_USER, tutor_id=7, account_status="suspended")
    assert client.post("/v1/enquiries/5/responses", json={"response_type": "Accepted"}, headers=HEADERS).status_code == 403
    assert not rec.calls


# ---------- withdraw ----------

def test_parent_withdraws_a_pending_enquiry(client: TestClient, rec: Recorder, conn: FakeConn) -> None:
    res = client.post("/v1/enquiries/5/withdraw", headers=HEADERS)
    assert res.status_code == 204
    assert rec.seen("set_status") == {"enquiry_id": 5, "from_status": "Pending", "to_status": "Cancelled"}
    assert conn.transactions == 1


def test_tutor_cannot_withdraw(client: TestClient, who: Who, rec: Recorder) -> None:
    as_tutor(who)
    assert client.post("/v1/enquiries/5/withdraw", headers=HEADERS).status_code == 403
    assert "set_status" not in rec.names()


@pytest.mark.parametrize("status", ["Accepted", "Declined", "Cancelled", "Closed"])
def test_only_a_pending_enquiry_can_be_withdrawn(client: TestClient, rec: Recorder, status: str) -> None:
    rec.status = status
    res = client.post("/v1/enquiries/5/withdraw", headers=HEADERS)
    assert res.status_code == 409 and "pending" in res.json()["error"]["message"].lower()
    assert "set_status" not in rec.names()


def test_withdraw_loses_a_race_with_the_tutor_replying(client: TestClient, rec: Recorder) -> None:
    rec.status_changes_row = False  # the tutor accepted between our read and our update
    res = client.post("/v1/enquiries/5/withdraw", headers=HEADERS)
    assert res.status_code == 409


def test_withdraw_of_a_strangers_enquiry_is_404(client: TestClient, who: Who) -> None:
    who.user = make_user("parent", user_id=99, parent_profile_id=900)
    assert client.post("/v1/enquiries/5/withdraw", headers=HEADERS).status_code == 404


# ---------- close ----------

@pytest.mark.parametrize("role", ["parent", "tutor"])
def test_either_party_can_close_an_accepted_enquiry(client: TestClient, who: Who, rec: Recorder, role: str) -> None:
    rec.status = "Accepted"
    if role == "tutor":
        as_tutor(who)
    res = client.post("/v1/enquiries/5/close", headers=HEADERS)
    assert res.status_code == 204
    assert rec.seen("set_status") == {"enquiry_id": 5, "from_status": "Accepted", "to_status": "Closed"}


@pytest.mark.parametrize("status", ["Pending", "Declined", "Cancelled", "Closed"])
def test_only_an_accepted_enquiry_can_be_closed(client: TestClient, rec: Recorder, status: str) -> None:
    rec.status = status
    res = client.post("/v1/enquiries/5/close", headers=HEADERS)
    assert res.status_code == 409 and "accepted" in res.json()["error"]["message"].lower()
    assert "set_status" not in rec.names()


def test_close_by_a_stranger_is_404_and_close_race_is_409(client: TestClient, who: Who, rec: Recorder) -> None:
    rec.status = "Accepted"
    rec.status_changes_row = False
    assert client.post("/v1/enquiries/5/close", headers=HEADERS).status_code == 409
    who.user = make_user("parent", user_id=99, parent_profile_id=900)
    assert client.post("/v1/enquiries/5/close", headers=HEADERS).status_code == 404


def test_admins_and_signed_out_visitors_cannot_use_enquiry_actions(client: TestClient, who: Who, rec: Recorder) -> None:
    for user, expected in ((None, 401), (make_user("admin", user_id=1), 403)):
        who.user = user
        assert client.post("/v1/enquiries/5/withdraw", headers=HEADERS).status_code == expected
        assert client.post("/v1/enquiries/5/close", headers=HEADERS).status_code == expected
        assert client.post("/v1/enquiries/5/responses", json={"response_type": "Message", "response_text": "x"}, headers=HEADERS).status_code == expected
    assert not rec.calls


def test_enquiry_writes_from_a_foreign_origin_are_refused(client: TestClient, rec: Recorder) -> None:
    res = client.post("/v1/enquiries/5/withdraw", headers={"Origin": "https://evil.example"})
    assert res.status_code == 403 and not rec.calls
