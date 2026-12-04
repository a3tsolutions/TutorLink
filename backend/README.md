# TutorLink API

FastAPI backend for the TutorLink frontend and PostgreSQL v4 database. The application connects as
`tutorlink_api`; never use `postgres`. Database credentials belong only in the backend environment,
never in `VITE_` variables. The current route inventory and client integration status are in the
root [API contract matrix](../API_CONTRACT_MATRIX.md).

## Current progress

| Phase | Scope | Status |
|---|---|---|
| 1 | App scaffold, settings, async DB pool, `/health`, CORS allowlist, error envelope, SQLSTATE mapping | Implemented |
| 2 | Authentication, signed-cookie sessions, role/account guards, origin checks, shared login/registration rate limits, first-admin script | Existing auth implemented; M-04/M-05 implementation added, verification pending |
| 3 | Reference data, paginated public search, public tutor profile | Implemented |
| 4a | Parent students, contact preference, enquiries | Implemented |
| 4b | Cancellation requests, lesson interactions, reviews, dispute stub | Implemented; dispute workflow remains deferred |
| 5 | Tutor dashboard, profile, offerings, languages, areas, fees, availability, verifications, submission | Implemented |
| 6 | Admin tutor, verification, and review moderation | Implemented |
| 7 | PostgreSQL integration/deployment verification and production tuning | Local disposable PostgreSQL verification complete; Neon/deployment checks remain |

**Local verification:** see the current repository [README](../README.md) for the latest executed
test commands and results. The PostgreSQL integration fixture is restricted to a disposable local
cluster; it is never a Neon or production test fixture. Neon connectivity, deployment, Vercel
rewrites, and browser/Safari behavior still require their own environment checks.

## Local setup

1. Use Python 3.11 or newer.
2. Create and activate a virtual environment in `backend/`.
3. `pip install -r requirements.txt`
4. Copy `.env.example` to `.env`. Set `DATABASE_URL` (as `tutorlink_api`) and a random
   `SESSION_SECRET` (the file shows how to generate one).
5. `uvicorn app.main:app --reload`
6. `GET /health` returns `{"status":"ok"}` when the database is reachable, otherwise a `503`
   error envelope. The API refuses to start if `DATABASE_URL` is missing, the database cannot be
   reached, `SESSION_SECRET` is shorter than 32 characters, or the connection uses a PostgreSQL
   superuser/database administrator role.
7. Run the non-PostgreSQL tests:

   `python -m pytest -q --ignore=tests/integration`

   PostgreSQL integration tests require the dedicated test database
   configuration. They are not executed by the command above.

Frontend in development: set `VITE_DATA_MODE=api` and `VITE_API_BASE_URL=http://localhost:8000/v1`
in the frontend's `.env.local`, and keep `CORS_ORIGINS=http://localhost:5173`.

## What exists

