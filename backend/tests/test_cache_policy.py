"""Cache-Control policy of the NoStoreByDefault middleware, through the real FastAPI app.

MOCKED (no database): repositories and services are replaced by stubs, so only the HTTP layer and the middleware
run. The policy under test:

* every /v1 response is `Cache-Control: no-store` ...
* ... except a SUCCESSFUL response from an explicitly public route (tutor search, public tutor profile, reference
  data), which is left as the route made it;
* every error response (>= 400), public or private, is `no-store`, including the 500 for an unhandled exception,
  which Starlette produces OUTSIDE ordinary middleware.
"""
import re
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from typing import Any

import pytest
from fastapi import Response
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient

from app.api.deps import optional_user
from app.core.config import Settings
from app.core.errors import AppError, DatabaseUnavailableError
from app.db.connection import get_conn, get_public_conn
from app.main import NoStoreByDefault, create_app, is_public_cacheable_route
from app.repositories import public_tutors, reference_data
from app.services import admin_service, tutor_listing_service, tutor_service
from tests.support import HEADERS, ORIGIN, FakeConn, FakeDbError, make_user
from tests.test_discovery import PROFILE_JSON, REFERENCE_JSON
from tests.test_tutor_profile import DASHBOARD, EDIT

TUTOR = make_user("tutor", tutor_id=900)
SUSPENDED_TUTOR = make_user("tutor", tutor_id=900, account_status="suspended")
PARENT = make_user("parent")
ADMIN = make_user("admin", user_id=7001)

FEE = {"subject_id": 12, "teaching_mode": "home", "amount_inr": 500, "fee_unit": "hourly"}
SLOT = {"day_of_week": 1, "start_time": "17:00:00", "end_time": "19:00:00"}
DOC = {"verification_type": "identity", "document_reference": "https://drive.example.com/aadhaar"}
SEARCH_URL = "/v1/tutors/search?mode=online"  # `mode` is required


# ---------- helpers ----------

def _stub(monkeypatch, module: Any, name: str, result: Any = None) -> None:
    """Replace `module.name` with an async stub that returns `result`, or raises it when it is an exception."""

    async def fn(*args: Any, **kwargs: Any) -> Any:
        if isinstance(result, BaseException):
            raise result
        return result

    monkeypatch.setattr(module, name, fn)


@pytest.fixture
def stubs(monkeypatch) -> Any:
    """Every repository/service call the routes below make returns canned data. Tests re-stub to inject failures."""

    def install() -> None:
        _stub(monkeypatch, reference_data, "get_reference_data", REFERENCE_JSON)
        _stub(monkeypatch, reference_data, "list_subjects_for_level", [])
        _stub(monkeypatch, public_tutors, "search_tutors", [])
        _stub(monkeypatch, public_tutors, "get_public_tutor_genders", [])
        _stub(monkeypatch, public_tutors, "get_public_tutor_locations", [])

        async def profile(conn: Any, tutor_id: int) -> dict[str, Any]:
            if tutor_id != 7:
                raise FakeDbError("TL404")  # what the real function raises for an unpublished or missing tutor
            return PROFILE_JSON

        monkeypatch.setattr(public_tutors, "get_public_tutor_profile", profile)

        _stub(monkeypatch, tutor_service, "dashboard", DASHBOARD)
        _stub(monkeypatch, tutor_service, "profile_for_edit", EDIT)
        _stub(monkeypatch, tutor_service, "offering_rows", EDIT["offering_rows"])
        _stub(monkeypatch, tutor_service, "submit_for_review", "pending_review")
        _stub(monkeypatch, tutor_listing_service, "add_fee_option", EDIT["fee_options"][0])
        _stub(monkeypatch, tutor_listing_service, "set_fee_option_active", None)
        _stub(monkeypatch, tutor_listing_service, "add_slot", EDIT["availability"][0])
        _stub(monkeypatch, tutor_listing_service, "retire_slot", None)
        _stub(monkeypatch, tutor_listing_service, "submit_verification", None)

        _stub(monkeypatch, admin_service, "tutor_queue", [])
        _stub(monkeypatch, admin_service, "pending_verifications", [])
        _stub(monkeypatch, admin_service, "reviews", [])
        _stub(monkeypatch, admin_service, "decide_verification", None)
        _stub(monkeypatch, admin_service, "publish_profile", None)

    install()
    return monkeypatch


