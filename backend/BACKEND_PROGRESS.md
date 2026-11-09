# TutorLink backend progress

## Status

Phases 1 to 4a are implemented. 140 tests pass (build sandbox) using fake repositories. The real SQL,
the database triggers, the connection pool, Neon, the Vercel rewrite and Safari cookies have **not**
been verified. Neon is not set up yet; all remaining phases are built and tested without a database,
and the first real run covers everything at once.

No frontend source and no database object has been changed. The authoritative database reference is
`database/db_descibe.txt`. No schema change or migration is approved.

## Phase table

| Phase | Scope | Status |
|---|---|---|
| 0 | Contract audit | Done |
| 1 | Scaffold, settings, pool, `/health`, CORS, error envelope | Done |
| 2 | Auth, sessions, guards, CSRF origin check, throttle, `create_admin` | Done |
| 3 | Reference data, public search, public tutor profile | Done |
| 4a | Parent students, contact preference, enquiries: inbox, thread, create, respond, withdraw, close | Done |
| 4b | Cancellation requests and decisions, report lesson, update lesson status, confirm, review, dispute stub (403) | Next |
| 5 | Tutor: dashboard, profile (lazy create), submit, offerings, languages, service areas, fees, availability, verification documents | Pending |
| 6 | Admin: tutor queue, pending documents, reviews, verification decisions, profile moderation, publish, review moderation | Pending |
| 7 | Integration tests on a Neon branch, Neon tuning (pool health check, longer timeouts), `render.yaml`, final README | Pending |

## Workspace

Frontend root `tutorlink/`, backend in `tutorlink/backend/`. Database documentation in `database/`.

## API-to-database map

- **Auth** (`/auth/*`): backend-only password verification and sessions. Register: insert `users`,
  then `parent_profiles` for parents, in one transaction. Public sign-up never creates an admin.
- **Reference and discovery:** `get_reference_data()`, `list_subjects_for_level()`, `search_tutors()`
  (with backend limit and offset), `get_public_tutor_profile()`.
- **Parent (done):** `list_parent_students()`; `student_profiles` and `student_required_subjects`
  insert, update, delete; update only the caller's `parent_profiles.preferred_contact_method`.
- **Enquiries (done):** `list_my_enquiries(p_user_id, p_status, p_limit, p_offset)`,
  `get_enquiry_thread(p_user_id, p_enquiry_id)`, `fn_enquiry_parties(p_enquiry_id)` (status and the two
  user ids, used for actor checks), `enquiries` and `enquiry_subjects` inserts in one transaction,
  `enquiry_responses` inserts, `enquiries.status` updates for withdraw and close.
- **Lessons, cancellations, reviews (4b):** `enquiry_cancellation_requests`, `tuition_interactions`,
  `reviews`, all database-guarded DML. The backend binds every party id to the session.
- **Tutor (5):** `get_tutor_dashboard()`, `get_tutor_profile_for_edit()`, `get_tutor_offering_rows()`,
  `add_tutor_offerings()`, `remove_tutor_offerings()`, and guarded DML for profile, languages, areas,
  fees, availability and verification.
- **Admin (6):** `list_admin_tutor_queue()`, `list_admin_pending_verifications()`, `list_admin_reviews()`
  (take `p_admin_user_id`) and guarded moderation DML. Never update review visibility directly.
- **Helpers:** `assert_admin_user`, `parent_id_of_user`, `tutor_id_of_user`. All functions are
  granted to `tutorlink_backend`.

Signatures, output fields, SQLSTATE mapping and grants: `db_descibe.txt` sections 2 and 8 to 10.
Enquiry status changes, cancellations, lessons and reviews are enforced by triggers; the backend
still decides **who** may do what.

## Routes that exist

