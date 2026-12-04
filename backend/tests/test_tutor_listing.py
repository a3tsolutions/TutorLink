"""Phase 5b: a tutor's fee options, weekly availability and verification documents, through the real FastAPI app
with a fake repository."""
from datetime import time
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.repositories import tutor_listing
from tests.support import (
    HEADERS,
    FakeConn,
    Who,
    build_client,
    check_violation,
    check_violation_text,
    exclusion_violation,
    foreign_key_violation,
    make_user,
)

FEE = {"subject_id": 12, "teaching_mode": "home", "amount_inr": 500, "fee_unit": "hourly"}
SLOT = {"day_of_week": 1, "start_time": "17:00:00", "end_time": "19:00:00"}
DOC = {"verification_type": "identity", "document_reference": "  https://drive.example.com/aadhaar  "}


class Recorder:
    def __init__(self) -> None:
        self.calls: list[tuple[str, dict[str, Any]]] = []
        self.fail: dict[str, Exception] = {}
        self.owned_fee = {5}
        self.owned_slot = {8}
        self.verification_added = True
        self.latest = "pending"

    def seen(self, name: str) -> dict[str, Any]:
        return next(args for call, args in self.calls if call == name)

    def names(self) -> list[str]:
        return [c for c, _ in self.calls]


@pytest.fixture
def rec(monkeypatch) -> Recorder:
    r = Recorder()

    def fake(name, result):
        async def fn(conn, *args, **kw):
            if name in r.fail:
                raise r.fail[name]
            r.calls.append((name, {"args": args, **kw}))
            return result(kw) if callable(result) else result
        fn.__name__ = name
        monkeypatch.setattr(tutor_listing, name, fn)

    fake("insert_fee_option", lambda kw: {
        "fee_option_id": 55, "subject_id": kw["subject_id"], "subject_name": "Maths", "teaching_mode": kw["teaching_mode"],
        "amount_inr": Decimal("500.00"), "fee_unit": kw["fee_unit"], "is_active": True, "tutor_id": 999})
    fake("set_fee_option_active", lambda kw: kw["fee_option_id"] in r.owned_fee)
    fake("insert_slot", lambda kw: {
        "availability_id": 88, "day_of_week": kw["day_of_week"], "start_time": kw["start_time"], "end_time": kw["end_time"],
        "is_active": True, "tutor_id": 999})
    fake("retire_slot", lambda kw: kw["availability_id"] in r.owned_slot)
    fake("insert_verification_if_allowed", lambda kw: r.verification_added)
    fake("latest_verification_status", lambda kw: r.latest)
    return r


@pytest.fixture
def who() -> Who:
    return Who(make_user("tutor", tutor_id=900))


@pytest.fixture
def conn() -> FakeConn:
    return FakeConn()


@pytest.fixture
def client(rec, who, conn):
    yield from build_client(who, conn)


WRITES = [
    ("post", "/v1/me/tutor/fee-options", FEE),
    ("patch", "/v1/me/tutor/fee-options/5", {"is_active": False}),
    ("post", "/v1/me/tutor/availability", SLOT),
    ("patch", "/v1/me/tutor/availability/8", {"is_active": False}),
    ("post", "/v1/me/tutor/verifications", DOC),
]


def send(client: TestClient, method: str, path: str, body: Any, headers: dict | None = None):
    return getattr(client, method)(path, headers=HEADERS if headers is None else headers, json=body)


# ---------- access ----------

@pytest.mark.parametrize("method,path,body", WRITES)
def test_only_active_tutors_may_write(client: TestClient, who: Who, rec: Recorder, method: str, path: str, body: Any) -> None:
    who.user = None
    assert send(client, method, path, body).status_code == 401
    for role in ("parent", "admin"):
        who.user = make_user(role)
        assert send(client, method, path, body).status_code == 403
    who.user = make_user("tutor", tutor_id=900, account_status="suspended")
    assert send(client, method, path, body).status_code == 403
    assert rec.calls == []


@pytest.mark.parametrize("method,path,body", WRITES)
def test_foreign_origin_is_refused(client: TestClient, rec: Recorder, method: str, path: str, body: Any) -> None:
    assert send(client, method, path, body, {"Origin": "https://evil.example"}).status_code == 403
    assert rec.calls == []


