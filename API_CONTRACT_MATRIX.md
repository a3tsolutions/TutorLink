# API_CONTRACT_MATRIX

Last updated: 2026-11-09 (audit against the live backend in `backend/app/` and the passing test suite in `backend/tests/`). The backend currently implements phase 1 through 4a: auth, public reference/discovery, parent/student management, and enquiry inbox/thread/create/respond/withdraw/close. Phases 4b, 5 and 6 remain future work. Source of truth for the frontend side: `frontend/src/api/services.ts`, `types.ts`, `http.ts`, `errors.ts`, `ids.ts` (all under `frontend/src/api/`).
Source for backend status: `backend/BACKEND_PROGRESS.md` and the actual routes in `backend/app/api/v1/`.

**Project layout (2026-11-09).** `frontend/`, `backend/` and `database/` are sibling folders; this file stays in the project root. Any bare `src/...` path in this document means `frontend/src/...`, `BACKEND_PROGRESS.md` means `backend/BACKEND_PROGRESS.md`, SQL files and `db_descibe.txt` are in `database/`, and `FRONTEND_GAP_REGISTER.md` and `FRONTEND_TEST_REPORT.md` are in `frontend/`.

## Fifth-pass frontend assumptions (proposed, no backend change requested yet)

- **Public tutor profile, unpublished tutors.** The profile cache (`data/profileCache.ts`, FG-041) and the Saved and Compare lists treat a `404` (kind `not_found`) from the public profile call as "this tutor is not public" and skip that tutor. The backend must keep answering `404`, not `403` or an empty `200`, for a tutor that is unpublished, suspended or missing. Any other failure is shown as an error with Try again and is never cached.
- **Profile freshness.** The frontend may show a public profile up to 60 seconds old on the Compare, Saved and tray views. No cache headers or ETag are needed or used. If the backend later sends `Cache-Control` for this endpoint, the frontend cache is independent of it.
- **Photo address.** The frontend now only accepts a changed `photo_url` that is a plain `https://` address without spaces, username or password, at most 500 characters (`lib/photoUrl.ts`). The backend should enforce the same rule (and may add its own host policy) because the browser check is not a security boundary. Saved tutors (`/saved`) use no endpoint: the list lives in this browser only.

## Contract status legend

- **Implemented in backend**: the route and payload are present in `backend/app/api/v1/` and covered by the current backend tests.
- **Verified frontend contract**: the frontend code, types and screens agree with each other.
- **Agreed with backend developer**: none recorded in the repo; the frontend still treats some items as assumptions unless the backend contract is explicitly confirmed.
- **Proposed**: every endpoint path, method and payload below is a frontend proposal awaiting backend approval. These are the remaining phases (4b, 5 and 6).

## Global conventions (proposed)

| Topic | Frontend expectation | Status |
|---|---|---|
| Base URL | `VITE_API_BASE_URL`, no trailing slash; API mode fails closed if unset or if `VITE_DATA_MODE` is not `demo`/`api` | Verified frontend |
| Auth transport | HttpOnly session cookie, `credentials: 'include'`; optional `setAuthHeaderProvider` if bearer is chosen later | Proposed |
| CSRF | Not sent. Mechanism undecided (FG-012) | Unresolved |
| IDs | bigint serialized as JSON **strings** (`Id = string`); numbers accepted only by `toId()` at specific places | Proposed (FG-013) |
| Decimals | `numeric` as number or string (`Decimal`); parsed with `toNumber()` | Proposed |
| Dates | ISO 8601 strings; `time` as `HH:MM:SS` or `HH:MM` | Proposed |
| Pagination | `limit` (1..100, default 20) and `offset` on `list_*`; for `search_tutors` unresolved (FG-001) | Unresolved |
| Error envelope | `{ "error": { "code", "message", "fields"? } }`; status decides kind: 401 unauthenticated, 403 forbidden, 404 not_found, 409 conflict, 429 rate_limited, 408 network (treated like a lost connection), 400/422 validation, other 5xx server (504 included) | Proposed |
| Success body | JSON, or 204/empty for void calls. A 2xx with an unreadable body is now an error (FG-004) | Verified frontend |
| Loading/error behaviour | `useApiQuery` (loading, error with retry, previous data kept while reloading); `useAction` (toast on success/failure, `{ok}` result). Failures never fall back to demo data | Verified frontend |
| 401 handling | Any 401 outside `/auth/*` while signed in clears session and redirects to /login (FG-005) | Verified frontend |

## Functions

"Auth" = role the UI expects; the backend must enforce it. "DB" = database function/table named in code comments.

