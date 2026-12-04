"""Phase 4b: cancellation requests, lessons (interactions) and reviews, through the real app with fake repositories.

The database triggers (Accepted-only cancellations, qualifying statuses for reviews, one review per lesson, ...) are
NOT run here. These tests prove what the backend adds: who may do what, 404 for strangers, one transaction per write,
guarded updates that lose races with 409, parent and tutor ids that come from the database, and readable errors.
"""
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.repositories import enquiries, enquiry_cancellation_requests, reviews, tuition_interactions
from tests.support import HEADERS, FakeConn, FakeDbError, Who, build_client, make_user, unique_violation

PARENT_USER, TUTOR_USER = 10, 20
PARENT_PROFILE, TUTOR_ID = 500, 7


class Recorder:
    def __init__(self) -> None:
        self.calls: list[tuple[str, dict[str, Any]]] = []
        # enquiry
        self.enquiry_status = "Accepted"
        # cancellation request
        self.cancel = {"status": "Pending", "requested_by_user_id": PARENT_USER}
        self.decide_changes_row = True
        self.fail_on_cancel_insert: Exception | None = None
        # interaction
        self.interaction: dict[str, Any] = {
            "interaction_type": "ONGOING_TUITION", "interaction_status": "Active",
            "reported_by_user_id": TUTOR_USER, "confirmed_by_user_id": None, "dispute_status": "None",
        }
        self.trial_result = "proposed"
        self.update_changes_row = True
        self.confirm_changes_row = True
        self.fail_on_interaction_insert: Exception | None = None
        # review
        self.fail_on_review: Exception | None = None

    def seen(self, name: str) -> dict[str, Any]:
        return next(args for call, args in self.calls if call == name)

    def names(self) -> list[str]:
        return [call for call, _ in self.calls]


@pytest.fixture
def rec(monkeypatch) -> Recorder:
    r = Recorder()

    async def get_enquiry_parties(conn, enquiry_id):
        if enquiry_id == 404:
            return None
        return {"status": r.enquiry_status, "parent_user_id": PARENT_USER, "tutor_user_id": TUTOR_USER}

    async def get_cancellation_request(conn, cancellation_request_id):
        if cancellation_request_id == 404:
            return None
        return {"cancellation_request_id": cancellation_request_id, "enquiry_id": 5, "enquiry_status": r.enquiry_status,
                "parent_user_id": PARENT_USER, "tutor_user_id": TUTOR_USER, **r.cancel}

    async def insert_cancellation_request(conn, **kw):
        if r.fail_on_cancel_insert:
            raise r.fail_on_cancel_insert
        r.calls.append(("insert_cancellation", kw))
        return 61

    async def decide_cancellation_request(conn, **kw):
        r.calls.append(("decide_cancellation", kw))
        return r.decide_changes_row

    async def get_interaction(conn, interaction_id):
        if interaction_id == 404:
            return None
        return {"interaction_id": interaction_id, "enquiry_id": 5, "enquiry_status": r.enquiry_status,
                "parent_profile_id": PARENT_PROFILE, "tutor_id": TUTOR_ID,
                "parent_user_id": PARENT_USER, "tutor_user_id": TUTOR_USER,
                "trial_scheduled_at": None, "trial_schedule_proposed_by_user_id": None,
                "trial_schedule_confirmed_by_user_id": None, "trial_schedule_confirmed_at": None,
                "trial_outcome": None, "trial_outcome_proposed": None,
                "trial_outcome_proposed_by_user_id": None, "trial_outcome_confirmer_user_id": None,
                "trial_outcome_confirmed_at": None, **r.interaction}

    async def insert_interaction(conn, **kw):
        if r.fail_on_interaction_insert:
            raise r.fail_on_interaction_insert
        r.calls.append(("insert_interaction", kw))
        return 71

    async def update_interaction_status(conn, **kw):
        r.calls.append(("update_status", kw))
        return r.update_changes_row

    async def confirm_interaction(conn, **kw):
        r.calls.append(("confirm", kw))
        return r.confirm_changes_row

    async def insert_trial_schedule(conn, **kw):
        r.calls.append(("insert_trial_schedule", kw)); return 72

    async def replace_trial_schedule(conn, **kw):
        r.calls.append(("replace_trial_schedule", kw)); return True

    async def confirm_trial_schedule(conn, **kw):
        r.calls.append(("confirm_trial_schedule", kw)); return True

    async def record_trial_outcome(conn, **kw):
        r.calls.append(("record_trial_outcome", kw)); return r.trial_result

    async def insert_review(conn, **kw):
        if r.fail_on_review:
            raise r.fail_on_review
        r.calls.append(("insert_review", kw))
        return 81

    monkeypatch.setattr(enquiries, "get_enquiry_parties", get_enquiry_parties)
    for module, fns in (
        (enquiry_cancellation_requests, (get_cancellation_request, insert_cancellation_request, decide_cancellation_request)),
        (tuition_interactions, (get_interaction, insert_interaction, update_interaction_status, confirm_interaction,
                                insert_trial_schedule, replace_trial_schedule, confirm_trial_schedule, record_trial_outcome)),
        (reviews, (insert_review,)),
    ):
        for fn in fns:
            monkeypatch.setattr(module, fn.__name__, fn)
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
    who.user = make_user("tutor", user_id=TUTOR_USER, tutor_id=TUTOR_ID)


