"""Phase 3 behaviour through the real FastAPI app: reference data, tutor search, public profile.

The repositories are replaced by in-memory fakes, so the real SQL and the database functions are NOT exercised
here (that needs the integration tests against a Neon branch).
"""
from types import SimpleNamespace
from typing import Any

import psycopg
import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.db.connection import get_conn, get_public_conn
from app.main import create_app
from app.repositories import public_tutors, reference_data

REFERENCE_JSON = {
    "boards": [{"board_id": 1, "board_name": "CBSE", "is_active": True}],
    "grades": [{"grade_id": 3, "grade_name": "Class 3", "education_level": "Schooling", "sort_order": 3}],
    "subjects": [{"subject_id": 12, "subject_name": "Maths", "levels": ["Schooling"]}],
    "languages": [{"language_id": 2, "language_name": "Hindi"}],
    "localities": [{"locality_id": 40, "locality_name": "Seven Bungalows", "city": "Mumbai", "latitude": 19.1}],
}

SEARCH_ROW = {
    "tutor_id": 7, "full_name": "Tanvi Shah", "bio": None, "qualifications_summary": "B.Sc Maths",
    "experience_years": 4.5, "photo_url": None, "offers_home_tuition": True, "offers_online_tuition": False,
    "time_zone": "Asia/Kolkata", "review_count": 3, "avg_rating": 4.67, "offers_tutor_home_tuition": False,
    "home_locality_id": None, "home_locality_name": None, "distance_km": None,
}

PROFILE_JSON = {
    **{k: v for k, v in SEARCH_ROW.items() if k != "distance_km"},
    "email": "private@example.com",  # must never be returned even if a view starts exposing it
    "languages": ["English", "Hindi"],
    "offerings": [{"board_id": 1, "board_name": "CBSE", "from_class": "Class 1", "to_class": "Class 5", "subjects": ["Maths"]}],
    "fee_options": [{"fee_option_id": 90, "tutor_id": 7, "subject_id": 12, "subject_name": "Maths",
                     "teaching_mode": "home", "amount_inr": 500, "fee_unit": "hourly"}],
    "service_areas": [{"locality_id": 40, "locality_name": "Seven Bungalows", "city": "Mumbai"}],
    "availability": [{"day_of_week": 1, "start_time": "16:00:00", "end_time": "18:00:00"}],
    "recent_reviews": [{"review_id": 5, "rating": 5, "review_text": "Great", "created_at": "2026-10-01T10:00:00+00:00"}],
}


GENDER_ROWS = [{"tutor_id": 7, "gender": "Female"}]
LOCATION_ROWS = [
    {"tutor_id": 7, "mode": "home", "service_area": "Mumbai", "locality_id": 40, "locality_name": "Seven Bungalows", "specific_area": "Near the park"},
    {"tutor_id": 7, "mode": "home", "service_area": "Thane", "locality_id": None, "locality_name": None, "specific_area": None},
    {"tutor_id": 7, "mode": "tutor_home", "service_area": "Navi Mumbai", "locality_id": 41, "locality_name": "Vashi", "specific_area": None},
]


class FakeDbError(psycopg.Error):
    """A database error with a chosen SQLSTATE and a private message that must never reach the browser."""

    def __init__(self, sqlstate: str) -> None:
        super().__init__("private database detail")
        self._sqlstate = sqlstate

    @property
    def diag(self) -> Any:  # type: ignore[override]
        return SimpleNamespace(sqlstate=self._sqlstate)