@pytest.mark.parametrize("method,path,body", WRITES)
def test_tutor_without_a_profile_row_gets_404(client: TestClient, who: Who, rec: Recorder, method: str, path: str, body: Any) -> None:
    who.user = make_user("tutor", tutor_id=None)
    assert send(client, method, path, body).status_code == 404
    assert rec.calls == []


# ---------- fee options ----------

def test_add_fee_option_uses_the_session_tutor_and_returns_only_known_fields(client: TestClient, rec: Recorder, conn: FakeConn) -> None:
    res = client.post("/v1/me/tutor/fee-options", json=FEE, headers=HEADERS)
    assert res.status_code == 201
    body = res.json()
    assert body == {"fee_option_id": "55", "subject_id": "12", "subject_name": "Maths", "teaching_mode": "home",
                    "amount_inr": 500.0, "fee_unit": "hourly", "is_active": True}
    call = rec.seen("insert_fee_option")
    assert call["tutor_id"] == 900 and call["amount_inr"] == Decimal("500") and conn.transactions == 1


@pytest.mark.parametrize("change", [
    {"tutor_id": 5}, {"is_active": False}, {"amount_inr": 0}, {"amount_inr": -5}, {"amount_inr": 10.123},
    {"amount_inr": 1e12}, {"amount_inr": "abc"}, {"teaching_mode": "moon"}, {"fee_unit": "yearly"}, {"subject_id": 0},
])
def test_bad_fee_bodies_are_rejected(client: TestClient, rec: Recorder, change: dict) -> None:
    assert client.post("/v1/me/tutor/fee-options", json={**FEE, **change}, headers=HEADERS).status_code == 422
    assert rec.calls == []


def test_fee_for_a_subject_the_tutor_does_not_teach_is_a_field_error(client: TestClient, rec: Recorder, conn: FakeConn) -> None:
    rec.fail["insert_fee_option"] = check_violation_text("Tutor 900 does not teach subject 12")
    res = client.post("/v1/me/tutor/fee-options", json=FEE, headers=HEADERS)
    assert res.status_code == 422 and res.json()["error"]["fields"] == {"subject_id": "Add this subject to your teaching offerings first."}
    assert "900" not in res.text and conn.rolled_back == 1


def test_fee_for_a_mode_the_tutor_does_not_offer_is_a_field_error(client: TestClient, rec: Recorder) -> None:
    rec.fail["insert_fee_option"] = check_violation_text("Tutor 900 does not offer home tuition")
    res = client.post("/v1/me/tutor/fee-options", json=FEE, headers=HEADERS)
    assert res.status_code == 422 and "teaching_mode" in res.json()["error"]["fields"] and "900" not in res.text


def test_fee_check_constraints_and_unknown_subject(client: TestClient, rec: Recorder) -> None:
    rec.fail["insert_fee_option"] = check_violation("tutor_fee_options_amount_inr_check")
    assert "amount_inr" in client.post("/v1/me/tutor/fee-options", json=FEE, headers=HEADERS).json()["error"]["fields"]
    rec.fail["insert_fee_option"] = foreign_key_violation("tutor_fee_options_subject_id_fkey")
    res = client.post("/v1/me/tutor/fee-options", json=FEE, headers=HEADERS)
    assert res.status_code == 422 and "subject_id" in res.json()["error"]["fields"]


def test_switch_fee_option_off_and_on(client: TestClient, rec: Recorder, conn: FakeConn) -> None:
    res = client.patch("/v1/me/tutor/fee-options/5", json={"is_active": False}, headers=HEADERS)
    assert res.status_code == 204
    assert rec.seen("set_fee_option_active") == {"args": (), "tutor_id": 900, "fee_option_id": 5, "is_active": False}
    assert conn.transactions == 1


def test_someone_elses_or_missing_fee_option_is_404(client: TestClient, rec: Recorder) -> None:
    for raw in ("6", "0", "abc", "99999999999999999999"):
        res = client.patch(f"/v1/me/tutor/fee-options/{raw}", json={"is_active": True}, headers=HEADERS)
        assert res.status_code == 404, raw


def test_turning_a_fee_back_on_reruns_the_rules(client: TestClient, rec: Recorder) -> None:
    rec.fail["set_fee_option_active"] = check_violation_text("Tutor 900 does not offer home tuition")
    res = client.patch("/v1/me/tutor/fee-options/5", json={"is_active": True}, headers=HEADERS)
    assert res.status_code == 422 and "teaching_mode" in res.json()["error"]["fields"]


