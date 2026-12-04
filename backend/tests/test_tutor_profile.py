"""Phase 5a: the tutor's dashboard, profile, offerings, languages and service areas, through the real FastAPI app
with a fake repository."""
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.repositories import tutor_profiles
from tests.support import (
    HEADERS,
    FakeConn,
    FakeDbError,
    Who,
    build_client,
    check_violation,
    foreign_key_violation,
    make_user,
    restrict_violation,
)

DASHBOARD = {
    "tutor_id": 900, "profile_status": "draft", "submitted_for_review_at": None,
    "missing_for_publication": ["bio"], "latest_moderation": None,
    "verifications": [{"verification_type": "identity", "status": "pending", "reviewed_at": None}],
    "enquiry_counts": {"pending": 1, "accepted": 2}, "offering_rows": 3, "active_fee_options": 1,
    "internal_note": "must not leak",
}
EDIT = {
    "tutor_id": 900, "bio": "Hi", "qualifications_summary": "B.Sc", "experience_years": 3.5, "photo_url": None,
    "offers_home_tuition": True, "offers_online_tuition": False, "offers_tutor_home_tuition": False,
    "home_locality_id": None, "time_zone": "Asia/Kolkata", "profile_status": "published",
    "language_ids": [1, 2], "service_area_locality_ids": [7],
    "fee_options": [{"fee_option_id": 5, "subject_id": 12, "subject_name": "Maths", "teaching_mode": "home",
                     "amount_inr": 500, "fee_unit": "hour", "is_active": True}],
    "availability": [{"availability_id": 8, "day_of_week": 1, "start_time": "16:00:00", "end_time": "18:00:00", "is_active": True}],
    "offering_rows": [{"board_id": 1, "board_name": "CBSE", "from_class": "Class 3", "to_class": "Class 5", "subjects": ["Maths"]}],
    "user_id": 10,
}
FULL_PATCH = {
    "bio": "  Maths tutor ", "qualifications_summary": "B.Sc Maths", "experience_years": 4,
    "offers_home_tuition": True, "offers_online_tuition": False, "offers_tutor_home_tuition": False,
    "home_locality_id": None,
}
CHANGE = {"board_id": 1, "from_grade_id": 3, "to_grade_id": 5, "subject_ids": [12, 13, 12]}


class Recorder:
    def __init__(self) -> None:
        self.calls: list[tuple[str, dict[str, Any]]] = []
        self.fail: dict[str, Exception] = {}
        self.submit_result: str | None = "pending_review"
        self.current_status: str | None = "pending_review"
        self.update_status = "draft"

    def seen(self, name: str) -> dict[str, Any]:
        return next(args for call, args in self.calls if call == name)

    def names(self) -> list[str]:
        return [call for call, _ in self.calls]


@pytest.fixture
def rec(monkeypatch) -> Recorder:
    r = Recorder()

    def record(name, result=None):
        async def fn(conn, *args, **kw):
            if name in r.fail:
                raise r.fail[name]
            r.calls.append((name, {"args": args, **kw}))
            return result() if callable(result) else result
        fn.__name__ = name
        monkeypatch.setattr(tutor_profiles, name, fn)

    record("get_tutor_dashboard", DASHBOARD)
    record("get_tutor_profile_for_edit", EDIT)
    record("get_tutor_offering_rows", EDIT["offering_rows"])
    record("insert_tutor_profile", lambda: (901, "draft"))
    record("update_tutor_profile", lambda: r.update_status)
    record("submit_for_review", lambda: r.submit_result)
    record("get_profile_status", lambda: r.current_status)
    record("add_tutor_offerings", 6)
    record("remove_tutor_offerings", 2)
    record("insert_languages")
    record("delete_languages_not_in")
    record("insert_service_areas")
    record("delete_service_areas_not_in")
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


# ---------- access ----------

READS = ["/v1/me/tutor/dashboard", "/v1/me/tutor/profile", "/v1/me/tutor/offerings"]
WRITES = [
    ("patch", "/v1/me/tutor/profile", FULL_PATCH),
    ("post", "/v1/me/tutor/submit", None),
    ("post", "/v1/me/tutor/offerings", CHANGE),
    ("post", "/v1/me/tutor/offerings/remove", CHANGE),
    ("put", "/v1/me/tutor/languages", {"language_ids": [1]}),
    ("put", "/v1/me/tutor/service-areas", {"locality_ids": [7]}),
]