@pytest.fixture
def calls(monkeypatch) -> dict[str, Any]:
    seen: dict[str, Any] = {"search": None, "profile_id": None, "subjects_level": None}

    async def get_reference_data(conn):
        return REFERENCE_JSON

    async def list_subjects_for_level(conn, level):
        seen["subjects_level"] = level
        return [{"subject_id": 12, "subject_name": "Maths"}]

    async def search_tutors(conn, **kwargs):
        seen["search"] = kwargs
        return [SEARCH_ROW]

    async def get_public_tutor_profile(conn, tutor_id):
        seen["profile_id"] = tutor_id
        if tutor_id == 404:
            raise FakeDbError("TL404")
        return PROFILE_JSON

    async def get_public_tutor_genders(conn, tutor_ids):
        seen["genders_for"] = tutor_ids
        return GENDER_ROWS

    monkeypatch.setattr(public_tutors, "get_public_tutor_genders", get_public_tutor_genders)

    async def get_public_tutor_locations(conn, tutor_ids):
        seen["locations_for"] = tutor_ids
        return LOCATION_ROWS

    monkeypatch.setattr(public_tutors, "get_public_tutor_locations", get_public_tutor_locations)
    monkeypatch.setattr(reference_data, "get_reference_data", get_reference_data)
    monkeypatch.setattr(reference_data, "list_subjects_for_level", list_subjects_for_level)
    monkeypatch.setattr(public_tutors, "search_tutors", search_tutors)
    monkeypatch.setattr(public_tutors, "get_public_tutor_profile", get_public_tutor_profile)
    return seen


@pytest.fixture
def client(calls):
    app = create_app(
        Settings(database_url="postgresql://unused", session_secret="s" * 40), connect_database=False
    )

    async def fake_conn():
        yield object()

    app.dependency_overrides[get_conn] = fake_conn
    app.dependency_overrides[get_public_conn] = fake_conn
    with TestClient(app) as c:
        yield c


# ---------- reference data ----------

def test_public_service_area_may_have_no_locality_and_never_a_landmark() -> None:
    from app.schemas.tutors import PublicServiceAreaOut

    row = {"locality_id": None, "locality_name": "Thane", "city": "Thane", "specific_area": "private"}
    assert PublicServiceAreaOut.model_validate(row).model_dump() == {"locality_id": None, "locality_name": "Thane", "city": "Thane"}


def test_reference_data_is_public_with_string_ids_and_only_known_fields(client: TestClient) -> None:
    res = client.get("/v1/reference-data")
    assert res.status_code == 200
    body = res.json()
    assert set(body) == {"boards", "grades", "subjects", "languages", "localities", "service_areas"}
    assert body["boards"] == [{"board_id": "1", "board_name": "CBSE"}]  # is_active dropped, id is a string
    assert body["localities"][0] == {"locality_id": "40", "locality_name": "Seven Bungalows", "city": "Mumbai", "is_listed": False}  # latitude dropped
    assert body["grades"][0]["grade_id"] == "3" and body["grades"][0]["sort_order"] == 3
    assert body["subjects"][0]["levels"] == ["Schooling"]
    assert "max-age=300" in res.headers["cache-control"]


def test_subjects_for_level(client: TestClient, calls: dict[str, Any]) -> None:
    res = client.get("/v1/reference-data/subjects", params={"education_level": "Schooling"})
    assert res.status_code == 200
    assert res.json() == [{"subject_id": "12", "subject_name": "Maths"}]
    assert calls["subjects_level"] == "Schooling"
    missing = client.get("/v1/reference-data/subjects")
    assert missing.status_code == 422 and "education_level" in missing.json()["error"]["fields"]


@pytest.mark.parametrize("level", ["InvalidLevel", "schooling", "Junior%20college", " Schooling", ""])
def test_subjects_for_an_unknown_level_is_422_and_never_reaches_the_database(
    client: TestClient, calls: dict[str, Any], level: str
) -> None:
    res = client.get(f"/v1/reference-data/subjects?education_level={level}")
    assert res.status_code == 422
    error = res.json()["error"]
    assert error["code"] == "validation" and "education_level" in error["fields"]
    assert "Schooling" in error["fields"]["education_level"] and "Junior College" in error["fields"]["education_level"]
    assert calls["subjects_level"] is None


def test_subjects_accepts_both_real_levels(client: TestClient, calls: dict[str, Any]) -> None:
    for level in ("Schooling", "Junior College"):
        assert client.get("/v1/reference-data/subjects", params={"education_level": level}).status_code == 200
        assert calls["subjects_level"] == level


