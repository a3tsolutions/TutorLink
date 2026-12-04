import json

from app.core.errors import SQLSTATE_RESPONSES, sqlstate_response


class FakeDiagnostic:
    def __init__(self, sqlstate: str) -> None:
        self.sqlstate = sqlstate


class FakePostgresError(Exception):
    def __init__(self, sqlstate: str) -> None:
        super().__init__("private database detail must not be returned")
        self._fake_diag = FakeDiagnostic(sqlstate)

    @property
    def diag(self) -> FakeDiagnostic:
        return self._fake_diag


def test_known_sqlstates_map_to_frontend_status_and_code() -> None:
    for sqlstate, (status_code, code, _) in SQLSTATE_RESPONSES.items():
        response = sqlstate_response(FakePostgresError(sqlstate))
        assert response.status_code == status_code
        assert json.loads(response.body)["error"]["code"] == code


def test_unknown_sqlstate_does_not_expose_database_message() -> None:
    response = sqlstate_response(FakePostgresError("XX000"))
    assert response.status_code == 500
    assert b"private database detail" not in response.body


# ---------- Phase 5a: readable messages for our own rules under 23001 and 22023 ----------

def _rule_response(sqlstate: str, message: str, constraint: str | None):
    from types import SimpleNamespace

    import psycopg

    from app.core.errors import sqlstate_response

    class _E(psycopg.Error):
        @property
        def diag(self):  # type: ignore[override]
            return SimpleNamespace(sqlstate=sqlstate, message_primary=message, constraint_name=constraint)

    return sqlstate_response(_E("private detail"))


def test_trigger_messages_are_shown_for_23001_and_22023() -> None:
    for sqlstate in ("23001", "22023"):
        res = _rule_response(sqlstate, "Written for people.", None)
        assert b"Written for people." in res.body and b"private detail" not in res.body


def test_engine_constraint_failures_keep_the_generic_message() -> None:
    res = _rule_response("23001", "update or delete violates foreign key", "some_fkey")
    assert b"foreign key" not in res.body and b"blocked by a dependency" in res.body


def test_private_and_error_responses_are_never_cacheable() -> None:
    """MOCKED (no database): only checks the Cache-Control middleware on error responses."""
    from tests.support import FakeConn, Who, build_client

    for client in build_client(Who(None), FakeConn()):
        for path in ("/v1/auth/me", "/v1/admin/tutors", "/v1/me/students"):
            assert client.get(path).headers["cache-control"] == "no-store"  # 401 error responses
