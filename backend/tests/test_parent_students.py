"""Phase 4a: a parent's students and contact preference, through the real FastAPI app with a fake repository."""
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.repositories import students
from tests.support import (
    HEADERS,
    FakeConn,
    Who,
    build_client,
    foreign_key_violation,
    make_user,
    restrict_violation,
)

STUDENT_ROW = {
    "student_id": 31, "student_name": "Riya", "board_id": 1, "board_name": "CBSE", "grade_id": 3,
    "grade_name": "Class 3", "education_level": "Schooling", "required_subject_ids": [12, 13],
    "required_subjects": ["Maths", "Science"],
}
BODY = {"student_name": "  Riya   Rao ", "board_id": 1, "grade_id": 3, "required_subject_ids": [12, 13, 12]}


class Recorder:
    def __init__(self) -> None:
        self.calls: list[tuple[str, dict[str, Any]]] = []
        self.owned: set[int] = {31}  # students that belong to the signed-in parent
        self.fail_on_insert: Exception | None = None
        self.fail_on_delete: Exception | None = None
        self.contact_updated = True

    def seen(self, name: str) -> dict[str, Any]:
        return next(args for call, args in self.calls if call == name)


@pytest.fixture
def rec(monkeypatch) -> Recorder:
    r = Recorder()

    async def list_parent_students(conn, user_id):
        r.calls.append(("list", {"user_id": user_id}))
        return [dict(STUDENT_ROW, parent_profile_id=500, email="leak@example.com")]

    async def insert_student(conn, **kw):
        if r.fail_on_insert:
            raise r.fail_on_insert
        r.calls.append(("insert", kw))
        return 77

    async def update_student(conn, **kw):
        r.calls.append(("update", kw))
        return kw["student_id"] in r.owned

    async def replace_required_subjects(conn, student_id, subject_ids):
        r.calls.append(("replace_subjects", {"student_id": student_id, "subject_ids": subject_ids}))

    async def delete_student(conn, **kw):
        if r.fail_on_delete:
            raise r.fail_on_delete
        r.calls.append(("delete", kw))
        return kw["student_id"] in r.owned

    async def update_contact_method(conn, **kw):
        r.calls.append(("contact", kw))
        return r.contact_updated

    for fn in (list_parent_students, insert_student, update_student, replace_required_subjects, delete_student, update_contact_method):
        monkeypatch.setattr(students, fn.__name__, fn)
    return r


@pytest.fixture
def who() -> Who:
    return Who(make_user("parent"))


@pytest.fixture
def conn() -> FakeConn:
    return FakeConn()


@pytest.fixture
def client(rec, who, conn):
    yield from build_client(who, conn)


# ---------- list ----------

def test_list_students_uses_the_session_user_and_returns_only_known_fields(client: TestClient, rec: Recorder) -> None:
    res = client.get("/v1/me/students")
    assert res.status_code == 200
    assert rec.seen("list") == {"user_id": 10}
    row = res.json()[0]
    assert row["student_id"] == "31" and row["board_id"] == "1" and row["grade_id"] == "3"
    assert row["required_subject_ids"] == ["12", "13"] and row["required_subjects"] == ["Maths", "Science"]
    assert "parent_profile_id" not in row and "email" not in row and "leak@example.com" not in res.text


# ---------- create ----------

def test_create_student_uses_profile_from_session_cleans_input_and_is_one_transaction(
    client: TestClient, rec: Recorder, conn: FakeConn
) -> None:
    res = client.post("/v1/me/students", json=BODY, headers=HEADERS)
    assert res.status_code == 201 and res.json() == {"student_id": "77"}
    inserted = rec.seen("insert")
    assert inserted["parent_profile_id"] == 500
    assert inserted["student_name"] == "Riya Rao" and inserted["board_id"] == 1
    assert rec.seen("replace_subjects")["subject_ids"] == [12, 13]  # repeats dropped, order kept
    assert conn.transactions == 1


def test_create_student_blank_name_is_stored_as_null(client: TestClient, rec: Recorder) -> None:
    client.post("/v1/me/students", json={**BODY, "student_name": "   "}, headers=HEADERS)
    assert rec.seen("insert")["student_name"] is None


def test_create_student_never_accepts_a_parent_id_from_the_browser(client: TestClient, rec: Recorder) -> None:
    res = client.post("/v1/me/students", json={**BODY, "parent_profile_id": 999}, headers=HEADERS)
    assert res.status_code == 422 and "parent_profile_id" in res.json()["error"]["fields"]
    assert not rec.calls


@pytest.mark.parametrize(
    "changes, field",
    [
        ({"board_id": 0}, "board_id"),
        ({"grade_id": "abc"}, "grade_id"),
        ({"board_id": None}, "board_id"),
        ({"required_subject_ids": [0]}, "required_subject_ids.0"),
        ({"student_name": "x" * 151}, "student_name"),
    ],
)
def test_create_student_validation_names_the_field(client: TestClient, changes: dict[str, Any], field: str) -> None:
    res = client.post("/v1/me/students", json={**BODY, **changes}, headers=HEADERS)
    assert res.status_code == 422 and field in res.json()["error"]["fields"]


