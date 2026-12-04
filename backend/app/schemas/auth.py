"""Request and response shapes for /v1/auth. Field names are the database column names, as the frontend expects."""
import re
from typing import Literal

from pydantic import BaseModel, ConfigDict, field_validator

from app.core.security import PASSWORD_MAX_LENGTH, password_problem
from app.core.serialization import Id

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_PHONE_RE = re.compile(r"^\+?[0-9 ()\-]{7,20}$")

Role = Literal["parent", "tutor", "admin"]
AccountStatus = Literal["active", "suspended"]
ContactMethod = Literal["email", "phone"]


def _clean_email(value: str) -> str:
    email = value.strip().lower()
    if len(email) > 255 or not _EMAIL_RE.match(email):
        raise ValueError("Enter a valid email address.")
    return email


class SignUpInput(BaseModel):
    """`role` can only be parent or tutor: an admin can never be created through public sign-up."""

    model_config = ConfigDict(extra="forbid")

    full_name: str
    email: str
    phone: str | None = None
    password: str
    role: Literal["parent", "tutor"]

    @field_validator("full_name")
    @classmethod
    def _full_name(cls, value: str) -> str:
        name = " ".join(value.split())
        if not name:
            raise ValueError("Enter your full name.")
        if len(name) > 150:
            raise ValueError("Use at most 150 characters.")
        return name

    @field_validator("email")
    @classmethod
    def _email(cls, value: str) -> str:
        return _clean_email(value)

    @field_validator("phone")
    @classmethod
    def _phone(cls, value: str | None) -> str | None:
        if value is None or not value.strip():
            return None
        phone = value.strip()
        if not _PHONE_RE.match(phone):
            raise ValueError("Enter a valid phone number.")
        return phone

    @field_validator("password")
    @classmethod
    def _password(cls, value: str) -> str:
        problem = password_problem(value)
        if problem:
            raise ValueError(problem)
        return value


class LoginInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    email: str
    password: str

    @field_validator("email")
    @classmethod
    def _email(cls, value: str) -> str:
        # A malformed address can never match an account; treat it like any wrong login.
        return value.strip().lower()

    @field_validator("password")
    @classmethod
    def _password(cls, value: str) -> str:
        if not value or len(value) > PASSWORD_MAX_LENGTH:
            raise ValueError("Enter your password.")
        return value


class SessionUser(BaseModel):
    """What the frontend learns about the signed-in person. Never contains email, phone or password data."""

    user_id: Id
    full_name: str
    role: Role
    account_status: AccountStatus
    parent_profile_id: Id | None = None
    tutor_id: Id | None = None
    preferred_contact_method: ContactMethod | None = None


class MessageResponse(BaseModel):
    message: str


class EmailInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: str

    @field_validator("email")
    @classmethod
    def _email(cls, value: str) -> str:
        return _clean_email(value)


class TokenInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    token: str


class PasswordResetInput(TokenInput):
    password: str

    @field_validator("password")
    @classmethod
    def _password(cls, value: str) -> str:
        problem = password_problem(value)
        if problem:
            raise ValueError(problem)
        return value
