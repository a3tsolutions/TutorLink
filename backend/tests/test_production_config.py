"""APP_ENV=production refuses unsafe settings at startup. No database is contacted."""
import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings, database_url_problems
from app.main import create_app

GOOD_URL = (
    "postgresql://tutorlink_api:not-a-real-password@ep-example-pooler.us-east-2.aws.neon.tech/neondb"
    "?sslmode=require&channel_binding=require"
)


def make_settings(**overrides) -> Settings:
    values = dict(
        app_env="production",
        session_secret="s" * 40,
        cookie_secure=True,
        cors_origins="https://tutorlink.example",
        database_url=GOOD_URL,
        public_database_url=GOOD_URL.replace("tutorlink_api", "tutorlink_public_reader"),
        smtp_host="smtp.example.test",
        smtp_from_email="no-reply@example.test",
        app_base_url="https://tutorlink.example",
    )
    values.update(overrides)
    return Settings(_env_file=None, **values)


def test_a_safe_production_configuration_has_no_problems() -> None:
    assert make_settings().production_problems() == []


@pytest.mark.parametrize("env", ["development", "test"])
def test_nothing_is_enforced_outside_production(env) -> None:
    unsafe = make_settings(
        app_env=env,
        cookie_secure=False,
        cors_origins="http://localhost:5173",
        database_url="postgresql://postgres@localhost:5432/tutorlink_db",
    )
    assert unsafe.production_problems() == []


@pytest.mark.parametrize(
    ("override", "fragment"),
    [
        ({"cookie_secure": False}, "COOKIE_SECURE"),
        ({"cors_origins": "http://localhost:5173"}, "https://"),
        ({"cors_origins": "https://ok.example,http://other.example"}, "https://"),
        ({"database_url": ""}, "not set"),
        ({"database_url": "postgresql://tutorlink_api:pw@localhost:5432/db?sslmode=require"}, "not a local one"),
        ({"database_url": "postgresql://tutorlink_api:pw@127.0.0.1/db?sslmode=require"}, "not a local one"),
        ({"database_url": GOOD_URL.replace("sslmode=require&channel_binding=require", "sslmode=disable")}, "sslmode"),
        ({"database_url": GOOD_URL.split("?")[0]}, "sslmode"),  # libpq's default is "prefer", which may send plaintext
        ({"database_url": GOOD_URL.replace("tutorlink_api", "postgres")}, "least-privilege"),
        ({"database_url": GOOD_URL.replace("tutorlink_api", "neondb_owner")}, "least-privilege"),
    ],
)
def test_unsafe_production_settings_are_reported(override, fragment) -> None:
    problems = make_settings(**override).production_problems()
    assert any(fragment in problem for problem in problems), problems


def test_an_unparseable_url_is_reported_without_echoing_it() -> None:
    problems = database_url_problems("not a url password=hunter2")
    assert problems == ["DATABASE_URL is not a valid PostgreSQL connection string."]


def test_problem_messages_never_contain_the_password() -> None:
    text = " ".join(database_url_problems(GOOD_URL.replace("tutorlink_api", "postgres")))
    assert "not-a-real-password" not in text


def test_the_app_refuses_to_start_on_unsafe_production_settings() -> None:
    app = create_app(make_settings(cookie_secure=False), connect_database=False)
    with pytest.raises(RuntimeError, match="COOKIE_SECURE"):
        with TestClient(app):
            pass


def test_the_app_starts_on_a_safe_production_configuration() -> None:
    with TestClient(create_app(make_settings(), connect_database=False)) as client:
        assert client.get("/openapi.json").status_code == 200  # started; no route here touches the database
