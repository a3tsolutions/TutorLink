# TutorLink — Home & Online Tutor Marketplace (Frontend MVP)

*The right tutor. Right at home.*

React 18 + Vite + TypeScript + Tailwind CSS v4 + React Router + Lucide icons.
The frontend is built directly on the TutorLink PostgreSQL schema (`tutorlink_db_schema_backup.sql`),
so connecting the FastAPI backend is mostly a 1:1 port.

> **Data modes.** Demo mode uses fictional people, documents, enquiries and reviews stored in your browser.
> API mode uses the shared HTTP service layer and requires `VITE_DATA_MODE=api` plus `VITE_API_BASE_URL`;
> it never falls back to demo data. The **Demo** pill appears only in demo mode.

> **Backend status.** The FastAPI backend currently provides database health and authentication
> (`/v1/auth/register`, `/v1/auth/login`, `/v1/auth/logout`, `/v1/auth/me`). Marketplace APIs for
> tutor discovery, students, enquiries, tutor management and admin moderation are not implemented
> yet; use demo mode for those flows. See the [backend development report](backend/BACKEND_DEVELOPMENT_REPORT.md).

## Run it

Requires **Node.js 18+**.

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # type-check + production build into dist/
npm run preview    # serve the production build
```

## How the code maps to the database

| Folder / file | What it is |
|---|---|
| `src/db/schema.ts` | One TypeScript interface per table, snake_case like the DB, plus every CHECK enum |
| `src/db/seed.ts` | Demo rows for all 26 tables (lookups, 3 parents, 15 tutors, enquiries, lessons, reviews) |
| `src/db/rules.ts` | Trigger logic copied from the DB (publication gate, enquiry transitions, cancellation, lesson confirmation, review eligibility, fee and availability checks) |
| `src/db/queries.ts` | The views `public_tutor_search`, `public_tutor_fee_options`, `public_tutor_reviews`, `confirmed_tuition_interactions` and `search_tutors()` |
| `src/db/store.tsx` | Demo database + every action. **Each action = one future API endpoint** |
| `src/db/enquiryView.ts` | Joins for the enquiry detail screen |

### Suggested FastAPI endpoints (one per store action)

| Store action | Endpoint |
|---|---|
| `searchTutors` | `GET /tutors/search?mode=&locality_id=&subject_id=&board_id=&grade_id=&language_id=` |
| `tutorView` | `GET /tutors/{tutor_id}` |
| `saveStudent` / `deleteStudent` | `POST/PUT/DELETE /parents/me/students` |
| `createEnquiry` | `POST /enquiries` |
| `respond` | `POST /enquiries/{id}/responses` (Accepted / Declined / Message) |
| `withdrawEnquiry`, `closeEnquiry` | `PATCH /enquiries/{id}` |
| `requestCancellation`, `respondCancellation` | `POST /enquiries/{id}/cancellations`, `PATCH /cancellations/{id}` |
| `reportInteraction`, `confirmInteraction`, `disputeInteraction`, `updateInteractionStatus` | `POST /enquiries/{id}/interactions`, `PATCH /interactions/{id}` |
| `writeReview` | `POST /interactions/{id}/review` |
| `updateTutor`, `setTutorLinks` | `PATCH /tutors/me`, `PUT /tutors/me/{subjects,boards,grades,areas,languages}` |
| `addFeeOption`, `setFeeOptionActive` | `POST/PATCH /tutors/me/fees` |
| `addAvailability`, `removeAvailability` | `POST/PATCH /tutors/me/availability` |
| `submitVerification`, `submitForReview` | `POST /tutors/me/verifications`, `POST /tutors/me/submit` |
| `admin.tutorQueue`, `admin.pendingVerifications`, `admin.reviews` | `GET /admin/tutors`, `/admin/verifications/pending`, `/admin/reviews` |
| `admin.moderateProfile`, `admin.publishProfile`, `admin.decideVerification`, `admin.moderateReview` | Proposed moderation endpoints under `/admin/...` |

The database triggers stay the source of truth; the frontend rules only explain *why* an action is unavailable.

### Admin API contract gaps

The admin UI supports profile moderation, verification decisions and review moderation. Accounts, Enquiries and
Disputes remain explicitly unavailable until the backend contract defines and implements:

- Listing accounts and suspending/reactivating an account.
- An admin enquiry listing/overview.
- Listing disputed lessons and resolving a dispute.

The UI does not simulate these operations or report them as successful.

## Database migration 001 (included in `database/`)

`database/001_tutor_home_and_degree_levels.sql` adds two things the original schema didn't have:

1. **A third teaching mode, “At tutor’s home” (`tutor_home`).** New columns `tutor_profiles.offers_tutor_home_tuition` and
   `tutor_home_locality_id`; fee options, the mode/fee triggers, the review-on-edit trigger, `public_tutor_search` and
   `search_tutors()` are updated to match. Searching `tutor_home` needs a locality and returns tutors whose home is there.
2. **Bachelor's and Engineering levels.** Seven rows for `grades` (Bachelor's Year 1–3, Engineering Year 1–4) and a
   `University` row for `education_boards`. No table change was needed.

Run it once: `psql -d tutorlink -f database/001_tutor_home_and_degree_levels.sql`
It was tested on PostgreSQL 16 against the restored schema backup, including the cases that must be rejected.

## Routes

| Route | Page |
|---|---|
| `/` | Landing page with home/online search |
| `/tutors` | Search (home needs a locality, like `search_tutors`), filters in the URL, sort, match scores |
| `/tutors/:id` | Profile: fees per subject & mode, weekly slots, verification, reviews, enquiry form (`?preview=1` shows unpublished profiles) |
| `/match` | Requirement builder → saves a student profile |
| `/compare` | Compare up to 3 tutors |
| `/localities` | Tutors by neighbourhood |
| `/become-a-tutor` | Tutor registration (shared API in API mode, browser-local demo in demo mode) |
| `/login`, `/register` | Backend session in API mode; no account system in demo mode |
| `/dashboard/parent` | Students, enquiries + conversation drawer, saved tutors, reviews |
| `/dashboard/tutor` | Status banner, checklist, inbox, profile, fees, availability, documents, reviews |
| `/admin` | Profile review queue, documents and review moderation; accounts, enquiries and disputes are marked unavailable pending backend contract support |

## Try these flows

1. Search → open a tutor → send an enquiry as a parent.
2. Demo menu → act as that tutor → Dashboard → accept it → report a trial lesson.
3. Back as the parent → confirm the lesson → write a review.
4. Admin → Profile reviews → approve Tanvi Shah (blocked: documents) → Documents → approve both → approve again → she appears in Seven Bungalows search.

## Not in the schema yet

Saved tutors and the compare list are kept in the browser only. Add a `saved_tutors` table if you want them per account.

## Deploying

Browser routing needs the host to serve `index.html` for every path. `public/_redirects` (Netlify) and `vercel.json` (Vercel) are included.

---

# TutorLink API (backend)

FastAPI backend for the existing TutorLink frontend and the PostgreSQL v4 database
(`database/db_descibe.txt` is the authoritative description). It connects as the `tutorlink_api`
role, never as `postgres`. Database credentials belong only in the backend's environment, never in
`VITE_` variables. **The frontend source and the database are not changed by the backend project.**
The only frontend-side change is deployment configuration: one rewrite line in `vercel.json` and
the environment variable `VITE_API_BASE_URL`.

For the complete implementation inventory, test results, and remaining gaps, see
[BACKEND_DEVELOPMENT_REPORT.md](backend/BACKEND_DEVELOPMENT_REPORT.md).

## Current progress

| Phase | Scope | Status |
|---|---|---|
| 1 | App scaffold, settings, async DB pool, `/health`, CORS allowlist, error envelope, SQLSTATE mapping | Done. Error-mapping tests pass. |
| 2 | Passwords, register / login / logout / me, signed-cookie sessions, role and suspended-account guards, origin check, login throttle, first-admin script | Done. 25 tests pass (auth flow uses a fake users repository). The real SQL has **not** been run against Neon yet. |
| 3 | Reference data and paginated public search and tutor profile | Next |
| 4 | Parent students, enquiries, lessons (interactions), reviews | Pending |
| 5 | Tutor workflows (profile, offerings, languages, areas, fees, availability, documents, submit) | Pending |
| 6 | Admin moderation (queue, documents, reviews, publish) | Pending |
| 7 | Integration tests on a Neon branch, hardening, deployment config (`render.yaml`) | Pending |

**What was and was not verified.** Verified: `python -m pytest -q` passes (25 tests) in the backend
virtual environment. **Not verified:** the SQL in `repositories/users.py` against a real database,
the connection pool against Neon, the Vercel rewrite, and cookies in Safari.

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
7. Tests: `python -m pytest` (run from `backend/`).

Frontend in development: set `VITE_DATA_MODE=api` and `VITE_API_BASE_URL=http://localhost:8000/v1`
in the frontend's `.env.local`, and keep `CORS_ORIGINS=http://localhost:5173`.