def _add_route_first(app: Any, method: str, path: str, endpoint: Callable[..., Any]) -> None:
    """Register a stub route ahead of the catch-all /v1/tutors/{tutor_id}, before the first request."""
    app.router.routes.insert(0, APIRoute(path, endpoint, methods=[method]))


@contextmanager
def client_for(user: Any = None, *, configure: Callable[[Any], None] | None = None) -> Iterator[TestClient]:
    """The real app, signed in as `user` (None = signed out). Unhandled exceptions become 500 responses, as in
    production, instead of being re-raised into the test."""
    app = create_app(
        Settings(database_url="postgresql://unused", session_secret="s" * 40, cors_origins=ORIGIN),
        connect_database=False,
    )

    async def fake_conn() -> Any:
        yield FakeConn()

    async def fake_user() -> Any:
        return user

    app.dependency_overrides[get_conn] = fake_conn
    app.dependency_overrides[get_public_conn] = fake_conn
    app.dependency_overrides[optional_user] = fake_user
    if configure:
        configure(app)
    with TestClient(app, raise_server_exceptions=False) as client:
        yield client


def _call(client: TestClient, method: str, path: str, body: Any = None, headers: dict[str, str] | None = None):
    kwargs: dict[str, Any] = {"headers": HEADERS if headers is None else headers}
    if body is not None:
        kwargs["json"] = body
    return client.request(method, path, **kwargs)


def assert_no_store(res: Any) -> None:
    """Exactly one Cache-Control header, and it is `no-store`."""
    assert res.headers.get_list("cache-control") == ["no-store"], (res.status_code, dict(res.headers))


# Private success responses: (user, method, path, body, expected status).
PRIVATE_TUTOR_OK = [
    (TUTOR, "GET", "/v1/me/tutor/dashboard", None, 200),
    (TUTOR, "GET", "/v1/me/tutor/profile", None, 200),
    (TUTOR, "GET", "/v1/me/tutor/offerings", None, 200),
    (TUTOR, "POST", "/v1/me/tutor/submit", None, 200),
    (TUTOR, "POST", "/v1/me/tutor/fee-options", FEE, 201),
    (TUTOR, "PATCH", "/v1/me/tutor/fee-options/5", {"is_active": False}, 204),
    (TUTOR, "POST", "/v1/me/tutor/availability", SLOT, 201),
    (TUTOR, "PATCH", "/v1/me/tutor/availability/8", {"is_active": False}, 204),
    (TUTOR, "POST", "/v1/me/tutor/verifications", DOC, 204),
]
PRIVATE_ADMIN_OK = [
    (ADMIN, "GET", "/v1/admin/tutors", None, 200),
    (ADMIN, "GET", "/v1/admin/verifications/pending", None, 200),
    (ADMIN, "GET", "/v1/admin/reviews", None, 200),
    (ADMIN, "PATCH", "/v1/admin/verifications/31", {"status": "approved"}, 204),
    (ADMIN, "POST", "/v1/admin/tutors/12/publish", None, 204),
]
PRIVATE_SESSION_OK = [(TUTOR, "GET", "/v1/auth/me", None, 200)]


# ---------- public discovery and reference data keep their caching ----------

@pytest.mark.parametrize("path", [SEARCH_URL, "/v1/tutors/7"])
def test_public_tutor_discovery_successes_are_not_forced_to_no_store(stubs, path: str) -> None:
    with client_for(None) as client:
        res = client.get(path)
    assert res.status_code == 200
    assert "no-store" not in res.headers.get("cache-control", "")


@pytest.mark.parametrize("path", ["/v1/reference-data", "/v1/reference-data/subjects?education_level=Schooling"])
def test_reference_data_keeps_its_own_five_minute_policy(stubs, path: str) -> None:
    with client_for(None) as client:
        res = client.get(path)
    assert res.status_code == 200
    assert res.headers.get_list("cache-control") == ["public, max-age=300"]


def test_public_success_still_carries_cors_headers(stubs) -> None:
    with client_for(None) as client:
        res = client.get(SEARCH_URL, headers={"Origin": ORIGIN})
    assert res.status_code == 200 and res.headers["access-control-allow-origin"] == ORIGIN


# ---------- public routes: errors are never cacheable ----------