def as_stranger(who: Who) -> None:
    who.user = make_user("parent", user_id=99, parent_profile_id=900)


# ---------- request a cancellation ----------

@pytest.mark.parametrize("role", ["parent", "tutor"])
def test_either_party_can_request_cancellation_of_an_accepted_enquiry(
    client: TestClient, who: Who, rec: Recorder, conn: FakeConn, role: str
) -> None:
    if role == "tutor":
        as_tutor(who)
    res = client.post("/v1/enquiries/5/cancellation-requests", json={"reason": "  Moving away  "}, headers=HEADERS)
    assert res.status_code == 204
    assert rec.seen("insert_cancellation") == {
        "enquiry_id": 5, "requested_by_user_id": PARENT_USER if role == "parent" else TUTOR_USER, "reason": "Moving away"}
    assert conn.transactions == 1


def test_cancellation_reason_is_optional_and_blank_becomes_null(client: TestClient, rec: Recorder) -> None:
    assert client.post("/v1/enquiries/5/cancellation-requests", json={}, headers=HEADERS).status_code == 204
    assert rec.seen("insert_cancellation")["reason"] is None
    rec.calls.clear()
    client.post("/v1/enquiries/5/cancellation-requests", json={"reason": "   "}, headers=HEADERS)
    assert rec.seen("insert_cancellation")["reason"] is None


def test_cancellation_request_validation_and_extra_fields(client: TestClient, rec: Recorder) -> None:
    long = client.post("/v1/enquiries/5/cancellation-requests", json={"reason": "x" * 501}, headers=HEADERS)
    assert long.status_code == 422 and "reason" in long.json()["error"]["fields"]
    extra = client.post("/v1/enquiries/5/cancellation-requests", json={"requested_by_user_id": 20}, headers=HEADERS)
    assert extra.status_code == 422 and "requested_by_user_id" in extra.json()["error"]["fields"]
    assert not rec.calls


@pytest.mark.parametrize("status", ["Pending", "Declined", "Cancelled", "Closed"])
def test_only_an_accepted_enquiry_can_have_a_cancellation_request(client: TestClient, rec: Recorder, status: str) -> None:
    rec.enquiry_status = status
    res = client.post("/v1/enquiries/5/cancellation-requests", json={}, headers=HEADERS)
    assert res.status_code == 409 and "accepted" in res.json()["error"]["message"].lower()
    assert "insert_cancellation" not in rec.names()


def test_second_pending_request_is_a_readable_409(client: TestClient, rec: Recorder, conn: FakeConn) -> None:
    rec.fail_on_cancel_insert = unique_violation("uq_cancel_one_pending")
    res = client.post("/v1/enquiries/5/cancellation-requests", json={}, headers=HEADERS)
    assert res.status_code == 409 and res.json()["error"]["code"] == "duplicate"
    assert "already waiting" in res.json()["error"]["message"] and "private database detail" not in res.text
    assert conn.rolled_back == 1