## Endpoints that exist

| Route | Notes |
|---|---|
| `GET /health` | Root, no prefix. Checks the database. |
| `POST /v1/auth/register` | Parent: user + parent profile in one transaction. Tutor: user only (the tutor profile is created on the first profile save). Logs the person in. Public sign-up can never create an admin. |
| `POST /v1/auth/login` | Wrong email or password: 401 "Incorrect email or password." Repeated failures: 429 with `Retry-After`. |
| `POST /v1/auth/logout` | 204. Clears the cookie in this browser. |
| `GET /v1/auth/me` | The signed-in person, or 401. |

Everything else is a later phase (see `BACKEND_PROGRESS.md`). Naming follows the database:
snake_case, repositories named after tables, request and response fields identical to column names,
bigint ids sent as strings.

## Decisions

| Topic | Decision | Why |
|---|---|---|
| Hosting | Frontend on Vercel, API on Render, database on Neon | Chosen by the project owner |
| Changes allowed | No frontend source changes, no database changes. One `vercel.json` rewrite line is allowed. | Keep the finished frontend and database untouched |
| Sessions | Signed cookie holding the user id and a fingerprint of `users.password_hash`. The user is re-loaded from `users` on every request. | No Redis (college project, no real users) and no sessions table (no database change). Survives Render restarts. |
| Logout | Clears the cookie in this browser only. A copied cookie stays valid until it expires (7 days). | Accepted trade-off of stateless sessions |
| Browser reach | One-line Vercel rewrite `/v1/*` to Render, with `VITE_API_BASE_URL=/v1` | Makes the cookie first-party so login works in Safari and iPhones. Without it use `COOKIE_SAMESITE=none` (Chrome and Firefox only). |
| CSRF | `SameSite=Lax` cookie plus a refusal of writes whose `Origin` is not in `CORS_ORIGINS` | The frontend sends no CSRF token and must not change |
| Passwords | argon2id; 8 to 128 characters with a letter and a digit | Matches the rule the frontend form shows |
| Login errors | Unknown email and wrong password give the same 401 message and similar timing | No account enumeration |
| Tutor profile row | Created on the first `PATCH /v1/me/tutor/profile`, not at sign-up | `tutor_profiles` requires qualifications, experience and a teaching mode that sign-up does not collect. The tutor dashboard returns 404 until then. |
| Suspended accounts | May read, call `/auth/me` and log out. Every write is refused. | Frontend only shows a notice; the backend must enforce |
| Admins | Created only with `scripts/create_admin.py`, run locally | Public sign-up must never create admins; Render's free plan has no shell |
| Throttle | In-memory per instance: 5 failures per email and 20 per IP in 5 minutes | Enough for one Render instance; resets on restart |
| Not built on purpose | Disputes (will return 403 until the rule is defined), admin account and enquiry lists, `needs_my_action`, `GET /me/reviews`, extra search-summary fields | Not in the database contract; the frontend works without them |
| Who may close an Accepted enquiry | Either party (planned for Phase 4) | Product decision, frontend shows the button to both |
| Approve and publish | Stay two calls, as the frontend does today | Matches `AdminDashboard` |

