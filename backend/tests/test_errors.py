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