@pytest.mark.parametrize("path", READS)
def test_reads_need_a_signed_in_tutor(client: TestClient, who: Who, path: str) -> None:
    who.user = None
    assert client.get(path).status_code == 401
    for role in ("parent", "admin"):
        who.user = make_user(role)
        assert client.get(path).status_code == 403


@pytest.mark.parametrize("method,path,body", WRITES)
def test_writes_need_an_active_tutor(client: TestClient, who: Who, rec: Recorder, method: str, path: str, body: Any) -> None:
    call = lambda: getattr(client, method)(path, headers=HEADERS, **({"json": body} if body is not None else {}))  # noqa: E731
    who.user = None
    assert call().status_code == 401
    for role in ("parent", "admin"):
        who.user = make_user(role)
        assert call().status_code == 403
    who.user = make_user("tutor", tutor_id=900, account_status="suspended")
    assert call().status_code == 403
    assert rec.calls == []


@pytest.mark.parametrize("method,path,body", WRITES)
def test_writes_check_the_origin(client: TestClient, rec: Recorder, method: str, path: str, body: Any) -> None:
    res = getattr(client, method)(path, headers={"Origin": "https://evil.example"}, **({"json": body} if body is not None else {}))
    assert res.status_code == 403 and rec.calls == []


# ---------- dashboard and profile reads ----------

def test_dashboard_uses_the_session_user_and_returns_only_known_fields(client: TestClient, rec: Recorder) -> None:
    res = client.get("/v1/me/tutor/dashboard")
    assert res.status_code == 200
    assert rec.seen("get_tutor_dashboard")["args"] == (10,)
    body = res.json()
    assert body["tutor_id"] == "900" and body["missing_for_publication"] == ["bio"]
    assert body["enquiry_counts"] == {"pending": 1, "accepted": 2}
    assert "internal_note" not in body and "must not leak" not in res.text


def test_profile_for_edit_returns_ids_as_strings_and_no_extra_columns(client: TestClient) -> None:
    res = client.get("/v1/me/tutor/profile")
    assert res.status_code == 200
    body = res.json()
    assert body["tutor_id"] == "900" and body["language_ids"] == ["1", "2"] and body["service_area_locality_ids"] == ["7"]
    assert body["fee_options"][0]["fee_option_id"] == "5" and body["availability"][0]["availability_id"] == "8"
    assert body["offering_rows"][0]["board_id"] == "1"
    assert "user_id" not in body


def test_tutor_without_a_profile_row_gets_404_on_reads(client: TestClient, who: Who, rec: Recorder) -> None:
    who.user = make_user("tutor", tutor_id=None)
    for path in READS:
        res = client.get(path)
        assert res.status_code == 404 and res.json()["error"]["code"] == "not_found"
    assert rec.calls == []


def test_offering_rows_use_the_session_tutor(client: TestClient, rec: Recorder) -> None:
    res = client.get("/v1/me/tutor/offerings")
    assert res.status_code == 200 and rec.seen("get_tutor_offering_rows")["args"] == (900,)
    assert res.json()[0]["subjects"] == ["Maths"]


# ---------- profile patch ----------

def test_patch_updates_only_the_fields_sent_and_returns_the_status(client: TestClient, rec: Recorder, conn: FakeConn) -> None:
    rec.update_status = "pending_review"
    res = client.patch("/v1/me/tutor/profile", json={"bio": "  New bio "}, headers=HEADERS)
    assert res.status_code == 200 and res.json() == {"profile_status": "pending_review"}
    call = rec.seen("update_tutor_profile")
    assert call["args"] == (900, {"bio": "New bio"})
    assert "insert_tutor_profile" not in rec.names() and conn.transactions == 1


