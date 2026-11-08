# TutorLink backend progress

## Status

Phase 0 contract audit complete. Phase 1 scaffold implemented. No backend directory or existing
backend implementation was found. No database or frontend files were changed. The authoritative
database reference is `db_descibe.txt`; no schema changes or migration execution are approved.

## Workspace and proposed location

The existing frontend root is `tutorlink/`. Create the backend incrementally at `tutorlink/backend/`.
No Git initialization or terminal commands were used.

## API-to-database map

- **Auth** (`/auth/*`): backend-only password verification/session handling. Register transaction:
  insert `users`, then the appropriate parent/tutor profile; public signup must not create admins.
- **Reference/discovery**: `get_reference_data()`, `list_subjects_for_level()`,
  `search_tutors()` with backend limit/offset, `get_public_tutor_profile()`.
- **Parent**: `list_parent_students()`; student and required-subject inserts/updates/deletes;
  update only the caller's `parent_profiles.preferred_contact_method`.
- **Enquiries/lessons/reviews**: `list_my_enquiries()`, `get_enquiry_thread()`, database-guarded
  DML for responses, status changes, cancellation requests, interactions and reviews. Enquiry and
  subject inserts must share a transaction; bind every party/profile ID to the server session.
- **Tutor**: `get_tutor_dashboard()`, `get_tutor_profile_for_edit()`,
  `get_tutor_offering_rows()`, `add_tutor_offerings()` / `remove_tutor_offerings()`, and guarded
  DML for profile, languages, areas, fees, availability and verification.
- **Admin**: `list_admin_tutor_queue()`, `list_admin_pending_verifications()`,
  `list_admin_reviews()` and guarded moderation DML. Never directly update review visibility.

Database signatures, output fields, SQLSTATE mapping and table grants are recorded in
`db_descibe.txt` §§2, 8–10 (notably lines 568–588 and 1971–2033).

## Gaps and security concerns

- `GET /me/reviews`: no documented function; a scoped query over existing review data may be
  possible, but must bind parent ownership and preserve hidden reviews only for their author.
- Inbox `needs_my_action`: not returned by `list_my_enquiries()`; lesson/review action derivation
  is unspecified. Do not fabricate it.
- Search summary fields (`offerings`, fees, service areas, days, verification): absent from
  `search_tutors()`; proposal only, not part of this implementation.
- Dispute raise/resolve authorization and workflow are not defined; do not implement until specified.
- Admin account management and enquiry listing are not documented; keep unsupported.
- Password reset, verification, notifications, file storage and payments are backend-only gaps.
- Session persistence/revocation is not provided by the database. Phase 1 must choose an approved
  session store; do not claim a signed cookie alone supports revocation.
- Use only `tutorlink_api`; derive identity and role server-side; parameterize SQL; keep password
  hashes/document references private; restrict CORS to configured origins; protect cookie-auth
  writes against CSRF; map database errors to the frontend's `{ "error": { "code", "message",
  "fields"? } }` envelope.
- Confirm function EXECUTE defaults and `PUBLIC` privileges against intended public access before
  deployment (§10 notes functions without explicit grants inherit PostgreSQL's PUBLIC default).

## Proposed architecture and phases

FastAPI routers + Pydantic request/response schemas; psycopg 3 async pool; small repository/service
modules issuing parameterized SQL and calling existing functions. Central config, session/security,
SQLSTATE-to-HTTP mapping, credentialed CORS and health check. No ORM and no duplicated business rules.

1. **Phase 1:** app/config, async pool, health check, CORS, error envelope and DB connectivity.
2. **Phase 2:** password hashing, registration/login/logout/me, sessions and role dependencies.
3. **Phase 3:** reference data and paginated public discovery.
4. **Phase 4:** parent, enquiries, lessons and reviews (defer disputes until contract is defined).
5. **Phase 5:** tutor workflows, preserving retryable multi-step signup.
6. **Phase 6:** supported admin moderation endpoints only.
7. **Phase 7:** isolated tests, privacy/authorization/concurrency hardening and integration docs.

## First files proposed for Phase 1

`backend/app/main.py`, `backend/app/core/config.py`, `backend/app/core/errors.py`,
`backend/app/db/connection.py`, `backend/app/api/router.py`, `backend/requirements.txt`,
`backend/.env.example`, and `backend/README.md`. Add tests as the foundation is shaped.

## Current phase / next step

Current: Phase 1 implemented, not yet locally validated. Next: user runs the Phase 1 checks below.
Resolve session-store selection before implementing Phase 2; no DB schema change is authorized.

## Phase 1 implementation

Created the FastAPI app, environment settings, async psycopg pool, CORS allowlist, `/health` database
check, SQLSTATE/HTTP/validation error envelope handlers, setup instructions, and focused SQLSTATE
tests. No authentication or business endpoints were added.

Validation could not be run in this environment. From `S:\\Projects\\TutorLink\\tutorlink\\backend`,
run `python -m pip install -r requirements.txt`, then `python -m pytest`. For the live health check,
copy `.env.example` to `.env`, configure a reachable `tutorlink_api` connection, run
`uvicorn app.main:app --reload`, and request `http://127.0.0.1:8000/health`.