@pytest.mark.parametrize(
    ("path", "status"),
    [
        ("/v1/tutors/9", 404),  # TL404 from the database function: unpublished or missing tutor
        ("/v1/tutors/0", 404),  # an id that cannot exist, rejected by the service before any query
        ("/v1/tutors/not-a-number", 404),
        ("/v1/reference-data/subjects", 422),  # missing required query field
        ("/v1/reference-data/subjects?education_level=Nope", 422),
    ],
)
def test_public_route_errors_are_no_store(stubs, path: str, status: int) -> None:
    with client_for(None) as client:
        res = client.get(path)
    assert res.status_code == status
    assert_no_store(res)


def test_public_search_validation_error_is_no_store(stubs) -> None:
    with client_for(None) as client:
        res = client.get("/v1/tutors/search", params={"mode": "no-such-mode"})
    assert res.status_code == 422
    assert_no_store(res)


# ---------- private routes: every success is no-store ----------

@pytest.mark.parametrize(
    ("user", "method", "path", "body", "status"),
    PRIVATE_TUTOR_OK + PRIVATE_ADMIN_OK + PRIVATE_SESSION_OK,
    ids=lambda v: v if isinstance(v, str) and v.startswith(("/", "GET", "POST", "PATCH")) else "",
)
def test_private_successes_are_no_store(stubs, user: Any, method: str, path: str, body: Any, status: int) -> None:
    with client_for(user) as client:
        res = _call(client, method, path, body)
    assert res.status_code == status, res.text
    assert_no_store(res)


# ---------- 401, 403, 404 ----------

@pytest.mark.parametrize(
    ("method", "path", "body"),
    [(m, p, b) for _, m, p, b, _ in PRIVATE_TUTOR_OK + PRIVATE_ADMIN_OK + PRIVATE_SESSION_OK],
)
def test_401_on_every_private_route_is_no_store(stubs, method: str, path: str, body: Any) -> None:
    with client_for(None) as client:
        res = _call(client, method, path, body)
    assert res.status_code == 401, res.text
    assert_no_store(res)


@pytest.mark.parametrize(
    ("user", "method", "path", "body"),
    [
        (PARENT, "GET", "/v1/me/tutor/dashboard", None),
        (PARENT, "GET", "/v1/me/tutor/profile", None),
        (PARENT, "GET", "/v1/me/tutor/offerings", None),
        (PARENT, "POST", "/v1/me/tutor/verifications", DOC),
        (PARENT, "GET", "/v1/admin/tutors", None),
        (TUTOR, "GET", "/v1/admin/tutors", None),
        (TUTOR, "GET", "/v1/admin/verifications/pending", None),
        (TUTOR, "PATCH", "/v1/admin/verifications/31", {"status": "approved"}),
        (SUSPENDED_TUTOR, "POST", "/v1/me/tutor/verifications", DOC),  # suspended accounts may not write
    ],
)
def test_403_wrong_role_or_suspended_is_no_store(stubs, user: Any, method: str, path: str, body: Any) -> None:
    with client_for(user) as client:
        res = _call(client, method, path, body)
    assert res.status_code == 403, res.text
    assert_no_store(res)


def test_403_from_a_foreign_origin_is_no_store(stubs) -> None:
    with client_for(TUTOR) as client:
        res = _call(client, "POST", "/v1/me/tutor/verifications", DOC, headers={"Origin": "https://evil.example"})
    assert res.status_code == 403
    assert_no_store(res)


@pytest.mark.parametrize("path", ["/v1", "/v1/", "/v1/no-such-route", "/v1/me/tutor/no-such-route", "/v1/admin/nope"])
def test_404_for_unknown_v1_paths_is_no_store(stubs, path: str) -> None:
    with client_for(ADMIN) as client:
        res = client.get(path)
    assert res.status_code == 404
    assert_no_store(res)


def test_404_from_a_private_service_is_no_store(stubs) -> None:
    _stub(stubs, tutor_listing_service, "retire_slot", AppError(404, "not_found", "Slot not found."))
    with client_for(TUTOR) as client:
        res = client.patch("/v1/me/tutor/availability/9", json={"is_active": False}, headers=HEADERS)
    assert res.status_code == 404
    assert_no_store(res)


def test_422_on_a_private_route_is_no_store(stubs) -> None:
    with client_for(TUTOR) as client:
        res = client.post("/v1/me/tutor/verifications", json={"verification_type": "nope"}, headers=HEADERS)
    assert res.status_code == 422
    assert_no_store(res)


# ---------- 500 and 503: errors that do not travel the ordinary route -> handler path ----------