def test_patch_cannot_set_status_or_other_peoples_ids(client: TestClient, rec: Recorder) -> None:
    for extra in ({"profile_status": "published"}, {"tutor_id": 5}, {"user_id": 5}, {"submitted_for_review_at": "x"}):
        res = client.patch("/v1/me/tutor/profile", json=extra, headers=HEADERS)
        assert res.status_code == 422, extra
    assert rec.calls == []


def test_patch_can_clear_nullable_fields_but_not_required_ones(client: TestClient, rec: Recorder) -> None:
    ok = client.patch("/v1/me/tutor/profile", json={"bio": None, "home_locality_id": None}, headers=HEADERS)
    assert ok.status_code == 200
    assert rec.seen("update_tutor_profile")["args"] == (900, {"bio": None, "home_locality_id": None})
    for field in ("qualifications_summary", "experience_years", "offers_home_tuition"):
        res = client.patch("/v1/me/tutor/profile", json={field: None}, headers=HEADERS)
        assert res.status_code == 422, field


def test_profile_patch_rejects_photo_url_so_only_upload_routes_can_change_it(client: TestClient, rec: Recorder) -> None:
    res = client.patch("/v1/me/tutor/profile", json={"photo_url": "https://cdn.example.com/me.jpg"}, headers=HEADERS)
    assert res.status_code == 422
    assert rec.calls == []


@pytest.mark.parametrize("body", [{"experience_years": -1}, {"experience_years": 81}, {"experience_years": 1.25}, {"bio": "x" * 2001}])
def test_out_of_range_values_are_rejected(client: TestClient, rec: Recorder, body: dict) -> None:
    assert client.patch("/v1/me/tutor/profile", json=body, headers=HEADERS).status_code == 422
    assert rec.calls == []


def test_first_save_creates_the_profile_for_the_session_user(client: TestClient, who: Who, rec: Recorder, conn: FakeConn) -> None:
    who.user = make_user("tutor", tutor_id=None)
    res = client.patch("/v1/me/tutor/profile", json=FULL_PATCH, headers=HEADERS)
    assert res.status_code == 200 and res.json() == {"profile_status": "draft"}
    call = rec.seen("insert_tutor_profile")
    assert call["args"][0] == 10
    assert call["args"][1]["bio"] == "Maths tutor" and call["args"][1]["offers_home_tuition"] is True
    assert "update_tutor_profile" not in rec.names() and conn.transactions == 1


def test_first_save_fills_defaults_for_required_columns(client: TestClient, who: Who, rec: Recorder) -> None:
    who.user = make_user("tutor", tutor_id=None)
    res = client.patch("/v1/me/tutor/profile", json={"offers_online_tuition": True}, headers=HEADERS)
    assert res.status_code == 200
    values = rec.seen("insert_tutor_profile")["args"][1]
    assert values["qualifications_summary"] == "" and values["experience_years"] == 0


def test_first_save_without_a_teaching_mode_is_a_field_error(client: TestClient, who: Who, rec: Recorder) -> None:
    who.user = make_user("tutor", tutor_id=None)
    res = client.patch("/v1/me/tutor/profile", json={"bio": "x"}, headers=HEADERS)
    assert res.status_code == 422 and "offers_online_tuition" in res.json()["error"]["fields"]
    assert "insert_tutor_profile" not in rec.names()


def test_database_check_constraints_become_field_errors(client: TestClient, rec: Recorder) -> None:
    rec.fail["update_tutor_profile"] = check_violation("chk_tutor_home_locality_required")
    res = client.patch("/v1/me/tutor/profile", json={"offers_tutor_home_tuition": True}, headers=HEADERS)
    assert res.status_code == 422 and "home_locality_id" in res.json()["error"]["fields"]
    rec.fail["update_tutor_profile"] = check_violation("chk_tutor_has_teaching_mode")
    res = client.patch("/v1/me/tutor/profile", json={"offers_home_tuition": False}, headers=HEADERS)
    assert res.status_code == 422 and "offers_online_tuition" in res.json()["error"]["fields"]


def test_bad_locality_reference_is_a_field_error(client: TestClient, rec: Recorder) -> None:
    rec.fail["update_tutor_profile"] = foreign_key_violation("tutor_profiles_home_locality_id_fkey")
    res = client.patch("/v1/me/tutor/profile", json={"home_locality_id": 99999}, headers=HEADERS)
    assert res.status_code == 422 and res.json()["error"]["fields"] == {"home_locality_id": "Choose a valid locality."}


