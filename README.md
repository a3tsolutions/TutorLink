# TutorLink — Home & Online Tutor Marketplace (Frontend MVP)

*The right tutor. Right at home.*

React 18 + Vite + TypeScript + Tailwind CSS v4 + React Router + Lucide icons.
The frontend is built directly on the TutorLink PostgreSQL schema (`tutorlink_db_schema_backup.sql`),
so connecting the FastAPI backend is mostly a 1:1 port.

> **Data modes.** Demo mode uses fictional people, documents, enquiries and reviews stored in your browser.
> API mode uses the shared HTTP service layer and requires `VITE_DATA_MODE=api` plus `VITE_API_BASE_URL`;
> it never falls back to demo data. The **Demo** pill appears only in demo mode.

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

> The table below was the original suggestion. The routes the backend actually implements follow
> `src/api/services.ts` and `API_CONTRACT_MATRIX.md` (for example `/v1/me/students`, not
> `/parents/me/students`). See the backend section further down for what exists today.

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
(`database/db_descibe.txt` is the authoritative description). It lives in `backend/` and connects
as the `tutorlink_api` role, never as `postgres`. Database credentials belong only in the backend's
environment, never in `VITE_` variables. **The frontend source and the database are not changed by
the backend project.** The only frontend-side change is deployment configuration: one rewrite line
in `vercel.json` and the environment variable `VITE_API_BASE_URL`.

Detailed backend documentation: `backend/README.md` (setup, endpoints, files, decisions, who may do
what) and `backend/BACKEND_PROGRESS.md` (progress log and contract notes).

## Current progress

| Phase | Scope | Status |
|---|---|---|
| 1 | App scaffold, settings, async DB pool, `/health`, CORS allowlist, error envelope, SQLSTATE mapping | Done |
| 2 | Passwords, register / login / logout / me, signed-cookie sessions, role and suspended-account guards, CSRF origin check, login throttle, first-admin script | Done |
| 3 | Reference data, paginated public tutor search, public tutor profile | Done |
| 4a | Parent students, contact preference, enquiries (inbox, thread, create, respond, withdraw, close) | Done |
| 4b | Cancellation requests, lessons (interactions), reviews, dispute stub (403) | Next |
| 5 | Tutor workflows (dashboard, profile, offerings, languages, areas, fees, availability, documents, submit) | Pending |
| 6 | Admin moderation (queue, documents, reviews, publish) | Pending |
| 7 | Integration tests on a Neon branch, Neon tuning, `render.yaml`, final docs | Pending |

**What was and was not verified.** Verified: `python -m pytest` passes with **140 tests** in the build
sandbox. The tests use in-memory fake repositories. **Not verified:** the real SQL in the repositories,
the database functions and triggers, the connection pool, Neon, the Vercel rewrite, and cookies in
Safari. Neon is not set up yet; the first real run covers all finished phases at once.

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

## Endpoints that exist

| Route | Access | Notes |
|---|---|---|
| `GET /health` | Public | Root, no prefix. Checks the database. |
| `POST /v1/auth/register` | Public | Parent: user + parent profile in one transaction. Tutor: user only. Logs the person in. Never creates an admin. |
| `POST /v1/auth/login` | Public | Wrong email or password: 401. Repeated failures: 429 with `Retry-After`. |
| `POST /v1/auth/logout` | Anyone | 204. Clears the cookie in this browser. |
| `GET /v1/auth/me` | Signed in | The signed-in person, or 401. |
| `GET /v1/reference-data` | Public | Boards, grades, subjects, languages, localities. Browser-cached 5 minutes. |
| `GET /v1/reference-data/subjects?education_level=` | Public | Subjects for one level. `education_level` must be exactly `Schooling` or `Junior College`; anything else is a 422. |
| `GET /v1/tutors/search` | Public | `mode` required (`home`, `online`, `tutor_home`); `locality_id` required for `home` and `tutor_home`; optional filters, `limit` (1 to 100, default 20), `offset`. Stable order. |
| `GET /v1/tutors/{id}` | Public | Full public profile. 404 for an unpublished, suspended, missing or impossible id. |
| `GET`, `POST /v1/me/students` | Parent | List, create (student and subjects in one transaction). |
| `PUT`, `DELETE /v1/me/students/{id}` | Parent | Update (replaces subjects), delete. A student that has enquiries gives 409. Another parent's student is 404. |
| `PATCH /v1/me/parent-profile` | Parent | `preferred_contact_method`: `email`, `phone` or null. |
| `GET /v1/me/enquiries` | Parent or tutor | Inbox; optional `status`, `limit`, `offset`. |
| `GET /v1/me/enquiries/{id}` | Parent or tutor | Whole conversation. 404 unless the caller is the enquiry's parent or tutor. |
| `POST /v1/enquiries` | Parent | Enquiry and subjects in one transaction. A second active enquiry with the same tutor is 409. |
| `POST /v1/enquiries/{id}/responses` | Parent or tutor | `Message` (either party) or `Accepted` / `Declined` (tutor only). |
| `POST /v1/enquiries/{id}/withdraw` | Parent | Withdraw a Pending enquiry. |
| `POST /v1/enquiries/{id}/close` | Parent or tutor | Either party closes an Accepted enquiry. |

Everything else is a later phase. Writes also refuse suspended accounts. Naming follows the database:
snake_case, repositories named after tables or views, request and response fields identical to column
names, bigint ids sent as strings.

## Decisions