## Taquee

# TutorLink backend progress

## Status

Phase 0 contract audit complete. Phase 1 scaffold implemented. No backend directory or existing
backend implementation was found. No database or frontend files were changed. The authoritative
database reference is `db_descibe.txt`; no schema changes or migration execution are approved.

## Workspace and proposed location

The existing frontend root is `tutorlink/`. Create the backend incrementally at `tutorlink/backend/`.
No Git initialization or terminal commands were used.

## API-to-database map

- **Auth** (`/auth/*`): backend-only password verification/session handling. Register transaction:
  insert `users`, then the appropriate parent/tutor profile; public signup must not create admins.
- **Reference/discovery**: `get_reference_data()`, `list_subjects_for_level()`,
  `search_tutors()` with backend limit/offset, `get_public_tutor_profile()`.
- **Parent**: `list_parent_students()`; student and required-subject inserts/updates/deletes;
  update only the caller's `parent_profiles.preferred_contact_method`.
- **Enquiries/lessons/reviews**: `list_my_enquiries()`, `get_enquiry_thread()`, database-guarded
  DML for responses, status changes, cancellation requests, interactions and reviews. Enquiry and
  subject inserts must share a transaction; bind every party/profile ID to the server session.
- **Tutor**: `get_tutor_dashboard()`, `get_tutor_profile_for_edit()`,
  `get_tutor_offering_rows()`, `add_tutor_offerings()` / `remove_tutor_offerings()`, and guarded
  DML for profile, languages, areas, fees, availability and verification.
- **Admin**: `list_admin_tutor_queue()`, `list_admin_pending_verifications()`,
  `list_admin_reviews()` and guarded moderation DML. Never directly update review visibility.

Database signatures, output fields, SQLSTATE mapping and table grants are recorded in
`db_descibe.txt` §§2, 8–10 (notably lines 568–588 and 1971–2033).

## Gaps and security concerns

- `GET /me/reviews`: no documented function; a scoped query over existing review data may be
  possible, but must bind parent ownership and preserve hidden reviews only for their author.
- Inbox `needs_my_action`: not returned by `list_my_enquiries()`; lesson/review action derivation
  is unspecified. Do not fabricate it.
- Search summary fields (`offerings`, fees, service areas, days, verification): absent from
  `search_tutors()`; proposal only, not part of this implementation.
- Dispute raise/resolve authorization and workflow are not defined; do not implement until specified.
- Admin account management and enquiry listing are not documented; keep unsupported.
- Password reset, verification, notifications, file storage and payments are backend-only gaps.
- Session persistence/revocation is not provided by the database. Phase 1 must choose an approved
  session store; do not claim a signed cookie alone supports revocation.