## Request flow (how auth works)

1. The browser calls `/v1/...`. `verify_origin` refuses writes from origins outside `CORS_ORIGINS`.
2. `optional_user` reads the session cookie, checks the signature and age, loads the user from
   `users` and compares the password-hash fingerprint. Any failure means "not signed in".
3. `current_user` turns "not signed in" into a 401. `require_role(...)` adds the role check (403)
   and, for writes, the suspended-account check (403).
4. Routes receive an `AuthenticatedUser` built from the database. Ids sent by the browser are never
   used as proof of identity.

## Files added in Phase 2

### Application code

| File | What it does | Why it exists |
|---|---|---|
| `app/api/deps.py` | Request guards: `Conn` (database connection), `get_app_settings`, `verify_origin`, `optional_user`, `current_user`, and `require_role(*roles, write=False)`. | The single security boundary. Identity comes only from the session cookie, and every later router reuses these guards. |
| `app/api/v1/auth.py` | The four auth endpoints. Sets and clears the session cookie (`HttpOnly`, `Path=/`, `SameSite`, `Secure` and a `__Host-` name when `COOKIE_SECURE=true`). Reads the client IP for the throttle. | Implements the `/auth/*` calls the frontend's `services.ts` expects. |
| `app/core/security.py` | Password rule check, argon2id hash and verify (run off the event loop), rehash check, a dummy hash for unknown emails, the password-hash fingerprint, and creating and reading the signed session token. | All cryptography in one small, testable module. The fingerprint is what makes a password change end old sessions without a sessions table. |
| `app/core/ratelimit.py` | `FailureThrottle`: counts failed logins in a sliding window, returns how long to wait, resets on success, and caps memory at 10,000 keys. | Slows password guessing without Redis. In memory, so it resets on restart. |
| `app/core/serialization.py` | The `Id` type: accepts the integer from the database and serialises it as a string. | PostgreSQL ids are bigint; the frontend treats every id as a string. |
| `app/repositories/users.py` | Parameterized SQL for `users`, `parent_profiles` and `tutor_profiles`: get user by email or id, insert user, insert parent profile, update password hash, get the caller's profile ids and contact preference. | Keeps all SQL out of the routes and services. Business rules stay in the database triggers. |
| `app/schemas/auth.py` | `SignUpInput` (extra fields forbidden, role only parent or tutor, name, email, phone and password validation), `LoginInput`, and `SessionUser` (the only shape returned about a person; no email, phone or hash). | Validates input at the edge and guarantees private fields never leave the API. |
| `app/services/auth_service.py` | `AuthenticatedUser`, `register` (one transaction; duplicate email gives a 409 with a field message), `login` (throttle, constant-effort check, rehash when parameters change), `user_from_session_cookie`, and `issue_session_token`. | The auth business flow, separate from HTTP. |
| `scripts/create_admin.py` | Creates the first admin from a hidden password prompt. Run locally: `python -m scripts.create_admin --email ... --name "..."`. | Public sign-up cannot create admins and Render's free plan has no shell. |

