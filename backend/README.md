# TutorLink API

FastAPI backend for the existing TutorLink frontend and the PostgreSQL v4 database. The application
must connect as `tutorlink_api`; never use `postgres`. Database credentials belong only in this
backend's environment, never in `VITE_` variables. **The frontend source and the database are not
changed by this project.** The only frontend-side change is deployment configuration: one rewrite
line in `vercel.json` and the environment variable `VITE_API_BASE_URL`.

## Current progress

| Phase | Scope | Status |
|---|---|---|
| 1 | App scaffold, settings, async DB pool, `/health`, CORS allowlist, error envelope, SQLSTATE mapping | Done |
| 2 | Passwords, register / login / logout / me, signed-cookie sessions, role and suspended-account guards, CSRF origin check, login throttle, first-admin script | Done |
| 3 | Reference data, paginated public search, public tutor profile | Done |
| 4a | Parent students, contact preference, enquiries (inbox, thread, create, respond, withdraw, close) | Done |
| 4b | Cancellation requests and decisions, lessons (interactions), reviews, dispute stub (403) | Next |
| 5 | Tutor workflows | Pending |
| 6 | Admin moderation | Pending |
| 7 | Integration tests on a Neon branch, Neon tuning, `render.yaml` | Pending |

**Verified:** `python -m pytest` passes with 140 tests (in the build sandbox). Tests use in-memory fake
repositories. Phase 4a was also checked by deliberately breaking rules (stranger check, accept/decline
rule, close-only-when-Accepted, parent id from the session) and confirming tests fail.
**Not verified:** the real SQL, the database functions, the connection pool, Neon, the Vercel
rewrite, cookies in Safari. Neon is not set up yet.

## Local setup

1. Use Python 3.11 or newer.
2. Create and activate a virtual environment in `backend/`.
3. `pip install -r requirements.txt`
4. Copy `.env.example` to `.env`. Set `DATABASE_URL` (as `tutorlink_api`) and a random
   `SESSION_SECRET` (the file shows how to generate one).
5. `uvicorn app.main:app --reload`
6. `GET /health` returns `{"status":"ok"}` when the database is reachable, otherwise a `503`
   error envelope. The API refuses to start if `DATABASE_URL` is missing, the database cannot be
   reached, or `SESSION_SECRET` is shorter than 32 characters.
7. Tests (no database needed): `python -m pytest`, run from `backend/`.

Frontend in development: set `VITE_DATA_MODE=api` and `VITE_API_BASE_URL=http://localhost:8000/v1`
in the frontend's `.env.local`, and keep `CORS_ORIGINS=http://localhost:5173`.

## What exists