def test_stranger_cannot_request_cancellation_and_cannot_tell_the_enquiry_exists(client: TestClient, who: Who, rec: Recorder) -> None:
    as_stranger(who)
    res = client.post("/v1/enquiries/5/cancellation-requests", json={}, headers=HEADERS)
    missing = client.post("/v1/enquiries/404/cancellation-requests", json={}, headers=HEADERS)
    assert res.status_code == 404 and missing.status_code == 404 and res.json() == missing.json()
    assert not rec.calls


# ---------- decide a cancellation request ----------

def test_other_party_confirms_a_cancellation(client: TestClient, who: Who, rec: Recorder, conn: FakeConn) -> None:
    as_tutor(who)  # the parent asked (default)
    res = client.post("/v1/cancellation-requests/61/decision", json={"decision": "Confirmed"}, headers=HEADERS)
    assert res.status_code == 204
    assert rec.seen("decide_cancellation") == {
        "cancellation_request_id": 61, "status": "Confirmed", "responded_by_user_id": TUTOR_USER}
    assert conn.transactions == 1


def test_other_party_can_reject(client: TestClient, who: Who, rec: Recorder) -> None:
    as_tutor(who)
    assert client.post("/v1/cancellation-requests/61/decision", json={"decision": "Rejected"}, headers=HEADERS).status_code == 204
    assert rec.seen("decide_cancellation")["status"] == "Rejected"


def test_the_requester_cannot_answer_their_own_request(client: TestClient, rec: Recorder) -> None:
    res = client.post("/v1/cancellation-requests/61/decision", json={"decision": "Confirmed"}, headers=HEADERS)
    assert res.status_code == 403 and "other party" in res.json()["error"]["message"]
    assert "decide_cancellation" not in rec.names()


@pytest.mark.parametrize("decision", ["Pending", "Cancelled", "confirmed", ""])
def test_decision_must_be_confirmed_or_rejected(client: TestClient, who: Who, rec: Recorder, decision: str) -> None:
    as_tutor(who)
    res = client.post("/v1/cancellation-requests/61/decision", json={"decision": decision}, headers=HEADERS)
    assert res.status_code == 422 and "decision" in res.json()["error"]["fields"] and not rec.calls


@pytest.mark.parametrize("status", ["Confirmed", "Rejected"])
def test_an_answered_request_cannot_be_answered_again(client: TestClient, who: Who, rec: Recorder, status: str) -> None:
    as_tutor(who)
    rec.cancel["status"] = status
    res = client.post("/v1/cancellation-requests/61/decision", json={"decision": "Confirmed"}, headers=HEADERS)
    assert res.status_code == 409 and "already" in res.json()["error"]["message"]
    assert "decide_cancellation" not in rec.names()


def test_decision_needs_the_enquiry_to_still_be_accepted(client: TestClient, who: Who, rec: Recorder) -> None:
    as_tutor(who)
    rec.enquiry_status = "Closed"
    assert client.post("/v1/cancellation-requests/61/decision", json={"decision": "Confirmed"}, headers=HEADERS).status_code == 409


def test_decision_loses_a_race_with_the_other_party_answering(client: TestClient, who: Who, rec: Recorder) -> None:
    as_tutor(who)
    rec.decide_changes_row = False
    assert client.post("/v1/cancellation-requests/61/decision", json={"decision": "Confirmed"}, headers=HEADERS).status_code == 409


def test_stranger_decision_is_404_and_ids_that_cannot_exist_never_reach_the_database(client: TestClient, who: Who, rec: Recorder) -> None:
    as_stranger(who)
    assert client.post("/v1/cancellation-requests/61/decision", json={"decision": "Confirmed"}, headers=HEADERS).status_code == 404
    assert client.post("/v1/cancellation-requests/404/decision", json={"decision": "Confirmed"}, headers=HEADERS).status_code == 404
    for raw in ("abc", "0", "-1", "1.5", "99999999999999999999"):
        assert client.post(f"/v1/cancellation-requests/{raw}/decision", json={"decision": "Confirmed"}, headers=HEADERS).status_code == 404
    assert "decide_cancellation" not in rec.names()