### Tests

| File | What it covers |
|---|---|
| `tests/test_auth_flow.py` (16 tests) | The real FastAPI app with an in-memory fake of the users repository: register (parent and tutor), email normalising and duplicates, admin role blocked, clean validation messages, login success and failure, `me`, logout, password change ending sessions, deleted user, role guard and suspended writes, origin check, login throttle, `__Host-` cookie, refusing to start without a secret, `samesite=none` requires secure. |
| `tests/unit/test_security.py` (7 tests) | Password rules, hashing and verification, token round trip, tampering, expiry, fingerprint, and the throttle. |

These tests do **not** exercise the real SQL; that needs the integration tests planned for Phase 7.

### Empty `__init__.py` files

Added in `app/repositories`, `app/schemas`, `app/services`, `scripts`, `tests` and `tests/unit`. They
make those folders importable Python packages. The one in `tests/` also lets `pytest` find the `app`
package without setting `PYTHONPATH`. Do not delete them.

## Files changed in Phase 2

| File | Change | Why |
|---|---|---|
| `app/main.py` | `create_app(settings, connect_database=True)`; refuses to start without a valid `SESSION_SECRET`; stores settings and the two login throttles on `app.state`; version 0.2.0. | Auth needs the settings and throttles per request; `connect_database=False` lets tests run without a database. |
| `app/api/router.py` | `/health` stays at the root; everything else is mounted under `/v1` with the origin check. | The frontend's base URL ends in `/v1`. |
| `app/core/config.py` | New settings: `session_secret`, `session_max_age_days`, `cookie_secure`, `cookie_samesite`, login throttle limits. Computed cookie name and max age. Rejects `samesite=none` without `secure`. | Configure sessions and cookies per environment. |
| `app/core/errors.py` | Added `AppError` (a deliberate, user-safe error with optional field messages and headers), a 429 entry, and cleanup of the "Value error, " prefix in field messages. SQLSTATE mapping is unchanged. | Lets services return readable errors in the frontend's `{error:{code,message,fields}}` envelope. |
| `app/db/connection.py` | Added the `get_conn` dependency (one pooled connection per request). | Routes get a connection. Writes open their own transaction so they commit before the response. |
| `requirements.txt` | Added `argon2-cffi`, `itsdangerous`, `httpx` (tests). | Password hashing, cookie signing, and the test client. |
| `.env.example` | Added session, cookie and throttle variables; connect timeout default 10 seconds. | Neon pauses idle compute, so the first connection can be slow. |
| `README.md`, `BACKEND_PROGRESS.md` | Rewritten for Phase 2. | Record progress and decisions. |