def test_create_student_with_an_unknown_board_names_the_field(client: TestClient, rec: Recorder, conn: FakeConn) -> None:
    rec.fail_on_insert = foreign_key_violation("student_profiles_board_id_fkey")
    res = client.post("/v1/me/students", json=BODY, headers=HEADERS)
    assert res.status_code == 422 and "board_id" in res.json()["error"]["fields"]
    assert conn.rolled_back == 1 and "private database detail" not in res.text


# ---------- update ----------

def test_update_student_replaces_subjects_in_one_transaction(client: TestClient, rec: Recorder, conn: FakeConn) -> None:
    res = client.put("/v1/me/students/31", json=BODY, headers=HEADERS)
    assert res.status_code == 204 and res.content == b""
    assert rec.seen("update")["parent_profile_id"] == 500
    assert rec.seen("replace_subjects")["student_id"] == 31
    assert conn.transactions == 1


def test_update_someone_elses_student_is_404_and_changes_no_subjects(client: TestClient, rec: Recorder, conn: FakeConn) -> None:
    res = client.put("/v1/me/students/32", json=BODY, headers=HEADERS)
    assert res.status_code == 404 and res.json()["error"]["code"] == "not_found"
    assert not any(call == "replace_subjects" for call, _ in rec.calls)
    assert conn.rolled_back == 1


@pytest.mark.parametrize("raw", ["abc", "0", "-1", "1.5", "99999999999999999999"])
def test_student_ids_that_cannot_exist_are_404_before_the_database(client: TestClient, rec: Recorder, raw: str) -> None:
    assert client.put(f"/v1/me/students/{raw}", json=BODY, headers=HEADERS).status_code == 404
    assert client.delete(f"/v1/me/students/{raw}", headers=HEADERS).status_code == 404
    assert not rec.calls


# ---------- delete ----------

def test_delete_student(client: TestClient, rec: Recorder) -> None:
    res = client.delete("/v1/me/students/31", headers=HEADERS)
    assert res.status_code == 204
    assert rec.seen("delete") == {"student_id": 31, "parent_profile_id": 500}


def test_delete_someone_elses_student_is_404(client: TestClient) -> None:
    assert client.delete("/v1/me/students/32", headers=HEADERS).status_code == 404


def test_delete_student_with_enquiries_is_a_readable_409(client: TestClient, rec: Recorder) -> None:
    rec.fail_on_delete = restrict_violation("fk_enquiry_student_owner")
    res = client.delete("/v1/me/students/31", headers=HEADERS)
    assert res.status_code == 409
    assert res.json()["error"]["code"] == "dependency" and "enquiries" in res.json()["error"]["message"]
    assert "private database detail" not in res.text


# ---------- contact preference ----------

@pytest.mark.parametrize("method", ["email", "phone", None])
def test_set_contact_method(client: TestClient, rec: Recorder, method: str | None) -> None:
    res = client.patch("/v1/me/parent-profile", json={"preferred_contact_method": method}, headers=HEADERS)
    assert res.status_code == 204
    assert rec.seen("contact") == {"user_id": 10, "method": method}


@pytest.mark.parametrize("body", [{"preferred_contact_method": "fax"}, {}, {"preferred_contact_method": "email", "role": "admin"}])
def test_set_contact_method_rejects_bad_bodies(client: TestClient, rec: Recorder, body: dict[str, Any]) -> None:
    assert client.patch("/v1/me/parent-profile", json=body, headers=HEADERS).status_code == 422
    assert not rec.calls


# ---------- who may call ----------

def test_signed_out_is_401_everywhere(client: TestClient, who: Who) -> None:
    who.user = None
    assert client.get("/v1/me/students").status_code == 401
    assert client.post("/v1/me/students", json=BODY, headers=HEADERS).status_code == 401
    assert client.patch("/v1/me/parent-profile", json={"preferred_contact_method": "email"}, headers=HEADERS).status_code == 401


@pytest.mark.parametrize("role", ["tutor", "admin"])
def test_only_parents_can_use_student_routes(client: TestClient, who: Who, rec: Recorder, role: str) -> None:
    who.user = make_user(role)
    assert client.get("/v1/me/students").status_code == 403
    assert client.post("/v1/me/students", json=BODY, headers=HEADERS).status_code == 403
    assert client.put("/v1/me/students/31", json=BODY, headers=HEADERS).status_code == 403
    assert client.delete("/v1/me/students/31", headers=HEADERS).status_code == 403
    assert not rec.calls


def test_suspended_parent_can_read_but_not_write(client: TestClient, who: Who, rec: Recorder) -> None:
    who.user = make_user("parent", account_status="suspended")
    assert client.get("/v1/me/students").status_code == 200
    assert client.post("/v1/me/students", json=BODY, headers=HEADERS).status_code == 403
    assert client.delete("/v1/me/students/31", headers=HEADERS).status_code == 403
    assert not any(call in {"insert", "delete"} for call, _ in rec.calls)


def test_parent_without_a_profile_row_gets_404(client: TestClient, who: Who) -> None:
    who.user = make_user("parent", parent_profile_id=None)
    assert client.get("/v1/me/students").status_code == 404
    assert client.post("/v1/me/students", json=BODY, headers=HEADERS).status_code == 404


def test_writes_from_a_foreign_origin_are_refused(client: TestClient, rec: Recorder) -> None:
    res = client.post("/v1/me/students", json=BODY, headers={"Origin": "https://evil.example"})
    assert res.status_code == 403 and not rec.calls