# ---------- report a lesson ----------

@pytest.mark.parametrize("role", ["parent", "tutor"])
def test_either_party_reports_a_lesson(client: TestClient, who: Who, rec: Recorder, conn: FakeConn, role: str) -> None:
    if role == "tutor":
        as_tutor(who)
    res = client.post("/v1/enquiries/5/interactions",
                      json={"interaction_type": "ONGOING_TUITION", "interaction_status": "Active"}, headers=HEADERS)
    assert res.status_code == 201 and res.json() == {"interaction_id": "71"}
    assert rec.seen("insert_interaction") == {
        "enquiry_id": 5, "interaction_type": "ONGOING_TUITION", "interaction_status": "Active",
        "reported_by_user_id": PARENT_USER if role == "parent" else TUTOR_USER}
    assert conn.transactions == 1


def test_lessons_can_be_reported_on_a_closed_enquiry(client: TestClient, rec: Recorder) -> None:
    rec.enquiry_status = "Closed"
    res = client.post("/v1/enquiries/5/interactions",
                      json={"interaction_type": "ONGOING_TUITION", "interaction_status": "Active"}, headers=HEADERS)
    assert res.status_code == 201


def test_duplicate_interaction_is_a_readable_409(client: TestClient, rec: Recorder) -> None:
    rec.fail_on_interaction_insert = unique_violation("uq_tuition_interactions_one_per_enquiry")
    res = client.post("/v1/enquiries/5/interactions",
                      json={"interaction_type": "ONGOING_TUITION", "interaction_status": "Active"}, headers=HEADERS)
    assert res.status_code == 409
    assert "already been reported" in res.json()["error"]["message"]


@pytest.mark.parametrize("status", ["Pending", "Declined", "Cancelled"])
def test_lessons_cannot_be_reported_on_other_enquiry_states(client: TestClient, rec: Recorder, status: str) -> None:
    rec.enquiry_status = status
    res = client.post("/v1/enquiries/5/interactions",
                      json={"interaction_type": "TRIAL_LESSON", "interaction_status": "Scheduled"}, headers=HEADERS)
    assert res.status_code == 409 and "insert_interaction" not in rec.names()


@pytest.mark.parametrize(
    "interaction_type, interaction_status",
    [("TRIAL_LESSON", "Active"), ("TRIAL_LESSON", "Stopped"), ("TRIAL_LESSON", "Not Started"),
     ("ONGOING_TUITION", "Scheduled"), ("ONGOING_TUITION", "Not Held"), ("ONGOING_TUITION", "Cancelled")],
)
def test_status_must_fit_the_lesson_type(client: TestClient, rec: Recorder, interaction_type: str, interaction_status: str) -> None:
    res = client.post("/v1/enquiries/5/interactions",
                      json={"interaction_type": interaction_type, "interaction_status": interaction_status}, headers=HEADERS)
    assert res.status_code == 422 and "interaction_status" in res.json()["error"]["fields"] and not rec.calls


@pytest.mark.parametrize("body", [
    {"interaction_type": "EXAM", "interaction_status": "Scheduled"},
    {"interaction_type": "TRIAL_LESSON", "interaction_status": "Done"},
    {"interaction_status": "Scheduled"},
    {"interaction_type": "TRIAL_LESSON", "interaction_status": "Scheduled", "reported_by_user_id": 20},
    {"interaction_type": "TRIAL_LESSON", "interaction_status": "Scheduled", "confirmed_by_user_id": 10},
    {"interaction_type": "TRIAL_LESSON", "interaction_status": "Scheduled", "dispute_status": "Disputed"},
])
def test_report_rejects_bad_bodies_and_never_accepts_people_or_dispute_fields(client: TestClient, rec: Recorder, body: dict[str, Any]) -> None:
    assert client.post("/v1/enquiries/5/interactions", json=body, headers=HEADERS).status_code == 422
    assert not rec.calls