| Route | Access | Notes |
|---|---|---|
| `GET /health` | Public | Root, no prefix. Checks the database. |
| `POST /v1/auth/register` | Public | Parent: user + parent profile in one transaction. Tutor: user only. Logs the person in. Can never create an admin. |
| `POST /v1/auth/login` | Public | Wrong email or password: 401 "Incorrect email or password." Repeated failures: 429 with `Retry-After`. |
| `POST /v1/auth/logout` | Anyone | 204. Clears the cookie in this browser. |
| `GET /v1/auth/me` | Signed in | The signed-in person, or 401. |
| `GET /v1/reference-data` | Public | Boards, grades, subjects, languages, localities (`get_reference_data()`). `Cache-Control: public, max-age=300`. |
| `GET /v1/reference-data/subjects?education_level=` | Public | Subjects for one level (`list_subjects_for_level`). `education_level` must be exactly `Schooling` or `Junior College` (the values the database allows); anything else is a 422 naming the field. |
| `GET /v1/tutors/search` | Public | `mode` required (`home`, `online`, `tutor_home`). `locality_id` required for `home` and `tutor_home`. Optional `subject_id`, `board_id`, `grade_id`, `language_id`, `max_distance_km` (0 to 10, checked only for `tutor_home`, default 3), `limit` (1 to 100, default 20), `offset` (0 to 100000). Stable order. |
| `GET /v1/tutors/{id}` | Public | Full public profile. 404 for a tutor who is unpublished, suspended, missing, or whose id cannot exist. |
| `GET /v1/me/students` | Parent | The parent's students with board, class, level and required subjects (`list_parent_students`). |
| `POST /v1/me/students` | Parent, active | Body `{student_name?, board_id, grade_id, required_subject_ids[]}`. Student and subjects in one transaction. 201 `{student_id}`. |
| `PUT /v1/me/students/{id}` | Parent, active | Same body. Replaces the required subjects. 204. Another parent's student is 404. |
| `DELETE /v1/me/students/{id}` | Parent, active | 204. A student that has enquiries gives a readable 409. |
| `PATCH /v1/me/parent-profile` | Parent, active | Body `{preferred_contact_method: "email" \| "phone" \| null}`. The only parent field a parent may change. 204. |
| `GET /v1/me/enquiries` | Parent or tutor | Inbox (`list_my_enquiries`). Optional `status`, `limit` (1 to 100, default 20), `offset`. `my_role` says which side the caller is. |
| `GET /v1/me/enquiries/{id}` | Parent or tutor | The whole conversation (`get_enquiry_thread`): enquiry, subjects, responses, cancellation requests, interactions, reviews. 404 unless the caller is the enquiry's parent or tutor. |
| `POST /v1/enquiries` | Parent, active | Body `{tutor_id, student_id, subject_ids[], message}`. Enquiry and subjects in one transaction. 201 `{enquiry_id}`. A second active enquiry with the same tutor is 409. |
| `POST /v1/enquiries/{id}/responses` | Parent or tutor, active | Body `{response_type: "Message" \| "Accepted" \| "Declined", response_text?}`. Accepted and Declined: tutor only. A message needs text. 204. |
| `POST /v1/enquiries/{id}/withdraw` | Parent, active | Parent withdraws a Pending enquiry (status becomes Cancelled). 204. |
| `POST /v1/enquiries/{id}/close` | Parent or tutor, active | Either party closes an Accepted enquiry. 204. |

Public endpoints never return 401 and never need a session. `/tutors/search` is declared before
`/tutors/{id}` so it is not swallowed by the profile route. "Active" means the account is not suspended.

## Sessions

The session is a signed cookie holding the user id and a fingerprint of the user's password hash
(`itsdangerous`, salt `tutorlink.session.v1`, signed with `SESSION_SECRET`). Nothing is stored on
the server and the database is not changed. On **every** request the user is re-loaded from `users`, so:

- a suspended account, a changed role or a deleted user takes effect on the next request;
- changing a password ends all of that user's sessions;
- a Render restart or spin-down does not log anyone out.

Trade-off: logout only deletes the cookie in that browser. A copied cookie stays valid until it
expires (`SESSION_MAX_AGE_DAYS`, default 7). That is accepted for this project; a server-side store
(for example Redis) would be needed for true revocation. Changing `SESSION_SECRET` logs everybody out.

Cookie: `HttpOnly`, `Path=/`, `SameSite=Lax` by default, and `Secure` with the name
`__Host-tl_session` when `COOKIE_SECURE=true` (otherwise `tl_session`). `COOKIE_SAMESITE=none`
requires `COOKIE_SECURE=true`. Write requests carrying an `Origin` header outside `CORS_ORIGINS` are
refused (CSRF defence); requests with no `Origin` are allowed. A suspended account can read and log
out but every write is refused (`require_role(..., write=True)`).

## Request flow

1. `verify_origin` refuses writes from origins outside `CORS_ORIGINS`.
2. `optional_user` reads the cookie, checks signature and age, loads the user, compares the
   fingerprint. Any failure means "not signed in".
3. `current_user` turns that into a 401. `require_role(...)` adds the role check (403) and, for
   writes, the suspended check (403).
4. Routes receive an `AuthenticatedUser` built from the database. Ids sent by the browser are never
   proof of identity: the parent profile id and the user id always come from the session.
5. Writes wrap themselves in `async with conn.transaction()`. Reads run in autocommit through the
   `get_conn` dependency.

## Enquiries: who may do what

The database triggers enforce the state machine (allowed status changes, only a Pending enquiry can be
accepted, the tutor must be published, subjects must be taught by the tutor, one active enquiry per
parent and tutor). They do not know **who** is asking, so the backend adds that:

| Action | Who | Backend check | Database check (trigger) |
|---|---|---|---|
| Create | Parent | Parent profile comes from the session; `student_id` must be the parent's own (database foreign key) | Tutor published and active, parent active, subjects taught, message not blank |
| Accept / Decline | The enquiry's tutor | Caller is a party (else 404) and is the tutor (else 403) | Enquiry must be Pending |
| Message | Parent or tutor of that enquiry | Caller is a party (else 404); text required | Enquiry must be Pending or Accepted |
| Withdraw | The enquiry's parent | Party (404), parent (403), status Pending (409); update only if still Pending (race gives 409) | Allowed transition |
| Close | Parent or tutor | Party (404); status Accepted (409); update only if still Accepted | Allowed transition |

A person who is not a party to an enquiry always gets **404**, never 403, so enquiry ids cannot be probed.
The thread and inbox responses are allow-lists: no email, phone or contact preference of the other party
can ever appear (parents and tutors talk only through enquiry messages). `needs_my_action` is not returned
because the database does not provide it.

## Passwords and login

argon2id (`argon2-cffi`) run in `asyncio.to_thread`, with a dummy hash checked for unknown emails so
timing is similar. Rule: 8 to 128 characters with at least one letter and one digit. Emails are
lower-cased. Throttle: 5 failures per email and 20 per IP in 300 seconds, in memory, answered with
429 and `Retry-After`; a success resets the email counter.

## Files by phase

### Phase 1 (scaffold)

`app/main.py`, `app/core/config.py`, `app/core/errors.py`, `app/db/connection.py`,
`app/api/router.py`, `app/api/v1/health.py`, `tests/test_errors.py`, `requirements.txt`,
`.env.example`.

### Phase 2 (auth) — new files

| File | What it does | Why it exists |
|---|---|---|
| `app/api/deps.py` | `Conn`, `get_app_settings`, `verify_origin`, `optional_user`, `current_user`, `require_role(*roles, write=False)` | The single security boundary; every router reuses it |
| `app/api/v1/auth.py` | Register, login, logout, me; sets and clears the cookie; reads client IP for the throttle | The `/auth/*` calls the frontend expects |
| `app/core/security.py` | Password rule, argon2id hash and verify (async), rehash check, password fingerprint, signed session token | All cryptography in one testable module |
| `app/core/ratelimit.py` | `FailureThrottle` sliding window, capped at 10,000 keys | Slows password guessing without Redis |
| `app/core/serialization.py` | `Id` type: integer in, string out | Frontend treats ids as strings |
| `app/repositories/users.py` | SQL for `users`, `parent_profiles`, `tutor_profiles` | Keeps SQL out of routes and services |
| `app/schemas/auth.py` | `SignUpInput`, `LoginInput`, `SessionUser` (no email, phone or hash) | Validation at the edge; private fields never leave |
| `app/services/auth_service.py` | `register`, `login`, `user_from_session_cookie`, `issue_session_token`, `AuthenticatedUser` | Auth flow separate from HTTP |
| `scripts/create_admin.py` | First admin from a hidden password prompt | Public sign-up cannot create admins |
| `tests/test_auth_flow.py` | 16 flow tests with a fake users repository | Register, login, me, logout, guards, throttle, cookie rules |
| `tests/unit/test_security.py` | 7 unit tests | Passwords, tokens, fingerprint, throttle |
| `__init__.py` | Empty, in `app/repositories`, `app/schemas`, `app/services`, `scripts`, `tests`, `tests/unit` | Make folders packages; the one in `tests/` lets pytest find `app` without `PYTHONPATH`. Do not delete. |

### Phase 2 — changed files

`app/main.py` (`create_app(settings=None, *, connect_database=True)`), `app/api/router.py` (`/health` at
root, rest under `/v1`), `app/core/config.py` (session, cookie, throttle settings), `app/core/errors.py`
(`AppError`, 429, message cleanup), `app/db/connection.py` (`get_conn`), `requirements.txt`, `.env.example`.

### Phase 3 (discovery) — new files

