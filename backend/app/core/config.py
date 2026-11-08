from functools import lru_cache
from typing import Literal

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

MIN_SESSION_SECRET_LENGTH = 32


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    database_url: str = ""
    cors_origins: str = "http://localhost:5173"
    database_pool_min_size: int = Field(default=1, ge=1)
    database_pool_max_size: int = Field(default=10, ge=1)
    database_connect_timeout_seconds: int = Field(default=5, ge=1, le=60)
    database_pool_timeout_seconds: int = Field(default=10, ge=1, le=120)

    # Sessions: a signed cookie, checked against the users table on every request.
    session_secret: str = ""
    session_max_age_days: int = Field(default=7, ge=1, le=90)
    # Local http development: false / lax. Deployed behind https: true. Use "none" only when the
    # frontend and API are on different sites and no Vercel rewrite is used (requires secure).
    cookie_secure: bool = False
    cookie_samesite: Literal["lax", "strict", "none"] = "lax"

    # Login throttle (in memory; resets when the process restarts).
    login_max_attempts_per_email: int = Field(default=5, ge=1)
    login_max_attempts_per_ip: int = Field(default=20, ge=1)
    login_window_seconds: int = Field(default=300, ge=1)

    @model_validator(mode="after")
    def validate_pool_sizes(self) -> "Settings":
        if self.database_pool_max_size < self.database_pool_min_size:
            raise ValueError("DATABASE_POOL_MAX_SIZE must be at least DATABASE_POOL_MIN_SIZE.")
        return self

    @model_validator(mode="after")
    def validate_cookie_flags(self) -> "Settings":
        if self.cookie_samesite == "none" and not self.cookie_secure:
            raise ValueError("COOKIE_SAMESITE=none requires COOKIE_SECURE=true.")
        return self

    @field_validator("cors_origins")
    @classmethod
    def validate_cors_origins(cls, value: str) -> str:
        origins = [origin.strip() for origin in value.split(",") if origin.strip()]
        if not origins or "*" in origins:
            raise ValueError("CORS origins must be explicit origins; wildcard origins are not allowed.")
        return ",".join(origins)

    @property
    def allowed_origins(self) -> list[str]:
        return self.cors_origins.split(",")

    @property
    def session_max_age_seconds(self) -> int:
        return self.session_max_age_days * 24 * 60 * 60

    @property
    def session_cookie_name(self) -> str:
        # The __Host- prefix makes browsers insist on Secure, Path=/ and no Domain.
        return "__Host-tl_session" if self.cookie_secure else "tl_session"

    def session_secret_problem(self) -> str | None:
        if len(self.session_secret) < MIN_SESSION_SECRET_LENGTH:
            return f"SESSION_SECRET must be set to at least {MIN_SESSION_SECRET_LENGTH} characters."
        return None


@lru_cache
def get_settings() -> Settings:
    return Settings()