def test_report_by_a_stranger_is_404(client: TestClient, who: Who, rec: Recorder) -> None:
    as_stranger(who)
    res = client.post("/v1/enquiries/5/interactions",
                      json={"interaction_type": "TRIAL_LESSON", "interaction_status": "Scheduled"}, headers=HEADERS)
    assert res.status_code == 404 and not rec.calls


def test_trial_scheduling_requires_an_accepted_enquiry(client: TestClient, rec: Recorder) -> None:
    rec.enquiry_status = "Pending"
    response = client.post("/v1/enquiries/5/trial-schedule", json={"scheduled_at": "2027-02-12T16:00:00+05:30"}, headers=HEADERS)
    assert response.status_code == 409 and not rec.calls


@pytest.mark.parametrize("role", ["parent", "tutor"])
def test_either_party_can_propose_trial_time_after_acceptance(client: TestClient, who: Who, rec: Recorder, role: str) -> None:
    if role == "tutor":
        as_tutor(who)
    response = client.post("/v1/enquiries/5/trial-schedule", json={"scheduled_at": "2027-02-12T16:00:00+05:30"}, headers=HEADERS)
    assert response.status_code == 201 and response.json() == {"interaction_id": "72"}
    assert rec.seen("insert_trial_schedule")["user_id"] == (PARENT_USER if role == "parent" else TUTOR_USER)


def test_trial_schedule_requires_timezone(client: TestClient, rec: Recorder) -> None:
    response = client.post("/v1/enquiries/5/trial-schedule", json={"scheduled_at": "2027-02-12T16:00:00"}, headers=HEADERS)
    assert response.status_code == 422 and "scheduled_at" in response.json()["error"]["fields"] and not rec.calls


def test_only_other_party_confirms_latest_trial_schedule(client: TestClient, who: Who, rec: Recorder) -> None:
    rec.interaction.update(interaction_type="TRIAL_LESSON", trial_schedule_proposed_by_user_id=PARENT_USER)
    as_tutor(who)
    response = client.post("/v1/interactions/71/trial-schedule/confirm", headers=HEADERS)
    assert response.status_code == 204
    assert rec.seen("confirm_trial_schedule")["user_id"] == TUTOR_USER
    who.user = make_user("parent", user_id=PARENT_USER)
    response = client.post("/v1/interactions/71/trial-schedule/confirm", headers=HEADERS)
    assert response.status_code == 403


def test_either_party_can_replace_only_an_unconfirmed_trial_schedule(client: TestClient, rec: Recorder) -> None:
    rec.interaction.update(interaction_type="TRIAL_LESSON", trial_schedule_proposed_by_user_id=TUTOR_USER)
    response = client.patch("/v1/interactions/71/trial-schedule", json={"scheduled_at": "2027-02-13T16:00:00+05:30"}, headers=HEADERS)
    assert response.status_code == 204 and rec.seen("replace_trial_schedule")["user_id"] == PARENT_USER
    rec.interaction["trial_schedule_confirmed_at"] = "2027-02-12T10:30:00Z"
    response = client.patch("/v1/interactions/71/trial-schedule", json={"scheduled_at": "2027-02-14T16:00:00+05:30"}, headers=HEADERS)
    assert response.status_code == 409


def test_trial_outcome_requires_schedule_confirmation(client: TestClient, rec: Recorder) -> None:
    rec.interaction.update(interaction_type="TRIAL_LESSON", trial_schedule_confirmed_at=None)
    response = client.post("/v1/interactions/71/trial-outcome", json={"outcome": "Completed"}, headers=HEADERS)
    assert response.status_code == 409 and "record_trial_outcome" not in rec.names()