# ---------- submit ----------

def test_submit_moves_the_session_tutor_to_pending_review(client: TestClient, rec: Recorder, conn: FakeConn) -> None:
    res = client.post("/v1/me/tutor/submit", headers=HEADERS)
    assert res.status_code == 200 and res.json() == {"profile_status": "pending_review"}
    assert rec.seen("submit_for_review")["args"] == (900,) and conn.transactions == 1


@pytest.mark.parametrize("current,text", [("pending_review", "waiting for review"), ("published", "already published")])
def test_submit_twice_is_a_conflict(client: TestClient, rec: Recorder, current: str, text: str) -> None:
    rec.submit_result = None
    rec.current_status = current
    res = client.post("/v1/me/tutor/submit", headers=HEADERS)
    assert res.status_code == 409 and text in res.json()["error"]["message"]


def test_submit_without_a_profile_is_404(client: TestClient, who: Who, rec: Recorder) -> None:
    who.user = make_user("tutor", tutor_id=None)
    assert client.post("/v1/me/tutor/submit", headers=HEADERS).status_code == 404
    assert rec.calls == []


# ---------- offerings ----------

def test_add_offerings_uses_the_session_tutor_and_returns_the_count(client: TestClient, rec: Recorder, conn: FakeConn) -> None:
    res = client.post("/v1/me/tutor/offerings", json=CHANGE, headers=HEADERS)
    assert res.status_code == 200 and res.json() == {"rows_changed": 6}
    call = rec.seen("add_tutor_offerings")
    assert call["tutor_id"] == 900 and call["subject_ids"] == [12, 13] and call["to_grade_id"] == 5
    assert conn.transactions == 1


def test_offering_body_cannot_name_another_tutor(client: TestClient, rec: Recorder) -> None:
    res = client.post("/v1/me/tutor/offerings", json={**CHANGE, "tutor_id": 5}, headers=HEADERS)
    assert res.status_code == 422 and rec.calls == []
    res = client.post("/v1/me/tutor/offerings/remove", json={**CHANGE, "tutor_id": 5}, headers=HEADERS)
    assert res.status_code == 422 and rec.calls == []


@pytest.mark.parametrize("body", [{**CHANGE, "subject_ids": []}, {**CHANGE, "board_id": 0}, {**CHANGE, "from_grade_id": "x"},
                                  {**CHANGE, "subject_ids": list(range(1, 62))}, {"board_id": 1}])
def test_bad_offering_bodies_are_rejected(client: TestClient, rec: Recorder, body: dict) -> None:
    assert client.post("/v1/me/tutor/offerings", json=body, headers=HEADERS).status_code == 422
    assert rec.calls == []


def test_offering_rule_messages_from_the_database_reach_the_tutor(client: TestClient, rec: Recorder) -> None:
    rec.fail["add_tutor_offerings"] = FakeDbError("22023", "Choose classes from one education level at a time (Schooling or Junior College)")
    res = client.post("/v1/me/tutor/offerings", json=CHANGE, headers=HEADERS)
    assert res.status_code == 400 and "one education level" in res.json()["error"]["message"]
    assert "private" not in res.text


def test_unknown_subject_is_a_field_error(client: TestClient, rec: Recorder) -> None:
    rec.fail["add_tutor_offerings"] = foreign_key_violation("tutor_offerings_subject_id_fkey")
    res = client.post("/v1/me/tutor/offerings", json=CHANGE, headers=HEADERS)
    assert res.status_code == 422 and "subject_ids" in res.json()["error"]["fields"]


def test_remove_offerings_uses_the_session_tutor(client: TestClient, rec: Recorder) -> None:
    res = client.post("/v1/me/tutor/offerings/remove", json=CHANGE, headers=HEADERS)
    assert res.status_code == 200 and res.json() == {"rows_changed": 2}
    assert rec.seen("remove_tutor_offerings")["tutor_id"] == 900