# ---------- search ----------

def test_search_home_returns_public_rows_with_string_ids(client: TestClient, calls: dict[str, Any]) -> None:
    res = client.get("/v1/tutors/search", params={"mode": "home", "locality_id": "40", "subject_id": 12})
    assert res.status_code == 200
    row = res.json()[0]
    assert row["tutor_id"] == "7" and row["full_name"] == "Tanvi Shah"
    assert row["avg_rating"] == 4.67 and row["experience_years"] == 4.5 and row["distance_km"] is None
    args = calls["search"]
    assert args["mode"] == "home" and args["locality_id"] == 40 and args["subject_id"] == 12
    assert args["board_id"] is None and args["grade_id"] is None and args["language_id"] is None
    assert args["limit"] == 20 and args["offset"] == 0
    assert float(args["max_distance_km"]) == 3.0  # the database default


def test_search_online_needs_no_locality(client: TestClient, calls: dict[str, Any]) -> None:
    res = client.get("/v1/tutors/search", params={"mode": "online", "max_distance_km": 99})
    assert res.status_code == 200  # distance is only checked for tutor_home
    assert calls["search"]["locality_id"] is None


def test_search_tutor_home_passes_distance(client: TestClient, calls: dict[str, Any]) -> None:
    res = client.get("/v1/tutors/search", params={"mode": "tutor_home", "locality_id": 40, "max_distance_km": 5})
    assert res.status_code == 200
    assert float(calls["search"]["max_distance_km"]) == 5.0


@pytest.mark.parametrize("mode", ["home", "tutor_home"])
def test_search_needs_no_place_at_all(client: TestClient, calls: dict[str, Any], mode: str) -> None:
    res = client.get("/v1/tutors/search", params={"mode": mode})
    assert res.status_code == 200
    assert calls["search"]["locality_id"] is None and calls["search"]["service_area"] is None


@pytest.mark.parametrize("mode", ["home", "tutor_home"])
def test_search_by_region_alone_passes_the_region(client: TestClient, calls: dict[str, Any], mode: str) -> None:
    res = client.get("/v1/tutors/search", params={"mode": mode, "service_area": "  Mira-Bhayandar "})
    assert res.status_code == 200
    assert calls["search"]["service_area"] == "Mira-Bhayandar" and calls["search"]["locality_id"] is None


def test_search_blank_region_means_no_region(client: TestClient, calls: dict[str, Any]) -> None:
    assert client.get("/v1/tutors/search", params={"mode": "home", "service_area": "  "}).status_code == 200
    assert calls["search"]["service_area"] is None


def test_search_region_name_has_a_length_limit(client: TestClient) -> None:
    res = client.get("/v1/tutors/search", params={"mode": "home", "service_area": "x" * 101})
    assert res.status_code == 422 and "service_area" in res.json()["error"]["fields"]


@pytest.mark.parametrize(
    "params, field",
    [
        ({}, "mode"),
        ({"mode": "teleport"}, "mode"),
        ({"mode": "tutor_home", "locality_id": 40, "max_distance_km": 11}, "max_distance_km"),
        ({"mode": "tutor_home", "locality_id": 40, "max_distance_km": -1}, "max_distance_km"),
        ({"mode": "online", "subject_id": "abc"}, "subject_id"),
        ({"mode": "online", "board_id": 0}, "board_id"),
        ({"mode": "online", "grade_id": 2**63}, "grade_id"),
        ({"mode": "online", "limit": "many"}, "limit"),
    ],
)
def test_search_validation_names_the_field(client: TestClient, params: dict[str, Any], field: str) -> None:
    res = client.get("/v1/tutors/search", params=params)
    assert res.status_code == 422
    body = res.json()["error"]
    assert body["code"] == "validation" and field in body["fields"]
    assert not any(key.startswith("query") for key in body["fields"])