| Route | Access | Notes |
|---|---|---|
| `GET /health` | Public | Root, no prefix. Checks the database. |
| `POST /v1/auth/register` | Public | Parent: user + parent profile in one transaction. Tutor: user only. Logs the person in. Can never create an admin. Limited per IP; over limit returns 429 with `Retry-After`. |
| `POST /v1/auth/login` | Public | Wrong email or password: 401 "Incorrect email or password." Repeated failures: 429 with `Retry-After`; counters are shared in PostgreSQL. |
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
| `GET /v1/me/reviews` | Parent | Only the signed-in parent's reviews (profile taken from the session), hidden ones included, newest first. `limit` (default 100, 1 to 100), `offset`. Returns `review_id`, `tutor_id`, `tutor_name`, `rating`, `review_text`, `moderation_status` (`visible` or `hidden`), `created_at`. |
| `GET /v1/me/enquiries` | Parent or tutor | Inbox (`list_my_enquiries`). Optional `status`, `limit` (1 to 100, default 20), `offset`. `my_role` says which side the caller is. |
| `GET /v1/me/enquiries/{id}` | Parent or tutor | The whole conversation (`get_enquiry_thread`): enquiry, subjects, responses, cancellation requests, interactions, reviews. 404 unless the caller is the enquiry's parent or tutor. |
| `POST /v1/enquiries` | Parent, active | Body `{tutor_id, student_id, subject_ids[], message}`. Enquiry and subjects in one transaction. 201 `{enquiry_id}`. A second active enquiry with the same tutor is 409. |
| `POST /v1/enquiries/{id}/responses` | Parent or tutor, active | Body `{response_type: "Message" \| "Accepted" \| "Declined", response_text?}`. Accepted and Declined: tutor only. A message needs text. 204. |
| `POST /v1/enquiries/{id}/withdraw` | Parent, active | Parent withdraws a Pending enquiry (status becomes Cancelled). 204. |
| `POST /v1/enquiries/{id}/close` | Parent or tutor, active | Either party closes an Accepted enquiry. 204. |
| `POST /v1/enquiries/{id}/cancellation-requests` | Parent or tutor, active | Request cancellation of an Accepted enquiry. |
| `POST /v1/cancellation-requests/{id}/decision` | Other enquiry party, active | Decide a cancellation request. |
| `POST /v1/enquiries/{id}/interactions` | Enquiry party, active | Report a lesson/tuition interaction. |
| `PATCH /v1/interactions/{id}` | Reporter, active | Update the reported interaction status. |
| `POST /v1/interactions/{id}/confirm` | Other enquiry party, active | Confirm an interaction. |
| `POST /v1/interactions/{id}/dispute` | Enquiry party, active | Currently a 403 stub; no dispute workflow is implemented. |
| `POST /v1/interactions/{id}/review` | Parent, active | Submit a review for an eligible interaction. |
| `GET /v1/me/tutor/dashboard`, `/profile`, `/offerings` | Tutor | Read the tutor dashboard and editable data. |
| `PATCH /v1/me/tutor/profile` | Tutor, active | Update tutor profile fields. `photo_url` is rejected; use the photo upload/delete routes. |
| `POST /v1/me/tutor/profile/photo` | Tutor, active | Multipart `file` upload; valid JPEG/PNG bytes only, max 2 MB. Saves a server-generated public URL and replaces the current photo. Returns `photo_url` and `cleanup_pending`. |
| `DELETE /v1/me/tutor/profile/photo` | Tutor, active | Clears the signed-in tutor's photo and deletes an owned bucket object. Returns `photo_url: null` and `cleanup_pending`; external legacy URLs are not deleted. |
| `POST /v1/me/tutor/submit` | Tutor, active | Submit profile for review. |
| `POST /v1/me/tutor/offerings`, `/offerings/remove` | Tutor, active | Add or remove offerings. |
| `PUT /v1/me/tutor/languages`, `/service-areas` | Tutor, active | Replace language or service-area selections. |
| `POST /v1/me/tutor/fee-options`; `PATCH /v1/me/tutor/fee-options/{id}` | Tutor, active | Add a fee option or change its active state. |
| `POST /v1/me/tutor/availability`; `PATCH /v1/me/tutor/availability/{id}` | Tutor, active | Add a slot or retire it. |
| `POST /v1/me/tutor/verifications/upload` | Tutor, active | Upload a separate identity or qualification PDF/JPG/PNG (3 MB default); storage key is recorded in the existing `document_reference` text column. |
| `POST /v1/me/tutor/verifications` | Tutor, active | Submit a legacy document reference; retained for compatibility. |
| `GET /v1/admin/tutors`, `/verifications/pending`, `/reviews` | Admin | Read moderation queues. |
| `GET /v1/admin/verifications/{id}/document` | Active admin | Mint a private, one-minute Supabase signed view URL for an uploaded document. |
| `PATCH /v1/admin/verifications/{id}` | Admin, active | Decide a verification. |
| `POST /v1/admin/tutors/{id}/moderation`, `/publish` | Admin, active | Moderate and publish a tutor profile. |
| `POST /v1/admin/reviews/{id}/moderation` | Admin, active | Hide or restore a review. |
| `GET /v1/admin/accounts` | Active admin | Optional `role`, `account_status`, `limit` (default 20, 1 to 100), `offset`. Returns `user_id`, `full_name`, `role`, `account_status`, `created_at`. No email, phone or password data. |
| `PATCH /v1/admin/accounts/{id}` | Active admin | Body `{account_status: "active" \| "suspended"}`, no other fields. 204. Your own account: 403. Unknown id: 404. Already in that state, or suspending the last active admin: 409. Other admins can be suspended or reactivated. Active admin rows are locked in `user_id` order so concurrent changes are serialized. Changes have no durable audit trail. |
| `GET /v1/admin/enquiries` | Active admin | Read-only overview. Optional `status`, `limit` (default 20, 1 to 100), `offset`. Returns `enquiry_id`, `status`, `created_at`, `updated_at`, `tutor_id`, `tutor_name`, `parent_name`, `subjects`, `pending_cancellation`. No message text, student name or contact details. |