def test_trial_outcome_proposal_and_counterproposal_are_separate_actions(client: TestClient, rec: Recorder) -> None:
    rec.interaction.update(interaction_type="TRIAL_LESSON", trial_schedule_confirmed_at="2027-02-12T10:30:00Z")
    response = client.post("/v1/interactions/71/trial-outcome", json={"outcome": "Completed"}, headers=HEADERS)
    assert response.status_code == 204 and rec.seen("record_trial_outcome")["outcome"] == "Completed"
    rec.trial_result = "countered"
    response = client.post("/v1/interactions/71/trial-outcome", json={"outcome": "Not Held"}, headers=HEADERS)
    assert response.status_code == 204
    rec.trial_result = "forbidden"
    response = client.post("/v1/interactions/71/trial-outcome", json={"outcome": "Completed"}, headers=HEADERS)
    assert response.status_code == 403


# ---------- update a lesson's status ----------

def test_the_reporter_can_update_an_unconfirmed_lesson(client: TestClient, who: Who, rec: Recorder, conn: FakeConn) -> None:
    as_tutor(who)  # the tutor reported it (default)
    res = client.patch("/v1/interactions/71", json={"interaction_status": "Completed"}, headers=HEADERS)
    assert res.status_code == 204
    assert rec.seen("update_status") == {
        "interaction_id": 71, "reported_by_user_id": TUTOR_USER, "interaction_status": "Completed"
    }
    assert conn.transactions == 1


def test_the_other_party_cannot_change_the_status(client: TestClient, rec: Recorder) -> None:
    res = client.patch("/v1/interactions/71", json={"interaction_status": "Completed"}, headers=HEADERS)
    assert res.status_code == 403 and "reported" in res.json()["error"]["message"]
    assert "update_status" not in rec.names()


def test_a_confirmed_lesson_cannot_change_status(client: TestClient, who: Who, rec: Recorder) -> None:
    as_tutor(who)
    rec.interaction["confirmed_by_user_id"] = PARENT_USER
    res = client.patch("/v1/interactions/71", json={"interaction_status": "Completed"}, headers=HEADERS)
    assert res.status_code == 409 and "update_status" not in rec.names()


def test_status_update_loses_a_race_with_confirmation(client: TestClient, who: Who, rec: Recorder) -> None:
    as_tutor(who)
    rec.update_changes_row = False
    assert client.patch("/v1/interactions/71", json={"interaction_status": "Completed"}, headers=HEADERS).status_code == 409


def test_status_update_must_fit_the_stored_lesson_type(client: TestClient, who: Who, rec: Recorder) -> None:
    rec.interaction["interaction_type"] = "TRIAL_LESSON"
    as_tutor(who)  # the lesson is a TRIAL_LESSON
    res = client.patch("/v1/interactions/71", json={"interaction_status": "Active"}, headers=HEADERS)
    assert res.status_code == 409 and "trial outcome" in res.json()["error"]["message"].lower()
    assert "update_status" not in rec.names()


def test_status_update_rejects_unknown_values_and_extra_fields(client: TestClient, who: Who, rec: Recorder) -> None:
    as_tutor(who)
    assert client.patch("/v1/interactions/71", json={"interaction_status": "Done"}, headers=HEADERS).status_code == 422
    extra = client.patch("/v1/interactions/71", json={"interaction_status": "Completed", "dispute_status": "None"}, headers=HEADERS)
    assert extra.status_code == 422 and "dispute_status" in extra.json()["error"]["fields"]
    assert "update_status" not in rec.names()


def test_status_update_by_a_stranger_is_404(client: TestClient, who: Who, rec: Recorder) -> None:
    as_stranger(who)
    assert client.patch("/v1/interactions/71", json={"interaction_status": "Completed"}, headers=HEADERS).status_code == 404
    assert client.patch("/v1/interactions/404", json={"interaction_status": "Completed"}, headers=HEADERS).status_code == 404
    assert "update_status" not in rec.names()


# ---------- confirm a lesson ----------

def test_the_other_party_confirms(client: TestClient, rec: Recorder, conn: FakeConn) -> None:
    res = client.post("/v1/interactions/71/confirm", headers=HEADERS)  # parent confirms the tutor's report
    assert res.status_code == 204
    assert rec.seen("confirm") == {"interaction_id": 71, "confirmed_by_user_id": PARENT_USER}
    assert conn.transactions == 1


