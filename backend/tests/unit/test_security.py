import time

from app.core.ratelimit import key_hash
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


def test_rate_limit_key_hash_is_keyed_and_scope_separated() -> None:
    email_hash = key_hash(SECRET, "login_email", "person@example.test")
    assert len(email_hash) == 32
    assert email_hash == key_hash(SECRET, "login_email", "person@example.test")
    assert email_hash != key_hash(SECRET, "login_email", "other@example.test")
    assert email_hash != key_hash(SECRET, "login_ip", "person@example.test")
    assert email_hash != key_hash("z" * 40, "login_email", "person@example.test")
    assert b"person@example.test" not in email_hash