Public endpoints never return 401 and never need a session. `/tutors/search` is declared before
`/tutors/{id}` so it is not swallowed by the profile route. "Active" means the account is not suspended.

Still deferred: a full dispute workflow, the `needs_my_action` field, additional
tutor-search summary fields, notifications, and payments.

## Local verification document storage

Uploads are disabled until the backend has `SUPABASE_URL` and `SUPABASE_SERVICE_KEY`; the frontend never receives
the storage key. In Supabase, use the existing **private** bucket named `verification_documents`, allow
`application/pdf`, `image/jpeg`, and `image/png`, and set its maximum file size to 3 MB or higher. No bucket or
database changes are performed by this application. Copy the project URL and a server-only secret key (or legacy
service-role key) into `backend/.env`; never place the key in a `VITE_` variable. Keep the existing PostgreSQL v4
schema unchanged. With storage settings empty, the local API starts normally and upload/view requests return 503.

The verification upload handler enforces the 3 MB limit, checks PDF/JPEG/PNG signatures and file structure, and stores each file in the
private `verification_documents` bucket. Validation confirms an allowed format; it does not mean the file is malware-free.
Admins review files through 60-second signed URLs and use the existing approve/reject workflow. The current implementation
does not move or delete files when an admin decides a document; both outcomes leave the file in this bucket. Unused uploads
are removed if the database insert fails.

## Tutor profile photo storage

The separate `tutor-profile-photos` bucket is **required but unverified**; its existence and settings have not been checked.
Create it as a public bucket with a 2 MB maximum and only `image/jpeg` and `image/png` allowed. The backend uses the existing
server-only `SUPABASE_SERVICE_KEY` to write and delete objects under `profiles/<tutor_id>/`; the key is never sent to the
browser. Set `SUPABASE_PROFILE_PHOTO_BUCKET` only if the bucket uses a different name, and keep `PROFILE_PHOTO_MAX_BYTES`
at or below the bucket limit. Existing external photo URLs continue to display; replacing/removing them does not delete files
from their original hosts. On partial cleanup failure, the response and UI report that the stored object still needs cleanup.

## Sessions

The session is a signed cookie holding the user id, password-hash fingerprint and random session id
(`itsdangerous`, salt `tutorlink.session.v1`, signed with `SESSION_SECRET`). The database stores a SHA-256 token hash and
expiry/revocation state, never the raw cookie. Existing cookies are registered lazily on first authenticated use. On
**every** request the user is re-loaded from `users`, and live sessions are checked, so:

- a suspended account, a changed role or a deleted user takes effect on the next request;
- changing a password ends all of that user's sessions;
- logout revokes the current cookie; password reset revokes every session; a Render restart does not log users out.

The session table is introduced by Migration 006. Expired and revoked rows are pruned in bounded batches when new sessions
are registered. Changing `SESSION_SECRET` invalidates every cookie.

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
5. Writes wrap themselves in `async with conn.transaction()`. Public discovery/reference routes use a separate
   `tutorlink_public_api` pool; other reads use the application pool.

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
lower-cased. Login limits remain 5 failures per email and 20 per IP in 300 seconds; registration
allows 10 attempts per IP in 300 seconds. Shared PostgreSQL event rows and transaction-scoped
advisory locks preserve rolling windows and serialize concurrent failures. Rows store only HMAC-SHA256 key digests. A successful login clears its email
counter. Registration attempts, including duplicates, consume a registration slot. Signup returns the same generic 202
response for new and existing addresses and creates no session. Email verification is optional: unverified users,
including existing accounts, remain able to sign in and use their current features. Password reset uses single-use,
30-minute tokens, generic responses and revokes sessions. Responses over the limit use 429 and `Retry-After`. Migration
005 is required before deployment; migrations 006 and 007 add session/email-action state and serialize moderation against
admin suspension updates. The combined migration set still needs disposable runtime verification.

