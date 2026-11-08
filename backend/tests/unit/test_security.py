import time

from app.core.ratelimit import FailureThrottle
from app.core.security import (
    create_session_token,
    fingerprint_matches,
    hash_password,
    password_fingerprint,
    password_needs_rehash,
    password_problem,
    read_session_token,
    verify_password,
)

SECRET = "x" * 40


def test_password_rules() -> None:
    assert password_problem("abc12345") is None
    assert password_problem("short1") is not None
    assert password_problem("allletters") is not None
    assert password_problem("12345678") is not None
    assert password_problem("a1" * 70) is not None  # over 128 characters


def test_hash_and_verify() -> None:
    stored = hash_password("correct horse 9")
    assert stored.startswith("$argon2id$")
    assert verify_password(stored, "correct horse 9")
    assert not verify_password(stored, "wrong horse 9")
    assert not verify_password(None, "anything1")  # unknown user always fails
    assert not verify_password("not-a-hash", "anything1")
    assert not password_needs_rehash(stored)


def test_session_token_round_trip_and_tamper() -> None:
    token = create_session_token(SECRET, 42, "hash-a")
    claims = read_session_token(SECRET, token, 3600)
    assert claims is not None and claims.user_id == 42
    assert fingerprint_matches(SECRET, "hash-a", claims.fingerprint)
    assert not fingerprint_matches(SECRET, "hash-b", claims.fingerprint)  # password changed
    assert read_session_token(SECRET, token + "x", 3600) is None
    assert read_session_token("y" * 40, token, 3600) is None  # signed with another secret
    assert read_session_token(SECRET, None, 3600) is None
    assert read_session_token(SECRET, "", 3600) is None
    assert read_session_token(SECRET, "garbage.token.value", 3600) is None


def test_session_token_expires(monkeypatch) -> None:
    token = create_session_token(SECRET, 7, "hash-a")
    real_time = time.time
    monkeypatch.setattr(time, "time", lambda: real_time() + 10_000)
    assert read_session_token(SECRET, token, 3600) is None
    assert read_session_token(SECRET, token, 20_000) is not None


def test_fingerprint_depends_on_secret_and_hash() -> None:
    assert password_fingerprint(SECRET, "h") != password_fingerprint("z" * 40, "h")
    assert password_fingerprint(SECRET, "h1") != password_fingerprint(SECRET, "h2")


def test_throttle_blocks_and_recovers() -> None:
    now = [1000.0]
    throttle = FailureThrottle(3, 60, clock=lambda: now[0])
    assert throttle.retry_after("a") is None
    for _ in range(3):
        throttle.record_failure("a")
    wait = throttle.retry_after("a")
    assert wait is not None and 1 <= wait <= 61
    assert throttle.retry_after("b") is None  # other keys unaffected
    now[0] += 61
    assert throttle.retry_after("a") is None  # window passed


def test_throttle_reset_and_capacity() -> None:
    throttle = FailureThrottle(2, 60)
    throttle.record_failure("a")
    throttle.record_failure("a")
    assert throttle.retry_after("a") is not None
    throttle.reset("a")
    assert throttle.retry_after("a") is None
