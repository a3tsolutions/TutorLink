# TutorLink Backend Development Report

**Reviewed:** 2026-11-08
**Scope:** `backend/` implementation, its tests and documentation, plus the API/database contract documents.

## Executive summary

TutorLink has a working FastAPI foundation and a first, limited authentication slice. The application currently exposes five routes: a database health check and four authentication operations (register, login, logout, and current user). It has PostgreSQL connection pooling, request validation, cookie/session handling, login throttling, role/suspension guard helpers, CORS/origin checks, and a shared JSON error envelope.

The backend is **not yet the marketplace API**. Reference data, tutor search and profiles, parent/student management, enquiries, lessons, reviews, tutor workflows, and admin moderation are not implemented as routes or services. The SQL repository currently covers user/account and profile lookups needed by authentication only. The contract matrix mostly describes proposed future endpoints, not functioning backend capabilities.

## What is implemented

### Application and database foundation

- `app.main:create_app` builds the FastAPI application and supports dependency-overridden tests without opening a database pool.
- In normal operation, startup requires a configured database URL and a valid session secret, opens an asynchronous psycopg connection pool, waits for connectivity, and closes the pool on shutdown.
- The database connection is expected to use the restricted `tutorlink_api` role, not `postgres`; this is documented in [backend/README.md](./README.md) and [database/db_descibe.txt](../database/db_descibe.txt).
- The `/health` endpoint runs `SELECT 1`; database or pool failures produce a 503 error envelope.
- Configuration covers pool sizes and timeouts, explicit CORS origins, cookie policy, session lifetime, and login-throttle limits. Wildcard CORS origins are rejected, and `SameSite=None` requires secure cookies.

### Implemented routes

| Method | Route | Behavior |
|---|---|---|
| `GET` | `/health` | Checks database connectivity; returns `{"status":"ok"}` when available. |
| `POST` | `/v1/auth/register` | Creates a parent or tutor account and sets a session cookie. Public signup cannot create admins. |
| `POST` | `/v1/auth/login` | Checks credentials, applies login throttles, and sets a session cookie. |
| `POST` | `/v1/auth/logout` | Clears the caller's session cookie; returns 204. |
| `GET` | `/v1/auth/me` | Returns the current session user's safe profile fields; requires a valid session. |

`/health` is outside the `/v1` prefix. The `/v1` router applies the origin guard to writes.

### Authentication and account behavior

- Passwords are checked against an 8–128 character policy requiring at least one letter and digit, and are hashed with Argon2id. Hash/verification work is moved off the async event loop.
- Login uses a dummy hash for unknown accounts and returns the same credential error for an unknown email and a wrong password. Successful login can rehash a password when Argon2 parameters need updating.
- Registration normalizes email addresses, validates names and optional phone numbers, rejects unexpected fields, and commits user plus parent-profile creation in one transaction. Tutor registration currently creates the user but defers creation of the tutor profile until a future profile-save workflow.
- The standalone `scripts/create_admin.py` utility can create an admin; public registration cannot.
- Session cookies contain signed, time-limited claims for the user ID and a keyed fingerprint of the current password hash. Each authenticated request reloads the account and profile IDs from PostgreSQL. Password changes invalidate existing cookies; current account role and status are not trusted from cookie claims.
- Session IDs and profile IDs in the auth response are serialized as strings to preserve PostgreSQL `bigint` values in JavaScript.
- The response model excludes email, phone, and password data. It includes user ID, name, role, account status, profile IDs, and preferred contact method.
- `require_role` provides role checks and an optional write guard that refuses writes from suspended accounts. It is implemented as a reusable dependency; there are no business routes using it yet.

### Request, error, and database conventions

- Pydantic request schemas validate and normalize inputs. Extra signup/login properties are rejected.
- Database statements in the user repository are parameterized. Account and parent-profile creation is transactional.
- Errors use `{"error":{"code":"...","message":"..."}}`, optionally with field-level `fields`. Validation, application, HTTP, PostgreSQL, database-unavailable, and unexpected errors are handled centrally.
- Known SQLSTATEs map to HTTP status/code pairs. SQL details and stack traces are not sent in response bodies; unexpected database/application failures are logged.
- The current SQLSTATE map returns generic safe messages for business-rule and reference errors rather than database-provided text.

### Browser protections and throttling