- Use only `tutorlink_api`; derive identity and role server-side; parameterize SQL; keep password
  hashes/document references private; restrict CORS to configured origins; protect cookie-auth
  writes against CSRF; map database errors to the frontend's `{ "error": { "code", "message",
  "fields"? } }` envelope.
- Confirm function EXECUTE defaults and `PUBLIC` privileges against intended public access before
  deployment (§10 notes functions without explicit grants inherit PostgreSQL's PUBLIC default).

## Proposed architecture and phases

FastAPI routers + Pydantic request/response schemas; psycopg 3 async pool; small repository/service
modules issuing parameterized SQL and calling existing functions. Central config, session/security,
SQLSTATE-to-HTTP mapping, credentialed CORS and health check. No ORM and no duplicated business rules.

1. **Phase 1:** app/config, async pool, health check, CORS, error envelope and DB connectivity.
2. **Phase 2:** password hashing, registration/login/logout/me, sessions and role dependencies.
3. **Phase 3:** reference data and paginated public discovery.
4. **Phase 4:** parent, enquiries, lessons and reviews (defer disputes until contract is defined).
5. **Phase 5:** tutor workflows, preserving retryable multi-step signup.
6. **Phase 6:** supported admin moderation endpoints only.
7. **Phase 7:** isolated tests, privacy/authorization/concurrency hardening and integration docs.

## First files proposed for Phase 1

`backend/app/main.py`, `backend/app/core/config.py`, `backend/app/core/errors.py`,
`backend/app/db/connection.py`, `backend/app/api/router.py`, `backend/requirements.txt`,
`backend/.env.example`, and `backend/README.md`. Add tests as the foundation is shaped.

## Current phase / next step

Current: Phase 2 (auth, sessions, guards) implemented; 25 unit/flow tests pass; the real SQL has
NOT been run against a database yet. Next: run the Phase 2 checks below against Neon, then Phase 3
(reference data and discovery). No DB schema change is authorized or needed.

## Decisions (2026-11-08)

- Hosting: frontend on Vercel, API on Render, database on Neon. No frontend source or database change.
- Sessions: signed stateless cookie + fingerprint of `users.password_hash`, user re-loaded from the
  database on every request (no Redis, no sessions table). Logout clears the cookie only; accepted.
- Cookie reaches the browser first-party through a one-line Vercel rewrite of `/v1/*` to Render
  (`vercel.json`); otherwise `COOKIE_SAMESITE=none`. Frontend variable: `VITE_API_BASE_URL=/v1`.
- Tutor `tutor_profiles` row is created on the first profile save (it needs qualifications,
  experience and a teaching mode that sign-up does not collect). Dashboard 404s until then.
- Suspended accounts: reads and logout allowed, writes refused (`require_role(..., write=True)`).
- Not built on purpose: disputes (403 until the rule is defined), admin accounts/enquiry lists,
  `needs_my_action`, `/me/reviews`, search summary fields.
- Naming follows the database: snake_case, repositories named after tables (`repositories/users.py`),
  request/response fields identical to column names, ids as strings.

## Phase 2 implementation

Added `core/security.py` (argon2id, signed session token, fingerprint), `core/ratelimit.py`
(in-memory login throttle), `core/serialization.py` (`Id`), `AppError` and 429 in `core/errors.py`,
`db/connection.get_conn`, `api/deps.py` (`optional_user`, `current_user`, `require_role`,
`verify_origin`), `repositories/users.py`, `services/auth_service.py`, `schemas/auth.py`,
`api/v1/auth.py` (register, login, logout, me), the `/v1` router, and `scripts/create_admin.py`.

Validated here: `python -m pytest` (25 passed) using a fake users repository. Not validated here:
the SQL in `repositories/users.py`, the pool, Neon, the Vercel rewrite, cookies in Safari.

Checks to run (from `backend/`, with `.env` set): `python -m pytest`; `uvicorn app.main:app --reload`;
`python -m scripts.create_admin --email ... --name ...`; then register, login, `GET /v1/auth/me` and
logout from the frontend in API mode.

## Phase 1 implementation

Created the FastAPI app, environment settings, async psycopg pool, CORS allowlist, `/health` database
check, SQLSTATE/HTTP/validation error envelope handlers, setup instructions, and focused SQLSTATE
tests. No authentication or business endpoints were added.

Validation could not be run in this environment. From `S:\\Projects\\TutorLink\\tutorlink\\backend`,
run `python -m pip install -r requirements.txt`, then `python -m pytest`. For the live health check,
copy `.env.example` to `.env`, configure a reachable `tutorlink_api` connection, run
`uvicorn app.main:app --reload`, and request `http://127.0.0.1:8000/health`.