def test_fee_patch_accepts_only_is_active(client: TestClient, rec: Recorder) -> None:
    for body in ({}, {"is_active": "yes"}, {"is_active": True, "amount_inr": 1}, {"tutor_id": 1, "is_active": True}):
        assert client.patch("/v1/me/tutor/fee-options/5", json=body, headers=HEADERS).status_code == 422
    assert rec.calls == []


# ---------- availability ----------

def test_add_slot_converts_times_and_returns_clock_text(client: TestClient, rec: Recorder, conn: FakeConn) -> None:
    res = client.post("/v1/me/tutor/availability", json={"day_of_week": 3, "start_time": "09:30", "end_time": "11:00:00"}, headers=HEADERS)
    assert res.status_code == 201
    assert res.json() == {"availability_id": "88", "day_of_week": 3, "start_time": "09:30:00", "end_time": "11:00:00", "is_active": True}
    call = rec.seen("insert_slot")
    assert call["tutor_id"] == 900 and call["start_time"] == time(9, 30) and call["end_time"] == time(11, 0)
    assert conn.transactions == 1


@pytest.mark.parametrize("change", [
    {"day_of_week": 0}, {"day_of_week": 8}, {"day_of_week": "mon"}, {"start_time": "25:00"}, {"start_time": "9:30"},
    {"start_time": 1700}, {"start_time": "17:60"}, {"end_time": "17:00"}, {"end_time": "16:00"}, {"tutor_id": 5},
    {"is_active": True},
])
def test_bad_slots_are_rejected(client: TestClient, rec: Recorder, change: dict) -> None:
    assert client.post("/v1/me/tutor/availability", json={**SLOT, **change}, headers=HEADERS).status_code == 422
    assert rec.calls == []


def test_end_before_start_names_the_field(client: TestClient) -> None:
    res = client.post("/v1/me/tutor/availability", json={**SLOT, "end_time": "16:00:00"}, headers=HEADERS)
    assert "End time must be after start time." in res.text


def test_overlapping_slot_is_a_409_with_a_readable_message(client: TestClient, rec: Recorder, conn: FakeConn) -> None:
    rec.fail["insert_slot"] = exclusion_violation()
    res = client.post("/v1/me/tutor/availability", json=SLOT, headers=HEADERS)
    assert res.status_code == 409 and res.json()["error"]["code"] == "overlap"
    assert "overlaps" in res.json()["error"]["message"] and "private" not in res.text
    assert conn.rolled_back == 1


def test_retire_slot_sets_inactive_for_the_session_tutor(client: TestClient, rec: Recorder) -> None:
    res = client.patch("/v1/me/tutor/availability/8", json={"is_active": False}, headers=HEADERS)
    assert res.status_code == 204
    assert rec.seen("retire_slot") == {"args": (), "tutor_id": 900, "availability_id": 8}


def test_slots_cannot_be_switched_back_on_or_edited(client: TestClient, rec: Recorder) -> None:
    for body in ({"is_active": True}, {}, {"is_active": False, "start_time": "10:00"}):
        assert client.patch("/v1/me/tutor/availability/8", json=body, headers=HEADERS).status_code == 422
    assert rec.calls == []


def test_someone_elses_or_missing_slot_is_404(client: TestClient) -> None:
    for raw in ("9", "0", "x"):
        assert client.patch(f"/v1/me/tutor/availability/{raw}", json={"is_active": False}, headers=HEADERS).status_code == 404


# ---------- verification documents ----------

def test_submit_document_trims_and_uses_the_session_tutor(client: TestClient, rec: Recorder, conn: FakeConn) -> None:
    res = client.post("/v1/me/tutor/verifications", json=DOC, headers=HEADERS)
    assert res.status_code == 204
    call = rec.seen("insert_verification_if_allowed")
    assert call["tutor_id"] == 900 and call["verification_type"] == "identity"
    assert call["document_reference"] == "https://drive.example.com/aadhaar" and conn.transactions == 1


@pytest.mark.parametrize("latest,text", [("pending", "waiting for review"), ("approved", "already approved")])
def test_document_blocked_while_pending_or_approved(client: TestClient, rec: Recorder, latest: str, text: str) -> None:
    rec.verification_added = False
    rec.latest = latest
    res = client.post("/v1/me/tutor/verifications", json=DOC, headers=HEADERS)
    assert res.status_code == 409 and text in res.json()["error"]["message"]