### auth

| Function | Endpoint | Request | Response | Auth | DB | Questions |
|---|---|---|---|---|---|---|
| `auth.signUp` | POST `/auth/register` | `{full_name, email, phone?, password, role: 'parent'\|'tutor'}` | `SessionUser` | none | users + parent/tutor profile (one transaction) | Password rules (UI: ≥8 chars, letter and digit). Does signup log in? Frontend assumes yes. Phone is never collected by the form. |
| `auth.login` | POST `/auth/login` | `{email, password}` | `SessionUser` | none | users | Wants a user-readable `message` on 401 (FG-003). |
| `auth.logout` | POST `/auth/logout` | none | void | any | session store | Revocation (BD-1). |
| `auth.currentUser` | GET `/auth/me` | none | `SessionUser`; **401 = not signed in** (returns null) | any | users | Shape of `SessionUser`, incl. `account_status`, `parent_profile_id?`, `tutor_id?`, `preferred_contact_method?` (BD-8). |

### reference

| Function | Endpoint | Response | Auth | DB | Questions |
|---|---|---|---|---|---|
| `reference.get` | GET `/reference-data` | `{boards, grades, subjects, languages, localities}` (see `ReferenceData`) | public | `get_reference_data()` | Cacheability. |
| `reference.subjectsForLevel` | GET `/reference-data/subjects?education_level=` | `LevelSubject[]` | public | `list_subjects_for_level` | none |

### discovery

| Function | Endpoint | Request | Response | Auth | DB | Questions |
|---|---|---|---|---|---|---|
| `discovery.search` | GET `/tutors/search` | `mode` (required), `locality_id`, `subject_id`, `board_id`, `grade_id`, `language_id`, `max_distance_km`, `limit`, `offset` (UI currently sends only mode, locality, subject, board, grade, language) | `TutorSearchRow[]` (+ optional `TutorSearchSummary` fields) | public; must not return 401 | `search_tutors()` | **Paging rule (FG-001).** Summary fields (BD-6): `offerings`, `fee_options`, `service_areas`, `available_days`, `identity_status`, `qualification_status`. Without them, budget and weekday filters and the verified badge are skipped. Ordering assumed: rating, review count, id. |
| `discovery.profile` | GET `/tutors/{id}` | none | `PublicTutorProfile`; 404 if not published | public | `get_public_tutor_profile()` | Must not include private contact data. Frontend side checked: `PublicTutorProfile` declares no email or phone and `TutorProfile` renders none (not enforced by the frontend; the backend view must not send them). `photo_url` is untrusted text (FG-023). |

### parent

| Function | Endpoint | Request | Response | Auth | DB | Questions |
|---|---|---|---|---|---|---|
| `parent.students` | GET `/me/students` | none | `StudentRow[]` | parent | `list_parent_students` | none |
| `parent.createStudent` | POST `/me/students` | `StudentInput` | `{student_id}` | parent | student + required subjects | none |
| `parent.updateStudent` | PUT `/me/students/{id}` | `StudentInput` | void | parent, owner | same | Does PUT replace required subjects? |
| `parent.deleteStudent` | DELETE `/me/students/{id}` | none | void | parent, owner | student | Conflict (409 dependency) when enquiries exist? UI now asks for confirmation first (FG-020) and shows the server text if refused. |
| `parent.setContactMethod` | PATCH `/me/parent-profile` | `{preferred_contact_method: 'email'\|'phone'\|null}` | void | parent | `parent_profiles` | Reflected in `/auth/me`? (BD-8) |
| `parent.myReviews` | GET `/me/reviews` | none | `MyReviewRow[]` | parent | none documented | **Proposed only (BD-7)**; 404 until built. |

### enquiries