| Topic | Decision | Why |
|---|---|---|
| Hosting | Frontend on Vercel, API on Render, database on Neon | Chosen by the project owner |
| Changes allowed | No frontend source changes, no database changes. One `vercel.json` rewrite line is allowed. | Keep the finished frontend and database untouched |
| Sessions | Signed cookie holding the user id and a fingerprint of `users.password_hash`. The user is re-loaded from `users` on every request. | No Redis (college project, no real users) and no sessions table. Survives Render restarts. |
| Logout | Clears the cookie in this browser only. A copied cookie stays valid until it expires (7 days). | Accepted trade-off of stateless sessions |
| Browser reach | One-line Vercel rewrite `/v1/*` to Render, with `VITE_API_BASE_URL=/v1` | Makes the cookie first-party so login works in Safari. Without it use `COOKIE_SAMESITE=none` (Chrome and Firefox only). |
| CSRF | `SameSite=Lax` cookie plus refusal of writes whose `Origin` is not in `CORS_ORIGINS` | The frontend sends no CSRF token and must not change |
| Passwords | argon2id; 8 to 128 characters with a letter and a digit | Matches the rule the frontend form shows |
| Login errors | Unknown email and wrong password give the same 401 message and similar timing | No account enumeration |
| Emails | Lower-cased before lookup and insert | The database unique index is case-sensitive |
| Tutor profile row | Created on the first `PATCH /v1/me/tutor/profile`, not at sign-up | Sign-up does not collect the required fields. The tutor dashboard returns 404 until then. |
| Suspended accounts | May read and log out. Every write is refused. | Frontend only shows a notice; the backend must enforce |
| Admins | Created only with `scripts/create_admin.py`, run locally | Public sign-up must never create admins |
| Throttle | In-memory per instance: 5 failures per email and 20 per IP in 5 minutes | Enough for one Render instance |
| Public calls | Run as `tutorlink_api` | The public functions are SECURITY DEFINER granted to `tutorlink_backend` |
| Search paging | Repository wraps `search_tutors()` with ORDER BY, `LIMIT`, `OFFSET`; limit 1..100, offset 0..100000 | The function has no paging |
| Response models | Allow-lists of fields | A column added later is never leaked by accident |
| Strangers | Not a party to an enquiry, or not the owner of a student: 404, never 403 | Ids cannot be probed |
| Enquiry actors | Only the tutor accepts or declines; only the parent withdraws a Pending enquiry; either party closes an Accepted one | The database checks transitions, not who asks |
| Status updates | `UPDATE ... WHERE status = <expected>`; 409 if someone changed it first | No lost updates |
| Not built on purpose | Disputes (403), admin account and enquiry lists, `needs_my_action`, `GET /me/reviews`, extra search-summary fields | Not in the database contract |
| Approve and publish | Stay two calls, as the frontend does today | Matches `AdminDashboard` |

## Request flow (how auth works)

1. The browser calls `/v1/...`. `verify_origin` refuses writes from origins outside `CORS_ORIGINS`.
2. `optional_user` reads the session cookie, checks the signature and age, loads the user from
   `users` and compares the password-hash fingerprint. Any failure means "not signed in".
3. `current_user` turns "not signed in" into a 401. `require_role(...)` adds the role check (403)
   and, for writes, the suspended-account check (403).
4. Routes receive an `AuthenticatedUser` built from the database. Ids sent by the browser are never
   used as proof of identity.

## Backend folder layout

```
backend/
  app/
    main.py                 create_app(), lifespan, handlers
    core/                   config, errors, security, ratelimit, serialization
    db/connection.py        async pool, get_conn
    api/
      router.py             /health at root, /v1 router with origin check
      deps.py               Conn, verify_origin, optional_user, current_user, require_role
      v1/                   health, auth, reference, discovery, parent, enquiries
    schemas/                common, auth, reference, tutors, students, enquiries
    repositories/           users, reference_data, public_tutors, students, enquiries
    services/               auth_service, discovery_service, parent_service, enquiry_service
  scripts/create_admin.py
  tests/                    test_errors, test_auth_flow, test_discovery, test_parent_students,
                            test_enquiries, support.py, unit/test_security
```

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
- **Neon (not set up yet):** use the pooled connection string. Idle compute pauses, so the first
  request after a quiet period can be slow. PostgreSQL 18 is supported, so the v4 dump can be
  restored with `pg_restore` version 18 or newer.

## First admin

Public sign-up cannot create admins. From your own computer, with `.env` pointing at the database:

    python -m scripts.create_admin --email you@example.com --name "Your Name"

## Error contract

Errors use `{"error":{"code":"...","message":"..."}}`, optionally with field-level `fields`.
PostgreSQL errors are mapped by SQLSTATE (including the custom `TL403` and `TL404`) without
returning SQL, stack traces, or connection details; readable trigger rule messages are shown as
written. Ids always leave the API as strings. Public endpoints never return 401, and an unpublished,
suspended or missing tutor returns 404.

## Next steps

1. Phase 4b, then Phases 5 to 7, all tested without a database.
2. When Neon is ready: restore the database, create `tutorlink_api`, run `python -m pytest`, start
   the API, create the admin, then register, log in, search, add a student and send an enquiry from
   the frontend in API mode.
3. Phase 7: integration tests against a Neon branch, `render.yaml`, final documentation.

## Database contract

See `database/db_descibe.txt` and `backend/BACKEND_PROGRESS.md`. Do not modify the database
schema or privileges.