- Credentialed CORS accepts only configured explicit origins.
- For `/v1` write requests, an `Origin` header must match the allowlist. Requests without an `Origin` are permitted (for non-browser clients); therefore this is an origin-based browser CSRF defense, not a requirement for a CSRF token on every write.
- Login failures are counted in process memory per normalized email and client IP, with a configurable rolling window, 429 response, and `Retry-After` header. The counters reset on restart and are not shared across instances.
- Secure deployments can use a `__Host-` cookie; local HTTP uses a non-prefixed cookie. The configured proxy-header behavior matters when deriving client IP behind a hosting proxy.

## Test and validation status

The backend contains **25 tests** across authentication flow, error mapping, and security/throttle behavior. Auth-flow tests use a fake repository and connection; they exercise the FastAPI layer but do **not** execute the repository SQL against PostgreSQL.

Validation in this review:

- The first run with the machine's default Python environment failed during collection because required packages were missing/incompatible there.
- Installed the declared dependencies into the ignored `backend/.venv` and ran `python -m pytest -q`: **25 passed**.
- The successful run emitted a deprecation warning from the installed Starlette test client recommending `httpx2`; it did not fail the suite.
- No live PostgreSQL/Neon integration, deployment, proxy/rewrite, or browser-cookie test was run.

## Not implemented yet

There are no API routes/services for:

- Reference data, subject lookup, tutor search, or public tutor profiles.
- Parent student CRUD or parent contact-preference updates.
- Enquiries, responses, inbox/thread views, cancellations, interactions, or reviews.
- Tutor dashboard/profile editing, offerings, teaching languages, service areas, fee options, availability, or verification.
- Admin review queues, tutor moderation, verification decisions, or review moderation.
- Password reset, email/phone verification, notifications, document/file storage, or payments.

The database documentation describes many of these capabilities and rules, but database functions/schema are not API implementations. The detailed frontend contract remains largely proposed in [API_CONTRACT_MATRIX.md](../API_CONTRACT_MATRIX.md).

## Important implementation limits and follow-up

1. **Session revocation:** sessions are stateless. Logout deletes the cookie in the current browser but cannot revoke a copied token; it remains usable until expiry unless the password changes or the signing secret rotates. This is an explicit design decision in [backend/BACKEND_PROGRESS.md](./BACKEND_PROGRESS.md), not server-side per-session revocation.
2. **Tutor account lifecycle:** a newly registered tutor has no tutor profile ID yet; profile/dashboard functionality must account for that deferred profile creation.
3. **Database integration is unverified:** live SQL, grants, pool operation, and role permissions still need to be exercised against a non-production PostgreSQL/Neon database using `tutorlink_api`.
4. **Contract/document drift:** the README previously described only `/health` and said auth was future work, while the implementation includes Phase 2 authentication. The API contract matrix header likewise still says backend status is Phase 1 and marks auth transport/contracts unresolved; these statements should be reconciled as APIs are agreed.
5. **Origin checks:** requests with no `Origin` are intentionally allowed. Confirm this matches deployment/client expectations; do not treat it as protection against non-browser clients.
6. **Throttle deployment model:** the in-memory limiter is suitable only for the documented single-instance assumption. A multi-instance deployment needs shared throttling state.
7. **Business-rule messaging:** the database contract marks some constraint messages as user-readable, but the current error handler hides them behind generic responses. Define a safe SQLSTATE/message allowlist before exposing any database messages.
8. **Next implementation slice:** reconcile and approve the proposed endpoint contracts, then add public reference/discovery endpoints before protected marketplace workflows. Add integration tests for SQL, grants, ownership/role enforcement, and actual cookie/CORS deployment behavior as those routes are built.

## Source map

- App, middleware, startup: [backend/app/main.py](./app/main.py), [backend/app/api/router.py](./app/api/router.py)
- Auth routes and request guards: [backend/app/api/v1/auth.py](./app/api/v1/auth.py), [backend/app/api/deps.py](./app/api/deps.py)
- Auth services, schemas, repository: [backend/app/services/auth_service.py](./app/services/auth_service.py), [backend/app/schemas/auth.py](./app/schemas/auth.py), [backend/app/repositories/users.py](./app/repositories/users.py)
- Security, settings, errors, database pool: [backend/app/core/security.py](./app/core/security.py), [backend/app/core/config.py](./app/core/config.py), [backend/app/core/errors.py](./app/core/errors.py), [backend/app/db/connection.py](./app/db/connection.py)
- Tests and implementation status: [backend/tests/](./tests/), [backend/BACKEND_PROGRESS.md](./BACKEND_PROGRESS.md)