| Function | Endpoint | Request | Response | Auth | DB | Questions |
|---|---|---|---|---|---|---|
| `enquiries.inbox` | GET `/me/enquiries` | `status?`, `limit`, `offset` | `InboxRow[]` | parent or tutor | `list_my_enquiries` | `needs_my_action` (BD-5). |
| `enquiries.thread` | GET `/me/enquiries/{id}` | none | `EnquiryThread` | party | `get_enquiry_thread` | none |
| `enquiries.create` | POST `/enquiries` | `{tutor_id, student_id, subject_ids, message}` | `{enquiry_id}` | parent | enquiry + subjects (one transaction) | Duplicate open enquiry → 409 `duplicate`. |
| `enquiries.respond` | POST `/enquiries/{id}/responses` | `{response_type: 'Message'\|'Accepted'\|'Declined', response_text}` | void | party (Accept/Decline: tutor, Pending only) | responses | none |
| `enquiries.withdraw` | POST `/enquiries/{id}/withdraw` | none | void | parent | status → Cancelled | none |
| `enquiries.close` | POST `/enquiries/{id}/close` | none | void | "backend decides who" | status → Closed | **Who may close (product decision).** UI shows it to either party on an Accepted enquiry. |
| `enquiries.requestCancellation` | POST `/enquiries/{id}/cancellation-requests` | `{reason}` | void | party | cancellation requests | none |
| `enquiries.decideCancellation` | POST `/cancellation-requests/{id}/decision` | `{decision: 'Confirmed'\|'Rejected'}` | void | other party | same | none |
| `enquiries.reportInteraction` | POST `/enquiries/{id}/interactions` | `{interaction_type, interaction_status}` | `{interaction_id}` | party | interactions | none |
| `enquiries.updateInteractionStatus` | PATCH `/interactions/{id}` | `{interaction_status}` | void | reporter, before confirmation | interactions | none |
| `enquiries.confirmInteraction` | POST `/interactions/{id}/confirm` | none | void | other party | interactions | none |
| `enquiries.disputeInteraction` | POST `/interactions/{id}/dispute` | none | void | **UNCONFIRMED** | `dispute_status` | **Who may dispute and when (BD-2).** No reason field exists. |
| `enquiries.writeReview` | POST `/interactions/{id}/review` | `{rating 1..5, review_text ≤500}` | `{review_id}` | parent | reviews | none |

### tutor (all: tutor role, own profile)

| Function | Endpoint | Request | Response | DB | Questions |
|---|---|---|---|---|---|
| `tutor.dashboard` | GET `/me/tutor/dashboard` | none | `TutorDashboard`; 404 if no profile | `get_tutor_dashboard` | `missing_for_publication` strings are rendered as given and mapped to tabs by text in `data/tutorDashboard.ts`. Wording must stay stable. |
| `tutor.profileForEdit` | GET `/me/tutor/profile` | none | `TutorProfileForEdit` | `get_tutor_profile_for_edit` | none |
| `tutor.updateProfile` | PATCH `/me/tutor/profile` | changed fields only | `{profile_status}` | `tutor_profiles` | Must return the new status (UI tells a published tutor if it fell back to review). |
| `tutor.submitForReview` | POST `/me/tutor/submit` | none | `{profile_status}` | status → `pending_review` | none |
| `tutor.offeringRows` | GET `/me/tutor/offerings` | none | `OfferingRow[]` | `get_tutor_offering_rows` | Not used by current screens (they read `profileForEdit.offering_rows`). |
| `tutor.addOfferings` | POST `/me/tutor/offerings` | `{board_id, from_grade_id, to_grade_id, subject_ids}` | `{rows_changed}` | `add_tutor_offerings` | Backend expands to one row per board+grade+subject. Frontend never combines these itself. |
| `tutor.removeOfferings` | POST `/me/tutor/offerings/remove` | same | `{rows_changed}` | `remove_tutor_offerings` | POST used because DELETE has a body. |
| `tutor.setLanguages` | PUT `/me/tutor/languages` | `{language_ids}` | void | teaching languages | none |
| `tutor.setServiceAreas` | PUT `/me/tutor/service-areas` | `{locality_ids}` | void | service areas | none |
| `tutor.addFeeOption` | POST `/me/tutor/fee-options` | `{subject_id, teaching_mode, amount_inr, fee_unit}` | `EditableFeeOption` | fee options | none |
| `tutor.setFeeOptionActive` | PATCH `/me/tutor/fee-options/{id}` | `{is_active}` | void | fee options | none |
| `tutor.addSlot` | POST `/me/tutor/availability` | `{day_of_week 1..7, start_time, end_time}` ("HH:MM:00") | `EditableSlot` | availability | Overlap → 409 `overlap`. |
| `tutor.retireSlot` | PATCH `/me/tutor/availability/{id}` | `{is_active:false}` | void | availability | none |
| `tutor.submitVerification` | POST `/me/tutor/verifications` | `{verification_type, document_reference}` | void | verification records | **Free-text reference only; no file upload (FG-011).** |

### admin (admin role; TL403 otherwise)

