"""Password hashing and the signed session cookie.

Sessions are stateless: the cookie holds the user id and a fingerprint of the user's current
password hash, signed with SESSION_SECRET. Every request re-loads the user from the database, so a
suspended account, a changed role or a changed password takes effect on the next request. Logout
deletes the cookie in the browser; a copied cookie stays valid until it expires (see README).
"""
import asyncio
import hashlib
import hmac
import re
import uuid
from typing import NamedTuple

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError
from itsdangerous import BadSignature, URLSafeTimedSerializer

PASSWORD_MIN_LENGTH = 8
PASSWORD_MAX_LENGTH = 128
PASSWORD_RULE_MESSAGE = "Use at least 8 characters with a letter and a digit."

_hasher = PasswordHasher()  # argon2id with the library's recommended parameters
# Verified against when the email is unknown, so "no such user" and "wrong password" take similar time.
_DUMMY_HASH = _hasher.hash("tutorlink-timing-equaliser")

_SESSION_SALT = "tutorlink.session.v1"


def password_problem(password: str) -> str | None:
    """Returns a user-readable reason when the password is not acceptable, otherwise None."""
    if (
        len(password) < PASSWORD_MIN_LENGTH
        or len(password) > PASSWORD_MAX_LENGTH
        or not re.search(r"[A-Za-z]", password)
        or not re.search(r"\d", password)
    ):
        return PASSWORD_RULE_MESSAGE
    return None


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(stored_hash: str | None, password: str) -> bool:
    """Constant-effort check. An unknown user (None) is verified against a dummy hash and always fails."""
    target = stored_hash or _DUMMY_HASH
    try:
        ok = _hasher.verify(target, password)
    except (VerifyMismatchError, InvalidHashError, VerificationError):
        return False
    return ok and stored_hash is not None


def password_needs_rehash(stored_hash: str) -> bool:
    try:
        return _hasher.check_needs_rehash(stored_hash)
    except InvalidHashError:
        return False


# Hashing is deliberately slow, so keep it off the event loop.
async def hash_password_async(password: str) -> str:
    return await asyncio.to_thread(hash_password, password)


async def verify_password_async(stored_hash: str | None, password: str) -> bool:
    return await asyncio.to_thread(verify_password, stored_hash, password)


def password_fingerprint(secret: str, password_hash: str) -> str:
    """A keyed digest of the password hash. It changes whenever the password changes, which ends old sessions."""
    return hmac.new(secret.encode(), password_hash.encode(), hashlib.sha256).hexdigest()[:24]


class SessionClaims(NamedTuple):
    user_id: int
    fingerprint: str
    session_id: str | None


def _serializer(secret: str) -> URLSafeTimedSerializer:
    return URLSafeTimedSerializer(secret, salt=_SESSION_SALT)


def create_session_token(secret: str, user_id: int, password_hash: str) -> str:
    return _serializer(secret).dumps({"uid": int(user_id), "pf": password_fingerprint(secret, password_hash), "sid": str(uuid.uuid4())})


def read_session_token(secret: str, token: str | None, max_age_seconds: int) -> SessionClaims | None:
    """Returns the claims for a genuine, unexpired token, otherwise None. Never raises on bad input."""
    if not token:
        return None
    try:
        data = _serializer(secret).loads(token, max_age=max_age_seconds)
    except BadSignature:  # includes SignatureExpired
        return None
    if not isinstance(data, dict):
        return None
    uid, fingerprint = data.get("uid"), data.get("pf")
    if not isinstance(uid, int) or isinstance(uid, bool) or not isinstance(fingerprint, str):
        return None
    sid = data.get("sid")
    if sid is not None and not isinstance(sid, str):
        return None
    return SessionClaims(user_id=uid, fingerprint=fingerprint, session_id=sid)


def fingerprint_matches(secret: str, password_hash: str, claimed: str) -> bool:
    return hmac.compare_digest(password_fingerprint(secret, password_hash), claimed)