| File | What it does | Why it exists |
|---|---|---|
| `app/schemas/common.py` | `MAX_BIGINT`, `BigintId` (1 to 2**63-1) | Incoming ids that cannot exist are rejected before the database |
| `app/schemas/reference.py` | `BoardOut`, `GradeOut`, `SubjectRefOut`, `LanguageOut`, `LocalityOut`, `ReferenceDataOut`, `LevelSubjectOut` | Allow-list shapes for reference data |
| `app/schemas/tutors.py` | `SearchQuery` and the public tutor response models; paging constants | Search rules and public-only fields |
| `app/repositories/reference_data.py` | `get_reference_data`, `list_subjects_for_level` | Calls the database functions |
| `app/repositories/public_tutors.py` | `search_tutors` (wrapped with ORDER BY, LIMIT, OFFSET), `get_public_tutor_profile` | `search_tutors()` has no paging |
| `app/services/discovery_service.py` | `search`, `get_public_profile`, id parsing | Impossible ids return 404, never 422 |
| `app/api/v1/reference.py`, `app/api/v1/discovery.py` | The public routes | Public discovery |
| `tests/test_discovery.py` | 26 tests (32 after the education-level fix) | String ids, no private fields, validation, paging, 404s, no 401 |

Phase 3 changed `app/api/router.py` and `app/core/errors.py` (validation field names drop the `body`,
`query`, `path` prefixes). After Phase 3, `app/api/v1/reference.py` was tightened so `education_level`
accepts only `Schooling` or `Junior College`.

### Phase 4a (parents and enquiries) — new files

| File | What it does | Why it exists |
|---|---|---|
| `app/schemas/students.py` | `StudentInput` (name cleaned, ids validated, repeats dropped, extra fields forbidden), `StudentRowOut`, `StudentCreatedOut`, `ContactMethodInput` | Validation at the edge; `parent_profile_id` can never be sent by the browser |
| `app/schemas/enquiries.py` | `InboxQuery` (status, clamped paging), `CreateEnquiryInput`, `RespondInput`, and allow-list models for the inbox row and the whole thread | Input rules (message 1 to 2000 characters, 1 to 30 subjects) and no private fields in output |
| `app/repositories/students.py` | `list_parent_students`, `insert_student`, `update_student`, `replace_required_subjects`, `delete_student`, `update_contact_method` | SQL for `student_profiles` and `student_required_subjects`, always bound to the caller's parent profile |
| `app/repositories/enquiries.py` | `list_my_enquiries`, `get_enquiry_thread`, `get_enquiry_parties`, `insert_enquiry`, `insert_enquiry_subjects`, `insert_enquiry_response`, `set_status_if` | SQL for enquiries; `set_status_if` changes the status only if it is still what the caller read (no lost updates) |
| `app/services/parent_service.py` | Student and contact-preference logic; maps foreign-key and restrict errors to readable field errors and a 409 | Ownership and friendly errors |
| `app/services/enquiry_service.py` | Inbox, thread, create, respond, withdraw, close with the actor rules from the table above | The part the database cannot know: who is asking |
| `app/api/v1/parent.py` | `/me/students` and `/me/parent-profile` routes (parent only; writes also need an active account) | Parent endpoints the frontend calls |
| `app/api/v1/enquiries.py` | Inbox, thread, create, respond, withdraw, close routes | Enquiry endpoints the frontend calls |
| `tests/support.py` | Shared test helpers: fake connection, choose the signed-in person, fake database errors | Keeps the Phase 4 tests short and consistent |
| `tests/test_parent_students.py` | 32 tests | Ownership, validation, 404 for ids that cannot exist, delete conflict, roles, suspended accounts, foreign origin |
| `tests/test_enquiries.py` | 51 tests | Inbox and thread shape, create in one transaction, duplicates, actor rules, status rules, races, strangers get 404, private fields never returned |

### Phase 4a — changed files

| File | Change |
|---|---|
| `app/api/router.py` | Mounts the `parent` and `enquiries` routers under `/v1` |
| `app/core/errors.py` | A business rule raised by a database trigger (SQLSTATE 23514 with no constraint name) now shows its readable message to the person; plain constraint failures keep the generic message |
| `app/schemas/common.py` | Added `parse_id_or_404` (an id in the URL that cannot exist is 404, never 422) |
| `README.md`, `BACKEND_PROGRESS.md` | Updated |

## Decisions