GET /health; POST /v1/auth/register, /login, /logout; GET /v1/auth/me; GET /v1/reference-data;
GET /v1/reference-data/subjects; GET /v1/tutors/search; GET /v1/tutors/{tutor_id};
GET and POST /v1/me/students; PUT and DELETE /v1/me/students/{student_id}; PATCH /v1/me/parent-profile;
GET /v1/me/enquiries; GET /v1/me/enquiries/{enquiry_id}; POST /v1/enquiries;
POST /v1/enquiries/{enquiry_id}/responses, /withdraw, /close.

## Routes still to build (from `API_CONTRACT_MATRIX.md` and `services.ts`)

- **4b, enquiries:** POST `/enquiries/{id}/cancellation-requests`, `/interactions`; POST
  `/cancellation-requests/{id}/decision`; PATCH `/interactions/{id}`; POST `/interactions/{id}/confirm`,
  `/dispute` (403 for now), `/review`.
- **Tutor:** GET `/me/tutor/dashboard` (404 without a profile); GET and PATCH `/me/tutor/profile`;
  POST `/me/tutor/submit`; GET and POST `/me/tutor/offerings`; POST `/me/tutor/offerings/remove`;
  PUT `/me/tutor/languages`; PUT `/me/tutor/service-areas`; POST and PATCH `/me/tutor/fee-options`;
  POST and PATCH `/me/tutor/availability`; POST `/me/tutor/verifications`.
- **Admin:** GET `/admin/tutors`, `/admin/verifications/pending`, `/admin/reviews`; PATCH
  `/admin/verifications/{id}`; POST `/admin/tutors/{id}/moderation`, `/admin/tutors/{id}/publish`,
  `/admin/reviews/{id}/moderation`.

## Gaps and security notes

- `GET /me/reviews`: no documented function. Skipped.
- Inbox `needs_my_action`: not returned by `list_my_enquiries()`. Not fabricated.
- Search summary fields (offerings, fees, areas, days, verification) are absent from
  `search_tutors()`. Skipped.
- Disputes: workflow and authorization undefined. `POST /interactions/{id}/dispute` will return 403.
- Admin account management and enquiry listing: not in the contract. Unsupported.
- Password reset, email verification, notifications, file storage, payments: not built.
- Sessions are stateless. Revocation is limited to password change, suspension, role change and
  deletion (all effective next request). Logout clears one browser only; accepted.
- Connect only as `tutorlink_api`; derive identity and role server-side; parameterize all SQL; keep
  password hashes and document references private; restrict CORS to configured origins; refuse
  writes from foreign origins; map database errors to the `{error:{code,message,fields?}}` envelope.
- Parents and tutors never see each other's email, phone or contact preference. Inbox and thread
  response models are allow-lists, and a test proves a leaked column is dropped.
- Database quirks the backend compensates for: lower-case emails (unique index is case-sensitive);
  enquiry actor checks (who may accept, withdraw, close); dispute stays 403; EXECUTE on definer
  functions is not tightened (the database is frozen).