@pytest.mark.parametrize("change", [
    {"verification_type": "passport"}, {"document_reference": ""}, {"document_reference": "   "},
    {"document_reference": "x" * 501}, {"status": "approved"}, {"tutor_id": 5}, {"reviewed_by_admin_id": 1},
])
def test_bad_documents_are_rejected(client: TestClient, rec: Recorder, change: dict) -> None:
    assert client.post("/v1/me/tutor/verifications", json={**DOC, **change}, headers=HEADERS).status_code == 422
    assert rec.calls == []


def test_document_reference_of_exactly_500_characters_is_fine(client: TestClient, rec: Recorder) -> None:
    res = client.post("/v1/me/tutor/verifications", json={**DOC, "document_reference": "x" * 500}, headers=HEADERS)
    assert res.status_code == 204


def test_seconds_in_a_slot_time_are_kept(client: TestClient, rec: Recorder) -> None:
    client.post("/v1/me/tutor/availability", json={**SLOT, "start_time": "17:00:30"}, headers=HEADERS)
    assert rec.seen("insert_slot")["start_time"] == time(17, 0, 30)


# ---------- the real repository SQL, against a recording cursor ----------
# These do not prove the SQL runs on PostgreSQL (that needs Neon). They do pin the parts that carry the security
# rules: every write is bound to the session tutor, and the verification insert only passes after a rejection.

class _Cursor:
    def __init__(self, log: list, rowcount: int = 1) -> None:
        self.log, self.rowcount = log, rowcount

    async def __aenter__(self) -> "_Cursor":
        return self

    async def __aexit__(self, *exc: Any) -> None:
        return None

    async def execute(self, sql: str, params: Any = None) -> None:
        self.log.append((" ".join(sql.split()), params))


class _RecordingConn:
    def __init__(self, rowcount: int = 1) -> None:
        self.log: list[tuple[str, Any]] = []
        self.rowcount = rowcount
        from types import SimpleNamespace
        from psycopg.pq import TransactionStatus
        self.info = SimpleNamespace(transaction_status=TransactionStatus.INTRANS)  # as inside conn.transaction()

    def cursor(self, **_: Any) -> _Cursor:
        return _Cursor(self.log, self.rowcount)


@pytest.mark.anyio
async def test_repository_updates_are_bound_to_the_tutor() -> None:
    import importlib

    real = importlib.reload(tutor_listing)
    conn = _RecordingConn()
    assert await real.set_fee_option_active(conn, tutor_id=900, fee_option_id=5, is_active=False) is True  # type: ignore[arg-type]
    assert await real.retire_slot(conn, tutor_id=900, availability_id=8) is True  # type: ignore[arg-type]
    (fee_sql, fee_params), (slot_sql, slot_params) = conn.log
    assert "fee_option_id = %s AND tutor_id = %s" in fee_sql and fee_params == (False, 5, 900)
    assert "availability_id = %s AND tutor_id = %s" in slot_sql and slot_params == (8, 900)
    assert "is_active = false" in slot_sql
    assert await real.retire_slot(_RecordingConn(rowcount=0), tutor_id=900, availability_id=8) is False  # type: ignore[arg-type]


@pytest.mark.anyio
async def test_repository_verification_insert_only_passes_after_a_rejection() -> None:
    import importlib

    real = importlib.reload(tutor_listing)
    conn = _RecordingConn()
    await real.insert_verification_if_allowed(conn, tutor_id=900, verification_type="identity", document_reference="ref")  # type: ignore[arg-type]
    (lock_sql, lock_params), (sql, params) = conn.log  # the tutor row is locked BEFORE the guarded insert
    assert "FROM tutor_profiles WHERE tutor_id = %s FOR UPDATE" in lock_sql and lock_params == (900,)
    assert "ORDER BY verification_id DESC LIMIT 1" in sql and "= 'rejected'" in sql and "'pending'" not in sql.split("INSERT")[1].split("COALESCE")[0]
    assert params == {"t": 900, "v": "identity", "d": "ref"}
    assert await real.insert_verification_if_allowed(_RecordingConn(rowcount=0), tutor_id=1, verification_type="identity", document_reference="r") is False  # type: ignore[arg-type]
