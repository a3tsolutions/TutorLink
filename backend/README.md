# TutorLink API

FastAPI backend for the existing TutorLink frontend and PostgreSQL v4 database. The application
must connect as `tutorlink_api`; never use `postgres`. Database credentials belong only in this
backend's environment, never in `VITE_` variables.

## Local setup

1. Use Python 3.11 or newer.
2. Create and activate a virtual environment in `backend/`.
3. Install dependencies with `pip install -r requirements.txt`.
4. Copy `.env.example` to `.env`, then set the `tutorlink_api` connection string and a random
   `SESSION_SECRET` of at least 32 characters.
5. Start with `uvicorn app.main:app --reload`.
6. Request `GET /health`; it returns `{"status":"ok"}` when the database is reachable, otherwise
   a `503` error envelope. The API fails startup if `DATABASE_URL` or a valid `SESSION_SECRET` is
   missing, or if the database cannot be reached.

Set `CORS_ORIGINS` to the exact frontend origin(s), comma-separated. Credentialed CORS must not
use a wildcard. Current routes are `/health` and `/v1/auth/register`, `/v1/auth/login`,
`/v1/auth/logout`, and `/v1/auth/me`. Writes under `/v1` reject a supplied `Origin` that is not
configured. Requests with no `Origin` are permitted.

Authentication uses Argon2id password hashes and a signed, stateless session cookie. Authenticated
requests reload the user from the database; changing the password invalidates existing cookies.
Logout clears the current browser's cookie but does not revoke a copied cookie before it expires.
Public signup supports parents and tutors only. A parent profile is created at signup; tutor-profile
creation is deferred until a profile-save workflow is implemented.

Reference/discovery, parent, enquiry, lesson/review, tutor-management, and admin business endpoints
are not implemented yet. See [BACKEND_DEVELOPMENT_REPORT.md](./BACKEND_DEVELOPMENT_REPORT.md) for
the current implementation inventory and gaps.

## Error contract

Errors use `{"error":{"code":"...","message":"..."}}`, optionally with field-level `fields`.
PostgreSQL errors are mapped by SQLSTATE without returning SQL, stack traces, or connection
details. Currently, database business-rule messages are returned as generic safe messages.

## Tests

Run `python -m pytest` from `backend/`. Authentication flow tests use a fake repository and do not
replace integration tests against PostgreSQL.

## Database contract

See `../db_descibe.txt` and `../BACKEND_PROGRESS.md`. Do not run frontend migration scripts or
modify the database schema/privileges without explicit approval.