BOOM = RuntimeError("secret internal detail")


@pytest.mark.parametrize(
    ("user", "method", "path", "module", "name", "body"),
    [
        (TUTOR, "GET", "/v1/me/tutor/dashboard", tutor_service, "dashboard", None),
        (TUTOR, "GET", "/v1/me/tutor/profile", tutor_service, "profile_for_edit", None),
        (TUTOR, "GET", "/v1/me/tutor/offerings", tutor_service, "offering_rows", None),
        (TUTOR, "POST", "/v1/me/tutor/verifications", tutor_listing_service, "submit_verification", DOC),
        (ADMIN, "GET", "/v1/admin/tutors", admin_service, "tutor_queue", None),
        (None, "GET", SEARCH_URL, public_tutors, "search_tutors", None),  # public route, error response
        (None, "GET", "/v1/reference-data", reference_data, "get_reference_data", None),
    ],
)
def test_500_from_an_unhandled_exception_is_no_store(
    stubs, user: Any, method: str, path: str, module: Any, name: str, body: Any
) -> None:
    """Unhandled exceptions are answered by Starlette's ServerErrorMiddleware, which wraps ordinary middleware. This
    fails if NoStoreByDefault is added with add_middleware instead of being the outermost layer."""
    _stub(stubs, module, name, BOOM)
    with client_for(user) as client:
        res = _call(client, method, path, body)
    assert res.status_code == 500
    assert res.json()["error"]["code"] == "internal" and "secret internal detail" not in res.text
    assert_no_store(res)


def test_500_from_an_unmapped_database_error_is_no_store(stubs) -> None:
    """This 500 is produced by the psycopg exception handler (inside the middleware stack), a different path."""
    _stub(stubs, tutor_service, "dashboard", FakeDbError("XX000"))
    with client_for(TUTOR) as client:
        res = client.get("/v1/me/tutor/dashboard")
    assert res.status_code == 500 and res.json()["error"]["code"] == "internal"
    assert_no_store(res)


def test_503_database_unavailable_is_no_store(stubs) -> None:
    _stub(stubs, tutor_service, "dashboard", DatabaseUnavailableError())
    with client_for(TUTOR) as client:
        res = client.get("/v1/me/tutor/dashboard")
    assert res.status_code == 503
    assert_no_store(res)


def test_moving_the_middleware_outermost_does_not_change_cors_on_handled_responses(stubs) -> None:
    """NoStoreByDefault now wraps CORSMiddleware instead of sitting inside it. Handled responses (200, 404) must keep
    their CORS headers. NOTE: the 500 for an unhandled exception comes from ServerErrorMiddleware, which has always
    been outside CORSMiddleware, so it carries no CORS headers; that is existing behaviour and is deliberately not
    asserted either way here."""
    with client_for(TUTOR) as client:
        ok = client.get("/v1/auth/me", headers={"Origin": ORIGIN})
        missing = client.get("/v1/no-such-route", headers={"Origin": ORIGIN})
    for res in (ok, missing):
        assert res.headers["access-control-allow-origin"] == ORIGIN and "Origin" in res.headers["vary"]
        assert_no_store(res)


# ---------- ordering ----------

def test_no_store_is_the_outermost_layer_of_the_app() -> None:
    with client_for(None) as client:
        client.get("/v1/no-such-route")  # the middleware stack is built on first use
        assert isinstance(client.app.middleware_stack, NoStoreByDefault)


# ---------- the explicit public allow-list ----------

@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("GET", "/v1/reference-data"),
        ("GET", "/v1/reference-data/subjects"),
        ("GET", "/v1/tutors/search"),
        ("GET", "/v1/tutors/7"),
        ("GET", "/v1/tutors/9223372036854775807"),
        ("HEAD", "/v1/tutors/7"),
    ],
)
def test_public_routes_are_matched(method: str, path: str) -> None:
    assert is_public_cacheable_route(method, path)