| Function | Endpoint | Request | Response | DB | Questions |
|---|---|---|---|---|---|
| `admin.tutorQueue` | GET `/admin/tutors` | `status?`, `limit`, `offset` | `AdminQueueRow[]` | `list_admin_tutor_queue` | Paging (FG-007). The status filter sends `status` as `pending_review`, `changes_requested`, `rejected` or `published` (never `draft`); confirm the backend accepts each and returns `latest_decision` for all of them. |
| `admin.pendingVerifications` | GET `/admin/verifications/pending` | `limit`, `offset` | `AdminPendingVerification[]` | `list_admin_pending_verifications` | none |
| `admin.reviews` | GET `/admin/reviews` | `moderation_status?`, `limit`, `offset` | `AdminReviewRow[]` | `list_admin_reviews` | none |
| `admin.decideVerification` | PATCH `/admin/verifications/{id}` | `{status: 'approved'\|'rejected'}` | void | verification records | No reason field. |
| `admin.moderateProfile` | POST `/admin/tutors/{id}/moderation` | `{decision, reason}` | void | `profile_moderation_records` | Reason required for rejected / changes_requested. |
| `admin.publishProfile` | POST `/admin/tutors/{id}/publish` | none | void | status → `published` | Error must list what is missing. Approve + publish is two calls (FG-016). |
| `admin.moderateReview` | POST `/admin/reviews/{id}/moderation` | `{decision: 'hide'\|'restore', reason}` | void | `review_moderation_records` | Reason required for hide. |

## Not in the contract (UI shows "not available yet", nothing simulated)

Admin account list and status change; admin enquiry list; dispute list and resolve; password reset; notifications; file upload; payments.

## Unresolved contracts (need backend or product-owner decision)

1. Session store and exact `/auth/me`, login and register response shape (BD-1, BD-8).
2. CSRF mechanism for cookie-auth writes (FG-012).
3. Dispute authorization and workflow (BD-2).
4. Admin account and enquiry management endpoints (BD-3, BD-4).
5. `needs_my_action` (BD-5).
6. `search_tutors` summary fields and paging (BD-6, FG-001).
7. `GET /me/reviews` (BD-7).
8. Who may close an Accepted enquiry.
9. Public endpoints must never return 401 (FG-005).
10. IDs as strings everywhere (FG-013).
11. What a suspended session (`account_status = suspended`) may still do (FG-028, BD-1). The frontend only shows a notice in `RequireRole`; it blocks nothing.
12. Rate limiting: the frontend maps 429 to `rate_limited` and shows a generic wait message; it does not read `Retry-After` (FG-014). Say if the envelope or header should carry a wait time.
13. Whether `recent_reviews` can be empty while `review_count > 0` (hidden or undisputed-only rules; FG-027). The profile page words that case as "recorded, but none can be shown right now".

## Paging contract used by the frontend (third pass, account 3 changes)

Implemented in `data/usePagedQuery.ts` (and `useTutorSearch`, which wraps it). The frontend sends `limit` and `offset` and **assumes** the following; each point needs backend confirmation (FG-001, FG-007, FG-008):

| Call | Page size sent | Assumption | Needs from backend |
|---|---|---|---|
| `discovery.search` (GET search, `limit`, `offset`) | 20 (`PAGE_SIZE_DEFAULT`) on FindTutors, Localities, Home, RequirementBuilder; 100 (`PAGE_SIZE_MAX`) for the locality counts and "Suggest a change" probes (counts then read "100+") | Rows come in a stable order, so `offset` pages do not skip or repeat rows. A page shorter than `limit` is the last page. | Stable `ORDER BY` for `search_tutors`; `limit` clamp 1..100; ideally a total or `has_more`. If `limit` is ignored (more rows than `limit` on page one) the client treats the list as complete. |
| `enquiries.inbox` (`limit`, `offset`) | 100 | Same | Stable order by `updated_at` (an enquiry can move between pages while the person pages); optionally a total. |
| `admin.tutorQueue`, `admin.pendingVerifications`, `admin.reviews` | 100 | Same | Stable order; a total count for the overview figures (they now show `N+` while more pages exist). |

Client behaviour that does not depend on the backend: rows are de-duplicated by id; a page that adds no new row ends the list; a reload of the first page (filters change, refetch after an action) drops the extra pages; a failed next page keeps the rows already shown and can be retried. Client-side filters (budget, weekday, search text, experience, sort) apply only to the rows loaded so far; the UI says so.

No new endpoint or field was added in this pass.

Fourth pass (account 4): no endpoint, payload or field changed. Frontend behaviour that now depends on backend rules: (a) `admin.tutorQueue` is called with each of four `status` values; (b) HTTP 408 and 429 and every other status are mapped as in the error envelope row above, so a backend that returns 504 for an upstream timeout gets the "something went wrong on our side" text, not the connection text; (c) the suspended notice relies on `account_status` being present and accurate in `/auth/me`.