| Topic | Decision | Why |
|---|---|---|
| Hosting | Vercel (frontend), Render (API), Neon (database) | Chosen by the owner |
| Changes allowed | No frontend source or database changes; one `vercel.json` rewrite | Keep the finished work untouched |
| Sessions | Signed cookie + password-hash fingerprint, user re-loaded each request | No Redis, no sessions table |
| Browser reach | Vercel rewrite `/v1/*` to Render, `VITE_API_BASE_URL=/v1` | First-party cookie, works in Safari |
| Naming | snake_case; repositories named after tables, views or functions; fields identical to columns; ids as strings | Same conventions as the database |
| Tutor profile | Created lazily on first `PATCH /v1/me/tutor/profile` | Sign-up does not collect the required fields |
| Public calls | Run as `tutorlink_api`; the four public functions are SECURITY DEFINER granted to `tutorlink_backend` | `tutorlink_api` is not a member of `tutorlink_public_reader` |
| Search | Explicit ORDER BY plus LIMIT/OFFSET in the repository; no total count | The database function has no paging |
| Responses | Allow-list models | Private columns can never leak |
| Suspended accounts | Read and log out only | Backend enforces what the frontend only shows |
| Strangers | A person who is not a party to an enquiry or owner of a student gets 404, not 403 | Ids cannot be probed |
| Who closes an Accepted enquiry | Either party | Product decision; the frontend shows the button to both |
| Status changes | `UPDATE ... WHERE status = <expected>` and a 409 when someone else changed it first | No lost updates; the database still validates the transition |
| Deleting a student | A student with enquiries is a 409 (the database blocks it) | Do not cascade away enquiry history |
| Education level filter | `Schooling` or `Junior College` only; anything else is 422 | A typo is never confused with a level that has no subjects |
| Deliberately skipped | Disputes (403), admin account and enquiry lists, `needs_my_action`, `GET /me/reviews`, extra search-summary fields | Not in the database contract |
| Database quirks left alone | Case-sensitive email uniqueness (backend lower-cases), duplicate active fees, dispute abuse, PUBLIC EXECUTE on definer functions, review editing | Database must not change; backend enforces actors where it can |
| Helper function | `fn_enquiry_parties` is called by the backend as `tutorlink_api` | It has no explicit grant, so it relies on PostgreSQL's default EXECUTE for PUBLIC; check this on the first real run |

## Testing approach

Tests build the real app with `create_app(settings, connect_database=False)`, replace
`get_conn` through `app.dependency_overrides`, and monkeypatch repository functions with in-memory
fakes. Phase 4 tests also override `optional_user` to choose the signed-in person (the cookie logic is
covered by `test_auth_flow.py`). They prove routing, validation, authorization, serialization and error
mapping. They do **not** prove the SQL or the triggers; Phase 7 adds integration tests against a Neon branch.

## Deployment (Vercel + Render + Neon)

- **Render:** start command
  `uvicorn app.main:app --host 0.0.0.0 --port $PORT --proxy-headers --forwarded-allow-ips='*'`.
  Environment: `DATABASE_URL` (Neon pooled host, `tutorlink_api`), `SESSION_SECRET`, `CORS_ORIGINS`
  (the Vercel URL), `COOKIE_SECURE=true`, `COOKIE_SAMESITE=lax`. The free plan sleeps after 15
  minutes and takes about a minute to wake.
- **Vercel:** add before the catch-all in `vercel.json`:

  ```json
  { "source": "/v1/:path*", "destination": "https://YOUR-SERVICE.onrender.com/v1/:path*" }
  ```

  Then `VITE_API_BASE_URL=/v1`. Without the rewrite: `COOKIE_SAMESITE=none` (Chrome and Firefox
  only) and `VITE_API_BASE_URL=https://YOUR-SERVICE.onrender.com/v1`.
- **Neon (not set up yet):** use the pooled connection string; idle compute pauses so the first
  request can be slow. PostgreSQL 18 is supported; restore the v4 dump with `pg_restore` 18 or newer.

## First admin

    python -m scripts.create_admin --email you@example.com --name "Your Name"

Run locally with `.env` pointing at the database. The password is typed at a hidden prompt.

## Error contract

`{"error":{"code":"...","message":"...","fields":{...}}}` (`fields` optional). PostgreSQL errors map by
SQLSTATE, including the custom `TL403` (403) and `TL404` (404), without SQL, stack traces or
connection details. `AppError` carries user-safe messages from services. Trigger rule messages
(for example "Only a Pending enquiry can be accepted or declined") are shown as written.

## Database contract

See `../database/db_descibe.txt` and `BACKEND_PROGRESS.md`. Do not modify the schema or privileges.