@pytest.mark.parametrize(
    "path",
    [
        # the private tutor endpoints named in the review, were they ever mounted under /v1/tutors/
        "/v1/tutors/dashboard", "/v1/tutors/profile", "/v1/tutors/offerings", "/v1/tutors/fee-options",
        "/v1/tutors/availability", "/v1/tutors/verifications",
        # where they are actually mounted
        "/v1/me/tutor/dashboard", "/v1/me/tutor/profile", "/v1/me/tutor/offerings", "/v1/me/tutor/fee-options",
        "/v1/me/tutor/availability", "/v1/me/tutor/verifications",
        "/v1/admin/tutors", "/v1/admin/verifications/pending", "/v1/admin/reviews",
        "/v1/auth/me", "/v1/me/students", "/v1/me/enquiries",
        # look-alikes of the public paths
        "/v1/tutors", "/v1/tutors/", "/v1/tutors/search/", "/v1/tutors/search/extra", "/v1/tutors/7/", "/v1/tutors/7/reviews",
        "/v1/tutors/-1", "/v1/tutors/7a", "/v1/tutors/%37", "/v1/tutors/\u0667", "/v1/tutors/7\n",
        "/v1/reference-datafoo", "/v1/reference-data/", "/v1/reference-data/private", "/v1/reference-data/subjects/x",
        "/v1", "/v1/", "/health", "/v2/tutors/search",
    ],
)
def test_everything_else_is_private(path: str) -> None:
    assert not is_public_cacheable_route("GET", path)


@pytest.mark.parametrize("method", ["POST", "PUT", "PATCH", "DELETE", "OPTIONS", ""])
@pytest.mark.parametrize("path", ["/v1/tutors/search", "/v1/tutors/7", "/v1/reference-data"])
def test_only_reads_can_be_public(method: str, path: str) -> None:
    assert not is_public_cacheable_route(method, path)


def test_the_public_set_is_exactly_the_four_known_routes() -> None:
    """Sweeps every /v1 operation the app really registers (via its OpenAPI schema, which is version-independent):
    a new route under /v1 is private unless the allow-list is deliberately edited."""
    app = create_app(Settings(database_url="postgresql://unused", session_secret="s" * 40), connect_database=False)
    http_methods = {"get", "head", "post", "put", "patch", "delete", "options"}
    operations = [
        (method.upper(), path)
        for path, item in app.openapi()["paths"].items()
        if path.startswith("/v1")
        for method in item
        if method in http_methods
    ]
    assert len(operations) > 30  # the sweep must not be vacuous
    public = {
        (method, path) for method, path in operations if is_public_cacheable_route(method, re.sub(r"\{[^}]+\}", "7", path))
    }
    assert public == {
        ("GET", "/v1/reference-data"),
        ("GET", "/v1/reference-data/subjects"),
        ("GET", "/v1/tutors/search"),
        ("GET", "/v1/tutors/{tutor_id}"),
    }


# ---------- a new or misbehaving route cannot become cacheable by accident ----------

def test_a_new_route_under_the_old_broad_prefix_is_private() -> None:
    """The reported defect: a SUCCESSFUL response under /v1/tutors/ or /v1/reference-data used to be exempted."""

    async def private_dashboard() -> dict[str, str]:
        return {"private": "data"}

    def configure(app: Any) -> None:
        for path in ("/v1/tutors/dashboard", "/v1/tutors/profile", "/v1/reference-datafoo", "/v1/reference-data/private"):
            _add_route_first(app, "GET", path, private_dashboard)

    with client_for(None, configure=configure) as client:
        for path in ("/v1/tutors/dashboard", "/v1/tutors/profile", "/v1/reference-datafoo", "/v1/reference-data/private"):
            res = client.get(path)
            assert res.status_code == 200, path
            assert_no_store(res)


def test_a_private_route_cannot_set_a_cacheable_policy_by_mistake() -> None:
    async def leaky(response: Response) -> dict[str, str]:
        response.headers["Cache-Control"] = "public, max-age=999"
        return {"private": "data"}

    async def leaky_error() -> JSONResponse:
        return JSONResponse({"error": "x"}, status_code=404, headers={"Cache-Control": "public, max-age=999"})

    def configure(app: Any) -> None:
        _add_route_first(app, "GET", "/v1/me/leaky", leaky)
        _add_route_first(app, "GET", "/v1/me/leaky-error", leaky_error)

    with client_for(TUTOR, configure=configure) as client:
        assert_no_store(client.get("/v1/me/leaky"))
        assert_no_store(client.get("/v1/me/leaky-error"))


def test_routes_outside_v1_are_left_alone() -> None:
    async def other() -> dict[str, str]:
        return {"ok": "yes"}

    with client_for(None, configure=lambda app: _add_route_first(app, "GET", "/not-v1", other)) as client:
        assert client.get("/not-v1").headers.get("cache-control") is None