def test_the_reporter_cannot_confirm_their_own_report(client: TestClient, who: Who, rec: Recorder) -> None:
    as_tutor(who)
    res = client.post("/v1/interactions/71/confirm", headers=HEADERS)
    assert res.status_code == 403 and "other party" in res.json()["error"]["message"]
    assert "confirm" not in rec.names()


def test_an_already_confirmed_lesson_is_409(client: TestClient, rec: Recorder) -> None:
    rec.interaction["confirmed_by_user_id"] = PARENT_USER
    assert client.post("/v1/interactions/71/confirm", headers=HEADERS).status_code == 409
    assert "confirm" not in rec.names()


def test_confirm_loses_a_race(client: TestClient, rec: Recorder) -> None:
    rec.confirm_changes_row = False
    assert client.post("/v1/interactions/71/confirm", headers=HEADERS).status_code == 409


def test_confirm_by_a_stranger_is_404_and_impossible_ids_never_reach_the_database(client: TestClient, who: Who, rec: Recorder) -> None:
    as_stranger(who)
    assert client.post("/v1/interactions/71/confirm", headers=HEADERS).status_code == 404
    assert client.post("/v1/interactions/404/confirm", headers=HEADERS).status_code == 404
    who.user = make_user("parent", user_id=PARENT_USER)
    for raw in ("abc", "0", "-1", "99999999999999999999"):
        assert client.post(f"/v1/interactions/{raw}/confirm", headers=HEADERS).status_code == 404
    assert "confirm" not in rec.names()


# ---------- dispute request validation and role guard ----------

@pytest.mark.parametrize("role", ["parent", "tutor"])
def test_dispute_input_cannot_supply_reporter_identity(client: TestClient, who: Who, rec: Recorder, role: str) -> None:
    who.user=make_user(role,user_id=PARENT_USER if role=="parent" else TUTOR_USER,tutor_id=TUTOR_ID if role=="tutor" else None)
    res=client.post("/v1/enquiries/301/disputes",headers=HEADERS,json={
        "reason":"other","description":"A description","incident_at":"2026-12-04T10:00:00Z","reporter_user_id":10})
    assert res.status_code==422
    assert not rec.calls


def test_admin_cannot_use_parent_tutor_dispute_route(client: TestClient, who: Who, rec: Recorder) -> None:
    who.user=make_user("admin",user_id=7001)
    res=client.post("/v1/enquiries/301/disputes",headers=HEADERS,json={
        "reason":"other","description":"A description","incident_at":"2026-12-04T10:00:00Z"})
    assert res.status_code==403
    assert not rec.calls


# ---------- write a review ----------

def test_parent_reviews_a_lesson_and_the_ids_come_from_the_enquiry(client: TestClient, rec: Recorder, conn: FakeConn) -> None:
    res = client.post("/v1/interactions/71/review", json={"rating": 5, "review_text": "  Great teacher  "}, headers=HEADERS)
    assert res.status_code == 201 and res.json() == {"review_id": "81"}
    assert rec.seen("insert_review") == {
        "interaction_id": 71, "parent_profile_id": PARENT_PROFILE, "tutor_id": TUTOR_ID, "rating": 5, "review_text": "Great teacher"}
    assert conn.transactions == 1


def test_review_text_is_optional(client: TestClient, rec: Recorder) -> None:
    assert client.post("/v1/interactions/71/review", json={"rating": 3}, headers=HEADERS).status_code == 201
    assert rec.seen("insert_review")["review_text"] is None


@pytest.mark.parametrize("body, field", [
    ({"rating": 0}, "rating"), ({"rating": 6}, "rating"), ({"rating": 4.5}, "rating"), ({"rating": "5"}, "rating"),
    ({"rating": True}, "rating"), ({}, "rating"), ({"rating": 5, "review_text": "x" * 501}, "review_text"),
])
def test_review_validation_names_the_field(client: TestClient, rec: Recorder, body: dict[str, Any], field: str) -> None:
    res = client.post("/v1/interactions/71/review", json=body, headers=HEADERS)
    assert res.status_code == 422 and field in res.json()["error"]["fields"] and not rec.calls