- To confirm on the first real run: `fn_enquiry_parties` has no explicit GRANT, so it relies on
  PostgreSQL's default EXECUTE for PUBLIC. If `tutorlink_api` cannot call it, every enquiry action
  returns 500 and the fix is a one-line GRANT (database change, needs the owner's approval).

## Architecture

FastAPI routers, Pydantic v2 schemas, psycopg 3 async pool (`AsyncConnectionPool`, autocommit),
small repository and service modules with parameterized SQL and calls to the existing functions. No
ORM and no duplicated business rules: triggers remain the source of truth. Layers:
router (HTTP) → service (rules, ownership, actor checks) → repository (SQL).

## Decisions (2026-11-08 and 2026-11-09)

- Hosting: frontend on Vercel, API on Render, database on Neon.
- No frontend source change, no database change. One `vercel.json` rewrite is allowed.
- Sessions: signed cookie with user id and password-hash fingerprint; user re-loaded every request.
  No Redis, no sessions table.
- Cookie reaches the browser first-party through the Vercel rewrite; fallback `COOKIE_SAMESITE=none`.
- Tutor `tutor_profiles` row is created on the first profile save; the dashboard 404s until then.
- Suspended accounts: reads and logout allowed, writes refused.
- Not built on purpose: disputes, admin account and enquiry lists, `needs_my_action`, `/me/reviews`,
  search summary fields.
- Naming follows the database (snake_case, repositories named after tables, ids as strings).
- Ids: out as strings (`Id`), in as `BigintId`. Response models are allow-lists.
- Public endpoints never return 401; impossible or non-public tutor ids return 404.
- Search: explicit ORDER BY with LIMIT and OFFSET; limit 1..100 (default 20), offset 0..100000.
- Public calls run as `tutorlink_api`; `SET ROLE tutorlink_public_reader` would fail.
- Enquiries: a non-party always gets 404; only the tutor accepts or declines; only the parent withdraws a
  Pending enquiry; either party closes an Accepted one; status changes use a guarded UPDATE (409 on a race).
- A student that has enquiries cannot be deleted (409).
- `education_level` on the subjects route is limited to `Schooling` or `Junior College` (422 otherwise), so a typo is never confused with a level that has no subjects.
- Trigger rule messages (23514 without a constraint name) are shown to the person as written.
- Approve and publish remain two admin calls.

## Phase notes

**Phase 1.** FastAPI app, environment settings, async psycopg pool, CORS allowlist, `/health` database
check, SQLSTATE, HTTP and validation error envelope handlers, and `tests/test_errors.py`.

**Phase 2.** `core/security.py`, `core/ratelimit.py`, `core/serialization.py`, `AppError` and 429,
`get_conn`, `api/deps.py`, `repositories/users.py`, `services/auth_service.py`, `schemas/auth.py`,
`api/v1/auth.py`, the `/v1` router, `scripts/create_admin.py`. 23 tests.

**Phase 3.** Reference data, search and public profile (4 public routes). `search_tutors()` has no paging,
so the repository wraps it with its own ORDER BY plus LIMIT and OFFSET. `locality_id` is required for `home`
and `tutor_home`; `max_distance_km` is checked (0 to 10) only for `tutor_home`. 26 tests, plus 6 added for
the education-level fix.

**Phase 4a.** 11 routes. New: `schemas/students.py`, `schemas/enquiries.py`, `repositories/students.py`,
`repositories/enquiries.py`, `services/parent_service.py`, `services/enquiry_service.py`, `api/v1/parent.py`,
`api/v1/enquiries.py`, `tests/support.py`, `tests/test_parent_students.py` (32), `tests/test_enquiries.py` (51).
Changed: `api/router.py`, `core/errors.py` (trigger messages), `schemas/common.py` (`parse_id_or_404`).
Creating an enquiry and its subjects, and creating or updating a student and its subjects, each run in one
transaction. A foreign-key failure becomes a 422 naming the field (`board_id`, `grade_id`, `student_id`,
`subject_ids`); a second active enquiry with the same tutor is a 409.

## Checks to run when Neon is ready

From `backend/`, with `.env` set:

1. Restore the v4 dump (`pg_restore` 18 or newer) and create the `tutorlink_api` login.
2. `python -m pytest`
3. `uvicorn app.main:app --reload`, then `GET /health`.
4. `python -m scripts.create_admin --email ... --name "..."`
5. Frontend in API mode: register, log in, `GET /v1/auth/me`, log out.
6. Reference data, search (all three modes), and a tutor profile (published, unpublished, missing).
7. Parent flow: add a student, send an enquiry to a published tutor, read the inbox and thread.
8. A second parent must get 404 for the first parent's enquiry and student.
9. Confirm `tutorlink_api` can run `fn_enquiry_parties` (any enquiry action works).
10. After deploying: confirm the Vercel rewrite and a Safari login.

## Next step

Phase 4b: cancellation requests and decisions, report a lesson, update lesson status, confirm, write a
review, and the dispute stub (403). Re-read the trigger rules for `enquiry_cancellation_requests`,
`tuition_interactions` and `reviews` first, then follow the same pattern: schemas, repositories, services
that enforce the actor rules, routers, fake-repository tests, docs, zip.