## Historical implementation notes

The following lists record the original implementation milestones and are not a complete inventory
of current files; newer lesson, tutor, admin, cache-policy, and PostgreSQL integration work is
described by the route table and current test status above.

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
| `app/core/ratelimit.py`, `app/repositories/rate_limits.py` | Keyed rate-limit digests and atomic PostgreSQL counters | Shares login and registration limits across API instances without Redis |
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
| Deliberately skipped | Disputes (403), `needs_my_action`, extra search-summary fields | Not in the database contract |
| Database quirks left alone | Case-sensitive email uniqueness (backend lower-cases), duplicate active fees, dispute abuse, PUBLIC EXECUTE on definer functions, review editing | Database must not change; backend enforces actors where it can |
| Helper function | `fn_enquiry_parties` is called by the backend as `tutorlink_api` | It has no explicit grant, so it relies on PostgreSQL's default EXECUTE for PUBLIC; check this on the first real run |

## Testing approach

Non-PostgreSQL tests build the real app with `create_app(settings, connect_database=False)`, replace
`get_conn` through `app.dependency_overrides`, and monkeypatch repository functions with in-memory
fakes. Phase 4 tests also override `optional_user` to choose the signed-in person (the cookie logic is
covered by `test_auth_flow.py`). They prove routing, validation, authorization, serialization and error
mapping, but do **not** prove the SQL or triggers. PostgreSQL integration tests in `tests/integration/`
passed against a newly initialized disposable local PostgreSQL 18.6 cluster; the fixture left no
test-prefixed databases or roles behind. Neon, production database behavior, deployment, and frontend
integration have not been verified.

## Deployment (Vercel + Render + Neon)

- **Render:** start with `uvicorn app.main:app --host 0.0.0.0 --port $PORT --no-proxy-headers` so the app itself can
  validate the socket peer before trusting `X-Forwarded-For`. Do not enable wildcard forwarded-header trust. Set explicit `TRUSTED_PROXY_IPS` CIDRs only after verifying the ingress
  peer addresses and that the proxy overwrites `X-Forwarded-For`; until then the API uses the socket peer address for limits.
  Environment: `DATABASE_URL` (Neon pooled host, `tutorlink_api`), `PUBLIC_DATABASE_URL` (pooled host, `tutorlink_public_api`),
  `SESSION_SECRET`, `CORS_ORIGINS`
  (the Vercel URL), `COOKIE_SECURE=true`, `COOKIE_SAMESITE=lax`. The free plan sleeps after 15
  minutes and takes about a minute to wake. Production also needs SMTP settings and the private `verification_documents` bucket.
- **Vercel:** add before the catch-all in `vercel.json`:

  ```json
  { "source": "/v1/:path*", "destination": "https://YOUR-SERVICE.onrender.com/v1/:path*" }
  ```

  Then `VITE_API_BASE_URL=/v1`. Without the rewrite: `COOKIE_SAMESITE=none` (Chrome and Firefox
  only) and `VITE_API_BASE_URL=https://YOUR-SERVICE.onrender.com/v1`.
- **Neon:** runtime `DATABASE_URL` must be the pooled URI (hostname has `-pooler`, TLS enabled) and
  must authenticate as the least-privilege `tutorlink_api` role. Use a direct URI only for dump,
  restore, or migration operations. Pool limits are per API process. See the step-by-step
  [Neon migration runbook](../database/NEON_MIGRATION.md) for role ownership, ACL restoration,
  backup, verification, and rollback. The API disables Psycopg prepared statements on pool
  connections for transaction-pooler compatibility. Neon access and deployment have not been
  exercised from this workspace.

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