def test_review_never_accepts_parent_tutor_or_visibility_from_the_browser(client: TestClient, rec: Recorder) -> None:
    for extra in ({"parent_profile_id": 999}, {"tutor_id": 999}, {"moderation_status": "hidden"}):
        res = client.post("/v1/interactions/71/review", json={"rating": 5, **extra}, headers=HEADERS)
        assert res.status_code == 422 and next(iter(extra)) in res.json()["error"]["fields"]
    assert not rec.calls


def test_the_tutor_cannot_review_their_own_lesson(client: TestClient, who: Who, rec: Recorder) -> None:
    as_tutor(who)
    assert client.post("/v1/interactions/71/review", json={"rating": 5}, headers=HEADERS).status_code == 403
    assert not rec.calls


def test_another_parent_cannot_review_and_cannot_tell_the_lesson_exists(client: TestClient, who: Who, rec: Recorder) -> None:
    as_stranger(who)
    res = client.post("/v1/interactions/71/review", json={"rating": 5}, headers=HEADERS)
    missing = client.post("/v1/interactions/404/review", json={"rating": 5}, headers=HEADERS)
    assert res.status_code == 404 and missing.status_code == 404 and res.json() == missing.json()
    assert "insert_review" not in rec.names()


def test_a_second_review_is_a_readable_409(client: TestClient, rec: Recorder, conn: FakeConn) -> None:
    rec.fail_on_review = unique_violation("reviews_interaction_id_key")
    res = client.post("/v1/interactions/71/review", json={"rating": 5}, headers=HEADERS)
    assert res.status_code == 409 and "already reviewed" in res.json()["error"]["message"]
    assert "private database detail" not in res.text and conn.rolled_back == 1


def test_a_database_review_rule_is_shown_to_the_person(client: TestClient, rec: Recorder) -> None:
    rec.fail_on_review = FakeDbError("23514", "Only confirmed, undisputed interactions can be reviewed")
    res = client.post("/v1/interactions/71/review", json={"rating": 5}, headers=HEADERS)
    assert res.status_code == 422 and "Only confirmed, undisputed" in res.json()["error"]["message"]


# ---------- who may call at all ----------

ACTIONS: list[tuple[str, str, dict[str, Any] | None]] = [
    ("post", "/v1/enquiries/5/cancellation-requests", {}),
    ("post", "/v1/cancellation-requests/61/decision", {"decision": "Confirmed"}),
    ("post", "/v1/enquiries/5/interactions", {"interaction_type": "ONGOING_TUITION", "interaction_status": "Active"}),
    ("patch", "/v1/interactions/71", {"interaction_status": "Completed"}),
    ("post", "/v1/interactions/71/confirm", None),
    ("post", "/v1/interactions/71/dispute", None),
    ("post", "/v1/interactions/71/review", {"rating": 5}),
]


def _call(client: TestClient, method: str, url: str, body: dict[str, Any] | None, headers: dict[str, str] = HEADERS):
    return getattr(client, method)(url, headers=headers, **({"json": body} if body is not None else {}))


@pytest.mark.parametrize("method, url, body", ACTIONS)
def test_signed_out_is_401_and_admins_are_403(client: TestClient, who: Who, rec: Recorder, method: str, url: str, body: Any) -> None:
    who.user = None
    assert _call(client, method, url, body).status_code == 401
    who.user = make_user("admin", user_id=1)
    assert _call(client, method, url, body).status_code == 403
    assert not rec.calls


@pytest.mark.parametrize("method, url, body", ACTIONS)
def test_suspended_accounts_cannot_write(client: TestClient, who: Who, rec: Recorder, method: str, url: str, body: Any) -> None:
    who.user = make_user("parent", user_id=PARENT_USER, account_status="suspended")
    assert _call(client, method, url, body).status_code == 403
    assert not rec.calls


@pytest.mark.parametrize("method, url, body", ACTIONS)
def test_foreign_origin_is_refused(client: TestClient, rec: Recorder, method: str, url: str, body: Any) -> None:
    assert _call(client, method, url, body, {"Origin": "https://evil.example"}).status_code == 403
    assert not rec.calls