Unchanged: `app/api/v1/health.py`, `tests/test_errors.py`. The existing error tests still pass.

## Sessions in detail

The session is a signed cookie holding the user id and a fingerprint of the user's password hash
(`itsdangerous`, signed with `SESSION_SECRET`). Nothing is stored on the server and the database
is not changed. On **every** request the user is re-loaded from `users`, so:

- a suspended account, a changed role or a deleted user takes effect on the next request;
- changing a password ends all of that user's sessions;
- a Render restart or spin-down does not log anyone out.

Trade-off: logout only deletes the cookie in that browser. A copied cookie stays valid until it
expires (`SESSION_MAX_AGE_DAYS`, default 7). That is accepted for this project; a server-side store
(for example Redis) would be needed for true revocation. Changing `SESSION_SECRET` logs everybody out.

## Deployment (Vercel + Render + Neon)

- **Render:** start command
  `uvicorn app.main:app --host 0.0.0.0 --port $PORT --proxy-headers --forwarded-allow-ips='*'`.
  Environment: `DATABASE_URL` (Neon pooled host, `tutorlink_api`), `SESSION_SECRET`, `CORS_ORIGINS`
  (the Vercel URL), `COOKIE_SECURE=true`, `COOKIE_SAMESITE=lax`.
  The free plan sleeps after 15 minutes without traffic and takes about a minute to wake: open the
  site a few minutes before a demo.
- **Vercel (one line in `vercel.json`, no source change):** add a rewrite so the browser talks to
  its own origin, which makes the cookie first-party and works in every browser. Put it before the
  existing catch-all rule that serves `index.html`:

  ```json
  { "source": "/v1/:path*", "destination": "https://YOUR-SERVICE.onrender.com/v1/:path*" }
  ```

  Then set the frontend variable `VITE_API_BASE_URL=/v1`. Confirm login works in Safari.
  Without the rewrite, use `COOKIE_SAMESITE=none` (Chrome and Firefox only) and set
  `VITE_API_BASE_URL=https://YOUR-SERVICE.onrender.com/v1`.
- **Neon:** use the pooled connection string. Idle compute pauses, so the first request after a
  quiet period can be slow. PostgreSQL 18 is supported, so the v4 dump can be restored with
  `pg_restore` version 18 or newer.

## First admin

Public sign-up cannot create admins. From your own computer, with `.env` pointing at the database:

    python -m scripts.create_admin --email you@example.com --name "Your Name"

## Error contract

Errors use `{"error":{"code":"...","message":"..."}}`, optionally with field-level `fields`.
PostgreSQL errors are mapped by SQLSTATE without returning SQL, stack traces, or connection
details. Ids always leave the API as strings. Public endpoints will never return 401, and a tutor
who is unpublished, suspended or missing returns 404 (the frontend relies on both).

## Next steps

1. Run database integration checks on a non-production Neon branch using the `tutorlink_api` role,
   then verify registration, login, `/auth/me` and logout against the live API.
2. Phase 3: `GET /v1/reference-data`, `GET /v1/reference-data/subjects`, `GET /v1/tutors/search`
   (stable order, `limit` and `offset`), `GET /v1/tutors/{id}`.
3. Then Phases 4 to 7 as listed in the progress table.

## Database contract

See `../database/db_descibe.txt` and `BACKEND_PROGRESS.md`. Do not modify the database
schema/privileges. The tutor profile row is created by the first `PATCH /v1/me/tutor/profile`
(later phase).