def test_search_paging_is_clamped(client: TestClient, calls: dict[str, Any]) -> None:
    client.get("/v1/tutors/search", params={"mode": "online", "limit": 1000, "offset": -5})
    assert calls["search"]["limit"] == 100 and calls["search"]["offset"] == 0
    client.get("/v1/tutors/search", params={"mode": "online", "limit": 0, "offset": 40})
    assert calls["search"]["limit"] == 1 and calls["search"]["offset"] == 40


def test_search_route_is_not_swallowed_by_the_profile_route(client: TestClient, calls: dict[str, Any]) -> None:
    client.get("/v1/tutors/search", params={"mode": "online"})
    assert calls["search"] is not None and calls["profile_id"] is None


# ---------- public profile ----------

def test_profile_has_all_sections_string_ids_and_no_private_fields(client: TestClient, calls: dict[str, Any]) -> None:
    res = client.get("/v1/tutors/7")
    assert res.status_code == 200
    body = res.json()
    assert calls["profile_id"] == 7
    assert body["tutor_id"] == "7" and body["languages"] == ["English", "Hindi"]
    assert body["offerings"][0]["board_id"] == "1" and body["offerings"][0]["subjects"] == ["Maths"]
    assert body["fee_options"][0]["fee_option_id"] == "90" and body["fee_options"][0]["amount_inr"] == 500
    assert body["service_areas"][0]["locality_id"] == "40"
    assert body["availability"][0]["start_time"] == "16:00:00"
    assert body["recent_reviews"][0]["review_id"] == "5"
    assert "email" not in body and "distance_km" not in body
    assert "private@example.com" not in res.text


def test_search_rows_and_profile_show_the_tutors_public_gender(client: TestClient, calls: dict[str, Any]) -> None:
    row = client.get("/v1/tutors/search", params={"mode": "online"}).json()[0]
    profile = client.get("/v1/tutors/7").json()
    assert calls["genders_for"] == [7]
    assert row["gender"] == "Female" and profile["gender"] == "Female"


def test_search_rows_and_profile_show_where_the_tutor_teaches(client: TestClient, calls: dict[str, Any]) -> None:
    row = client.get("/v1/tutors/search", params={"mode": "online"}).json()[0]
    profile = client.get("/v1/tutors/7").json()
    assert calls["locations_for"] == [7]
    for body in (row, profile):
        assert body["tutor_home_area"] == {"service_area": "Navi Mumbai", "locality_id": "41", "locality_name": "Vashi", "specific_area": None}
        assert body["student_home_areas"] == [
            {"service_area": "Mumbai", "locality_id": "40", "locality_name": "Seven Bungalows", "specific_area": "Near the park"},
            {"service_area": "Thane", "locality_id": None, "locality_name": None, "specific_area": None},
        ]


def test_published_tutors_are_reported_as_verified(client: TestClient) -> None:
    profile = client.get("/v1/tutors/7").json()
    row = client.get("/v1/tutors/search", params={"mode": "online"}).json()[0]
    for body in (profile, row):
        assert body["identity_status"] == "approved" and body["qualification_status"] == "approved"


def test_profile_not_public_is_404_without_leaking_database_text(client: TestClient) -> None:
    res = client.get("/v1/tutors/404")  # fake raises TL404, as the database does for unpublished tutors
    assert res.status_code == 404
    assert res.json()["error"]["code"] == "not_found"
    assert "private database detail" not in res.text


@pytest.mark.parametrize("raw", ["abc", "0", "-3", "1.5", "99999999999999999999", "7%20OR%201=1"])
def test_profile_ids_that_cannot_exist_are_404_not_422(client: TestClient, calls: dict[str, Any], raw: str) -> None:
    res = client.get(f"/v1/tutors/{raw}")
    assert res.status_code == 404 and res.json()["error"]["code"] == "not_found"
    assert calls["profile_id"] is None  # never reached the database


def test_public_routes_never_return_401_even_with_a_bad_cookie(client: TestClient) -> None:
    client.cookies.set("tl_session", "garbage")
    assert client.get("/v1/reference-data").status_code == 200
    assert client.get("/v1/tutors/search", params={"mode": "online"}).status_code == 200
    assert client.get("/v1/tutors/7").status_code == 200
