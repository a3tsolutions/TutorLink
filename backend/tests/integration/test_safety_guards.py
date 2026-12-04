from tests.integration.conftest import _connection_target_error


def test_fixture_accepts_only_the_named_scratch_endpoint() -> None:
    assert _connection_target_error({
        "host": "127.0.0.1", "port": "55432", "dbname": "postgres",
    }) is None


def test_fixture_rejects_main_postgres_port() -> None:
    assert "port" in _connection_target_error({
        "host": "127.0.0.1", "port": "5432", "dbname": "postgres",
    })


def test_fixture_rejects_every_protected_database() -> None:
    for database in ("tutorlink_db", "tutorlink_restore_test_20261127", "tutorlink_scratch_20261128a"):
        assert "database" in _connection_target_error({
            "host": "127.0.0.1", "port": "55432", "dbname": database,
        })


def test_fixture_rejects_host_lists_and_overrides() -> None:
    assert "host" in _connection_target_error({"host": "127.0.0.1,example.com", "port": "55432", "dbname": "postgres"})
    assert "hostaddr" in _connection_target_error({
        "host": "127.0.0.1", "hostaddr": "192.0.2.1", "port": "55432", "dbname": "postgres",
    })
    assert "overrides" in _connection_target_error({
        "host": "127.0.0.1", "port": "55432", "dbname": "postgres", "options": "-c search_path=public",
    })