def test_removing_the_last_offering_behind_an_active_fee_is_a_conflict(client: TestClient, rec: Recorder) -> None:
    err = restrict_violation(None)
    rec.fail["remove_tutor_offerings"] = err
    res = client.post("/v1/me/tutor/offerings/remove", json=CHANGE, headers=HEADERS)
    assert res.status_code == 409 and res.json()["error"]["code"] == "dependency"


def test_offerings_without_a_profile_row_are_404(client: TestClient, who: Who, rec: Recorder) -> None:
    who.user = make_user("tutor", tutor_id=None)
    assert client.post("/v1/me/tutor/offerings", json=CHANGE, headers=HEADERS).status_code == 404
    assert client.post("/v1/me/tutor/offerings/remove", json=CHANGE, headers=HEADERS).status_code == 404
    assert rec.calls == []


# ---------- languages and service areas ----------

def test_languages_are_added_before_the_others_are_removed(client: TestClient, rec: Recorder, conn: FakeConn) -> None:
    res = client.put("/v1/me/tutor/languages", json={"language_ids": [2, 3, 2]}, headers=HEADERS)
    assert res.status_code == 204
    assert rec.names() == ["insert_languages", "delete_languages_not_in"]
    assert rec.calls[0][1]["args"] == (900, [2, 3]) and rec.calls[1][1]["args"] == (900, [2, 3])
    assert conn.transactions == 1


def test_published_tutor_cannot_remove_the_last_language(client: TestClient, rec: Recorder, conn: FakeConn) -> None:
    rec.fail["delete_languages_not_in"] = check_violation(None, "A published tutor must keep at least one teaching language")
    res = client.put("/v1/me/tutor/languages", json={"language_ids": []}, headers=HEADERS)
    assert res.status_code == 422 and "at least one teaching language" in res.json()["error"]["message"]
    assert conn.rolled_back == 1


def test_unknown_language_is_a_field_error(client: TestClient, rec: Recorder) -> None:
    rec.fail["insert_languages"] = foreign_key_violation("tutor_teaching_languages_language_id_fkey")
    res = client.put("/v1/me/tutor/languages", json={"language_ids": [999]}, headers=HEADERS)
    assert res.status_code == 422 and "language_ids" in res.json()["error"]["fields"]


def test_service_areas_replace_the_list_for_the_session_tutor(client: TestClient, rec: Recorder, conn: FakeConn) -> None:
    res = client.put("/v1/me/tutor/service-areas", json={"locality_ids": [7, 8]}, headers=HEADERS)
    assert res.status_code == 204
    assert rec.names() == ["insert_service_areas", "delete_service_areas_not_in"]
    assert rec.calls[1][1]["args"] == (900, [7, 8]) and conn.transactions == 1


def test_unknown_locality_is_a_field_error(client: TestClient, rec: Recorder) -> None:
    rec.fail["insert_service_areas"] = foreign_key_violation("tutor_service_areas_locality_id_fkey")
    res = client.put("/v1/me/tutor/service-areas", json={"locality_ids": [999]}, headers=HEADERS)
    assert res.status_code == 422 and "locality_ids" in res.json()["error"]["fields"]


@pytest.mark.parametrize("path,body", [("languages", {"language_ids": ["a"]}), ("languages", {}), ("languages", {"language_ids": [1], "tutor_id": 5}),
                                       ("service-areas", {"locality_ids": [0]}), ("service-areas", {"locality_ids": list(range(1, 102))})])
def test_bad_list_bodies_are_rejected(client: TestClient, rec: Recorder, path: str, body: dict) -> None:
    assert client.put(f"/v1/me/tutor/{path}", json=body, headers=HEADERS).status_code == 422
    assert rec.calls == []


@pytest.mark.anyio
async def test_repository_refuses_columns_outside_the_allow_list() -> None:
    # Real functions (not the fakes): a column name that is not editable must be refused before any SQL runs.
    import importlib

    real = importlib.reload(tutor_profiles)
    for bad in ("profile_status", "user_id", "submitted_for_review_at", "bio = 'x', profile_status"):
        with pytest.raises(ValueError):
            await real.update_tutor_profile(object(), 1, {bad: "x"})  # type: ignore[arg-type]
