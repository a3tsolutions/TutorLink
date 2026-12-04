from functools import lru_cache
from ipaddress import ip_address, ip_network
from typing import Literal

from pydantic import Field, field_validator, model_validator
from psycopg.conninfo import conninfo_to_dict
from pydantic_settings import BaseSettings, SettingsConfigDict

MIN_SESSION_SECRET_LENGTH = 32

_LOCAL_DATABASE_HOSTS = frozenset({"", "localhost", "127.0.0.1", "::1"})
# Owner / administrative roles that exist on Neon and PostgreSQL; the API must use its own least-privilege role.
_UNSAFE_DATABASE_USERS = frozenset({"postgres", "neondb_owner", "neon_superuser", "cloud_admin"})
_PLAINTEXT_SSLMODES = frozenset({"disable", "allow", "prefer"})


def database_url_problems(url: str) -> list[str]:
    """Production-unsafe parts of a connection string. Messages never contain the string itself or any part of it."""
    if not url.strip():
        return ["DATABASE_URL is not set."]
    try:
        params = conninfo_to_dict(url)
    except Exception:  # noqa: BLE001 - libpq parse errors can quote the string; report only that it is invalid
        return ["DATABASE_URL is not a valid PostgreSQL connection string."]
    problems: list[str] = []
    host = params.get("host", "")
    if host in _LOCAL_DATABASE_HOSTS or host.startswith("/"):
        problems.append("DATABASE_URL must point at the production database host, not a local one.")
    if params.get("sslmode", "prefer") in _PLAINTEXT_SSLMODES:
        problems.append("DATABASE_URL must set sslmode=require (or verify-full).")
    if params.get("user", "") in _UNSAFE_DATABASE_USERS:
        problems.append("DATABASE_URL must use the least-privilege application role, not an owner or superuser role.")
    return problems


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    # development (default), test or production. Production refuses to start on unsafe settings (production_problems).
    app_env: Literal["development", "test", "production"] = "development"
    database_url: str = ""
    public_database_url: str = ""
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

    # Shared PostgreSQL authentication throttles.
    login_max_attempts_per_email: int = Field(default=5, ge=1, le=1000)
    login_max_attempts_per_ip: int = Field(default=20, ge=1, le=1000)
    login_window_seconds: int = Field(default=300, ge=1, le=86400)
    registration_max_attempts_per_ip: int = Field(default=10, ge=1, le=1000)
    registration_window_seconds: int = Field(default=300, ge=1, le=86400)
    password_reset_max_attempts_per_email: int = Field(default=5, ge=1, le=1000)
    password_reset_max_attempts_per_ip: int = Field(default=20, ge=1, le=1000)
    password_reset_window_seconds: int = Field(default=300, ge=1, le=86400)
    smtp_host: str = ""
    smtp_port: int = Field(default=587, ge=1, le=65535)
    smtp_username: str = ""
    smtp_password: str = ""
    smtp_from_email: str = ""
    smtp_starttls: bool = True
    app_base_url: str = "http://localhost:5173"
    trusted_proxy_ips: str = "127.0.0.1,::1"
    # Private file storage for verification documents (Supabase Storage). Leave both empty to run without uploads:
    # the upload and view routes then answer 503 and everything else works. The service key is a SERVER secret.
    supabase_url: str = ""
    supabase_service_key: str = ""
    supabase_storage_bucket: str = "verification_documents"
    supabase_profile_photo_bucket: str = "tutor-profile-photos"
    profile_photo_max_bytes: int = Field(default=2_000_000, ge=10_000, le=2_000_000)
    # Keep this at or below the bucket's own file size limit in the Supabase dashboard (a 3 MB bucket = 3_000_000 here).
    verification_max_bytes: int = Field(default=3_000_000, ge=10_000, le=10_000_000)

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

    @field_validator("trusted_proxy_ips")
    @classmethod
    def validate_trusted_proxy_ips(cls, value: str) -> str:
        try:
            [ip_network(item.strip(), strict=False) for item in value.split(",") if item.strip()]
        except ValueError as exc:
            raise ValueError("TRUSTED_PROXY_IPS must contain explicit IP addresses or CIDR networks; wildcard is not allowed.") from exc
        return value

    @property
    def allowed_origins(self) -> list[str]:
        return self.cors_origins.split(",")

    @property
    def trusted_proxy_networks(self):
        try:
            return [ip_network(item.strip(), strict=False) for item in self.trusted_proxy_ips.split(",") if item.strip()]
        except ValueError as exc:
            raise ValueError("TRUSTED_PROXY_IPS must contain explicit IP addresses or CIDR networks; wildcard is not allowed.") from exc

    def is_trusted_proxy(self, address: str | None) -> bool:
        if not address:
            return False
        try:
            peer = ip_address(address)
            return any(peer in network for network in self.trusted_proxy_networks)
        except ValueError:
            return False

    @property
    def session_max_age_seconds(self) -> int:
        return self.session_max_age_days * 24 * 60 * 60

    @property
    def session_cookie_name(self) -> str:
        # The __Host- prefix makes browsers insist on Secure, Path=/ and no Domain.
        return "__Host-tl_session" if self.cookie_secure else "tl_session"

    @property
    def storage_configured(self) -> bool:
        return bool(self.supabase_url.strip() and self.supabase_service_key.strip())

    @property
    def email_configured(self) -> bool:
        return bool(self.smtp_host.strip() and self.smtp_from_email.strip())

    def storage_problem(self) -> str | None:
        """A half-set or malformed storage configuration is a startup error; an empty one just disables uploads."""
        url, key = self.supabase_url.strip(), self.supabase_service_key.strip()
        if bool(url) != bool(key):
            return "SUPABASE_URL and SUPABASE_SERVICE_KEY must be set together (or both left empty)."
        if url and not url.startswith(("https://", "http://localhost", "http://127.0.0.1")):
            return "SUPABASE_URL must be the project address, starting with https://."
        if not self.supabase_storage_bucket.strip():
            return "SUPABASE_STORAGE_BUCKET must not be empty."
        if not self.supabase_profile_photo_bucket.strip():
            return "SUPABASE_PROFILE_PHOTO_BUCKET must not be empty."
        return None

    def session_secret_problem(self) -> str | None:
        if len(self.session_secret) < MIN_SESSION_SECRET_LENGTH:
            return f"SESSION_SECRET must be set to at least {MIN_SESSION_SECRET_LENGTH} characters."
        return None

    def production_problems(self) -> list[str]:
        """Settings that must never reach production. Empty unless APP_ENV=production; contains no secret values."""
        if self.app_env != "production":
            return []
        problems: list[str] = []
        if not self.cookie_secure:
            problems.append("COOKIE_SECURE must be true.")
        if any(not origin.startswith("https://") for origin in self.allowed_origins):
            problems.append("CORS_ORIGINS must contain only https:// origins.")
        problems.extend(database_url_problems(self.database_url))
        if not self.public_database_url.strip():
            problems.append("PUBLIC_DATABASE_URL must use the dedicated public-reader login role.")
        else:
            problems.extend(database_url_problems(self.public_database_url))
        if not (self.smtp_host.strip() and self.smtp_from_email.strip()):
            problems.append("SMTP_HOST and SMTP_FROM_EMAIL must be configured for verification and reset email.")
        if not self.smtp_starttls:
            problems.append("SMTP_STARTTLS must be true in production.")
        if not self.app_base_url.startswith("https://"):
            problems.append("APP_BASE_URL must use https:// in production.")
        return problems


@lru_cache
def get_settings() -> Settings:
    return Settings()
