# FRONTEND_TEST_REPORT

Last updated: 2026-10-31 (dependency security remediation; folder layout and paths updated).

**Project layout (2026-10-31).** The project is split into `frontend\` (this file's folder; every `src\...`, `package.json` and `dist` path in this report is relative to it), `backend\` (including `BACKEND_PROGRESS.md`) and `database\` (SQL and `db_descibe.txt`). `API_CONTRACT_MATRIX.md` stays in the project root. Older mentions of `BACKEND_PROGRESS.md` mean `..\backend\BACKEND_PROGRESS.md`, and `API_CONTRACT_MATRIX.md` means `..\API_CONTRACT_MATRIX.md`. All commands run from `S:\Projects\TutorLink\tutorlink\frontend`.

**Owner-run result after the fifth-pass edits and the folder move (2026-10-31).** `npm install --save-dev --save-exact vitest@3.2.4` succeeded, `npm run typecheck` finished with no errors, and `npm run test` passed: 4 test files, 60 tests (`photoUrl` 19, `errors` 23, `profileCache` 9, `ClientState` 9). Section 10 later raised `vitest` to 3.2.7 and recorded passing typecheck, tests and both builds. Browser checks M-40 to M-48 have still not been run.

**Latest status — dependency security remediation.** The dependency audit and verification results
are recorded in section 10. Those results supersede the earlier "Vitest not installed" and
"nothing was run" notes below for the current package versions; the earlier sections are retained
as historical audit records.

**Fifth-pass status.** Code review and new test files only; no shell, so **nothing was run**: no typecheck, no build, no Vitest, no browser. The new test files (section 9) are written but unexecuted, and `vitest` is not yet installed (`package.json` had no such dependency). Section 9 holds the fifth-pass reviews, the test inventory, the exact commands and the manual checks. M-29 (heart hidden for tutors and admins) is superseded by M-40 to M-42: the heart is now shown to everyone and opens `/saved`.

Previous status line: (fourth pass, account handoff 4).

**Fourth-pass status.** Review sessions had file read and write tools only. After this pass the owner ran typecheck, the demo build and the API-mode build: all three passed (see section 7, T-01R to T-03R). Everything else is still not run: no browser checks and no diff check. Type and build success says the code compiles; it does not say the behaviour in sections 3, 4 and 8 is right. Sections 6 to 8 at the end of this file hold the fourth-pass reviews, the commands and the manual checks.

**Third-pass status.** This session also had only file read, list, search-by-filename and write tools. **No command was run: no typecheck, no build, no browser.** T-01 and T-02 below passed (owner-run) before the account-3 changes and before this pass's edits, so they say nothing about the current source. Re-run them first (T-01R, T-02R).

**Read this first.** Neither audit session had a shell. Only file read, list, search-by-filename and write tools were available, so **no command has been run: no typecheck, no build, no browser, no test.** Everything in section 1 is a read-only code review, which is not a test and proves nothing about compile or runtime behaviour. Section 2 lists what is blocked. Section 3 gives the exact commands and manual procedures to run next. Nothing here is marked Pass.

Status values: Pass / Fail / Blocked / Not run / Review only.

## 1. Read-only code reviews (not tests)

| ID | Scope | Procedure | Actual result | Status | Issues found | Fix and retest |
|---|---|---|---|---|---|---|
| R-01 | First-pass edits FG-002 to FG-005, FG-019 (`http.ts`, `Auth.tsx`, `EnquiryThreadDrawer.tsx`, `AuthProvider.tsx`, `services.ts`) | Read each file in full and checked that the edits are complete, saved and consistent with their callers | All five files contain the described changes. All `/auth/*` calls set `skipUnauthorizedHook`. Every action in the drawer goes through `go()` and is `disabled={pending}`. | Review only | None | n/a |
| R-02 | Type-level cross-check | Compared names imported by `AuthProvider`, `services.ts` and `http.ts` with exports in `api/index.ts` and `api/types.ts` | `Role`, `Page`, `SearchParams`, `LoginInput`, `SignUpInput`, `SessionUser` exist. `SearchParams` fields (`Id`, number, null, undefined) fit the `Query` type used by `http.get`. `useApiQuery` returns `errorKind`, which `ParentDashboard` and `TutorSignupForm` read. | Review only | None | n/a |
| R-03 | Rules of Hooks in changed or new code | Checked that every hook call precedes any early return | `EnquiryThreadDrawer`, `ParentDashboard` (new `removing` and `removeBusy` state sits with the other state at the top) and `TutorProfile` are in order. | Review only | None | n/a |
| R-04 | Public profile privacy | Read `PublicTutorProfile` and `TutorProfile.tsx` for contact fields and unescaped HTML | No email or phone field in the type or on the page. User text is rendered as escaped React text. | Review only | `photo_url` was unchecked and sent a referrer (FG-023) | Code changed (FG-023). Not retested. |
| R-05 | Second-pass screens (see audit coverage in FRONTEND_GAP_REGISTER.md) | Read in full for loading, empty, error, validation, double-submit and role handling | Findings logged as FG-020 to FG-030. | Review only | FG-020 to FG-030 | FG-020 to FG-024 changed in code; see section 3 for their retest steps. FG-025 to FG-030 open. |

## 2. Automated checks: blocked

| ID | Test | Command | Result | Status |
|---|---|---|---|---|
| T-01 | TypeScript typecheck | `npm run typecheck` (run by the project owner, 2026-10-31, after the second-pass edits) | `tsc --noEmit` exited with no errors | **Pass** (owner-run output pasted) |
| T-02 | Production build, demo mode | `npm run build` (run by the project owner, 2026-10-31; output shows the demo chunks `DemoApiProvider`, `DemoStoreProvider`, `store`) | `tsc --noEmit` clean, `vite build` completed: 1652 modules, main chunk 427.41 kB (126.21 kB gzip), built in 3.39 s | **Pass** (owner-run output pasted) |
| T-03 | Production build, API mode | `VITE_DATA_MODE=api VITE_API_BASE_URL=http://localhost:8000 npm run build` (on Windows set the variables first or use a temporary `.env.local`, not the real `.env`) | No output was provided. The owner reports that API mode works and fetches no demo data; that is a report, not a recorded command result. | **Not recorded** (owner-reported only) |
| T-04 | Unit and component tests | none | No test runner or test script exists (FG-017). | Not applicable until a runner is approved |
| T-05 | Backend integration | none | The backend has no business or auth endpoints yet (see BACKEND_PROGRESS.md). | Blocked by backend |

## 3. Retest queue: run these after T-01 to T-03 pass

Run T-01 first. The second-pass edits touch `Dialog.tsx`, `misc.tsx`, `EnquiryForm.tsx`, `TutorSignupForm.tsx` and `ParentDashboard.tsx`; a type error in any of them would show there. Report any failure back and it will be fixed and recorded here.

| ID | Covers | Mode | Procedure | Expected | Status |
|---|---|---|---|---|---|
| M-01 | FG-020 | demo | Parent dashboard, Students tab, click the trash icon on a student | A "Remove this student?" dialog names the student. Cancel keeps the student. Remove deletes it once and closes the dialog. | Not run |
| M-02 | FG-021 | demo | Open a tutor profile as a parent with at least one student. Click "Add another student", fill the message, click Send enquiry | No enquiry is sent. The student field shows "Finish adding the student, or choose one of your students above." | Not run |
| M-03 | FG-022 | demo | Open an enquiry drawer, type in the message box, then trigger a refetch (for example send a message or confirm a lesson) | Focus stays where it was. It does not jump to the Close button. Escape still closes the drawer. | Not run |
| M-04 | FG-022 | demo | Login page, open "Forgot password?" | Dialog opens and closes. No duplicate `dlg-title` ids in the DOM. | Not run |
| M-05 | FG-023 | demo and api | Tutor with a bad `photo_url` (`javascript:alert(1)`, `ftp://x`, a broken https URL) | Initials shown in every case, no script runs. A valid https image shows and its request carries no `Referer` header. | Not run |
| M-06 | FG-024 | api (needs backend, or a stub) | Tutor signup: complete the account step, then force a later step to fail | The password fields are gone and the form state no longer holds the password. "Try again" resumes without asking for it. | Not run |
| M-07 | FG-002 to FG-005 | api (needs backend, or a stub) | Wrong password on login; double-click Accept or Send message; a 2xx HTML response from a proxy; a 401 on a public page while signed out | "Incorrect email or password." shown. One request only per double click. A server error instead of a false empty state. No redirect to /login. | Not run |
| M-08 | Architecture | both | Build both modes and search `dist` assets for demo seed text such as sample tutor names | Demo data absent from the API-mode bundle (FG-015). | Not run |
| M-09 | Role navigation | api | Sign in as parent, tutor and admin and open each other role's URL | "Not available for your account" screen. Navbar shows only the signed-in role's dashboard. | Not run |
| M-10 | Expired session | api | Sign in, delete the session cookie, perform an action | Redirect to /login with "Your session has ended." | Not run |
| M-11 | Network failure | both | Stop the backend (api) or go offline, load dashboards | Error state with working "Try again". No demo data in API mode. | Not run |

## 4. Third-pass retest queue (account-3 changes and third-pass fixes)

Run in this order. Commands are for PowerShell from the project root.

```powershell
npm run typecheck
npm run build
# API-mode production build (temporary variables; remove them afterwards)
$env:VITE_DATA_MODE='api'; $env:VITE_API_BASE_URL='http://localhost:8000'; npm run build; Remove-Item Env:VITE_DATA_MODE, Env:VITE_API_BASE_URL
# Demo data must not be in the API bundle (FG-015). Use any sample tutor name from src\db\seed.ts:
Select-String -Path dist\assets\*.js -Pattern '<a sample tutor name from seed.ts>' -List
npm run dev   # manual checks below, demo mode first
```

| ID | Result now | Command / procedure | Status |
|---|---|---|---|
| T-01R | Not run since the account-3 and third-pass edits | `npm run typecheck`. Files to watch for type errors: `Dialog.tsx`, `ConfirmDialog.tsx`, `usePagedQuery.ts`, `unsavedChanges.tsx`, `useTutorSearch.ts`, `useTutorProfiles.ts`, `TutorEditors.tsx`, `TutorDashboard.tsx`, `AdminDashboard.tsx`, `DashboardShell.tsx`, `EnquiryThreadDrawer.tsx`, `FindTutors.tsx`, `Localities.tsx`, `RequirementBuilder.tsx`, `Home.tsx`, `FilterPanel.tsx`, `MatchPanel.tsx`, `Field.tsx`, `ParentDashboard.tsx`, `Navbar.tsx` | **Blocked** (no shell) |
| T-02R | Not run | `npm run build` (demo mode) | **Blocked** (no shell) |
| T-03R | Not run | API-mode production build (command above) and the bundle search for demo text | **Blocked** (no shell) |
| M-12 | Dialog stack | Open an enquiry drawer, click Decline, press Escape: only the confirmation closes; press Escape again: the drawer closes. Tab inside the confirmation stays inside it. Page scroll stays locked until the last dialog closes, and focus returns to the control that opened each dialog. | Not run |
| M-13 | Confirmations | Decline, Withdraw, Confirm cancellation, Mark finished, Dispute (drawer) and Approve profile, Approve/Reject document, Restore review (admin): each asks first; Cancel changes nothing; Confirm sends one request; a failed request keeps the dialog open and shows the error toast; double-click on Confirm sends one request. | Not run |
| M-14 | ReasonDialog (FG-035) | Admin: Reject a profile, type a reason, press Confirm, then press Escape immediately | Nothing closes while the request runs; the reason is not lost if it fails. | Not run |
| M-15 | Unsaved changes | Tutor dashboard: type in Bio, switch tab: a confirm appears; Cancel stays with the text; OK leaves. Same for the Languages/Service areas chips, the offering subjects, the fee amount and the document reference. Save, then switch tab: no prompt. With a dirty form, reload the page: the browser asks. | Not run |
| M-16 | LinkEditor focus (FG-009) | Tutor, Profile tab: with no chip change, Tab through the page | The hidden Save/Undo buttons are skipped; after toggling a chip they are reachable. | Not run |
| M-17 | Offering removal | Profile tab, Remove on an offering: dialog names the board and subjects, and on a published profile says it returns to review. Cancel keeps it; Remove removes it once. | Not run |
| M-18 | ProfileForm (FG-034) | Tick "At tutor's home" with no locality, change the bio, Save | An error toast asks for the locality; no request is sent. | Not run |
| M-19 | Tab navigation | Open `/dashboard/tutor?tab=nonsense`, `/dashboard/parent?tab=nonsense`, `/admin?tab=nonsense` | Each opens its Overview tab. Valid `?tab=` values survive a refresh. Browser Back does not trap (tab changes replace history). | Not run |
| M-20 | Search paging (FG-001, FG-031) | Find tutors with a backend or demo data larger than 20 rows (demo: add rows or temporarily lower `SEARCH_PAGE_SIZE`) | First request has `limit=20&offset=0`; "Show more tutors" sends one request with the next offset; no row appears twice; changing a filter drops the extra pages and resets to the first page; the button is disabled while a new search loads; heading reads "Showing N" while more may exist. | Not run |
| M-21 | Load-more errors | Make the second page fail (offline) and press "Show more" | Rows already shown stay; an error line appears; pressing again retries. | Not run |
| M-22 | Admin load-more | Admin: queue, documents and reviews tabs with more than 100 rows (or a lowered page size) | "Show more" per tab; overview figures show "+" while more exist. After a moderation action the lists reload from the first page. | Not run |
| M-23 | Tutor and parent inbox | "Show older enquiries" on both dashboards; open and act on an enquiry from a later page | The inbox reloads from page one after the action (extra pages are dropped by design). | Not run |
| M-24 | Localities (FG-032) | Click through several areas quickly | Each area shows "Loading tutors…" until its own list arrives; the previous area's tutors never appear under the new heading. "Show more tutors" works. | Not run |
| M-25 | Compare | Add 3 tutors, remove one, clear all; open /compare with an unpublished id saved from before | Table updates; an unpublished tutor is silently skipped; the clear button empties the list. | Not run |
| M-26 | RequirementBuilder (FG-033) | Finish the wizard, press Start again, change an answer and finish again | "Finding matches…" shows, not the old results; "Show more tutors" appears only when more pages exist. | Not run |
| M-27 | Saved list (FG-038) | Parent dashboard, Saved tab, unsave a tutor | The tutor disappears at once; the others stay. | Not run |
| M-28 | Accessibility spot checks (FG-036, FG-037) | Screen reader or DOM inspector: required fields expose `aria-required`; with the mobile filter drawer open, the two experience groups have different radio names | Not run |
| M-29 | Role navigation | As M-09, plus: signed-in tutor/admin has no heart in the navbar; anonymous heart leads to login and returns to the Saved tab afterwards | Not run |

## 5. Third-pass read-only reviews (not tests)

| ID | Scope | Actual result | Status |
|---|---|---|---|
| R-06 | Hook order in `TutorDashboard`, `ParentDashboard`, `AdminDashboard`, `EnquiryThreadDrawer`, `FilterPanel`, `MatchPanel` (new `useId`, `useState`, `useRef` calls) | Every hook call precedes the first early return. | Review only |
| R-07 | Imports and names used by the account-3 changes (`PAGE_SIZE_MAX`, `PAGE_SIZE_DEFAULT`, `usePagedQuery`, `ConfirmDialog`, `UnsavedProvider`, `useReportUnsaved`, `QueryResult`, `RunAction`) | All are exported where they are imported from. | Review only |
| R-08 | `Dialog` stack | Only the newest dialog handles Escape/Tab; the shared body-scroll lock is released when the last one closes; the effect depends on `open` only. A confirmation opened from a drawer renders above it (later portal). | Review only |
| R-09 | `usePagedQuery` | De-duplicates by id; a page that adds nothing ends the list; a failed page keeps the rows and allows retry; extra pages are dropped when the first page reloads. A loadMore during a first-page reload is now ignored (FG-031). | Review only |
| R-10 | Duplicate requests | No duplicate request source found beyond the ones fixed: `ConfirmDialog` and `ReasonDialog` disable their buttons while busy, the drawer has the single in-flight guard, `useReferenceData` shares one request per API instance. Residual: `CompareTrayBar` refetches compared profiles on each route where it mounts (FG-041). | Review only |

## 6. Fourth-pass read-only reviews (not tests)

Status for every row: **Code review only**. None of this was compiled or run.

| ID | Scope | Actual result | Status |
|---|---|---|---|
| R-11 | `AdminDashboard` status filter (FG-007) | `draft` is not offered; `AdminQueueQuery.status` exists; the demo adapter filters on `profile_status` and the HTTP call sends `status`. Decision buttons render only on `pending_review` rows; other statuses show a read-only note. Tab count and overview figure show only for `pending_review`. Changing the filter resets paging (`usePagedQuery` deps `[queueStatus]`). | Code review only |
| R-12 | `TutorProfile.tsx` (FG-026, FG-027) | File is complete (starts with imports, ends with the Similar tutors section and the drawer; no truncated string or JSX found). All imports exist (`misc.tsx` exports `Avatar`, `DemoNote`, `EmptyState`, `Rating`, `Stars`, `StatusPill`, `Tabs`, `VerifiedBadge`). Empty review text now depends on `count`; a null average shows a dash; the failed-students retry shows only for parents. The rating bars use the loaded reviews (at most 10) while the average and count are the tutor's totals; the page says "showing the latest N". | Code review only |
| R-13 | Error classification (FG-014) | `kindFromStatus`: 429 gives `rate_limited`, 408 gives `network`, other 5xx give `server`. `GENERIC` covers every `ApiErrorKind`. `useApiQuery`, `useAction`, `Auth.tsx` and `AuthProvider` do not enumerate kinds, so the new kind falls through to `GENERIC`. `TutorSignupForm` and `ParentDashboard` read `errorKind` but were not re-read this pass; `tsc` will catch a missing `Record` entry. `http.ts` timeout during the body read gives `network`; a malformed body on a failed status is ignored and the status decides; a malformed body on success gives `server`. | Code review only |
| R-14 | `RequireRole` suspended notice (FG-028) | `SessionUser.account_status` exists (`'active' \| 'suspended'`). Order of checks: loading, session error, anonymous (redirect to /login with the return path), wrong role ("not available" screen), then the suspended notice above the page. Demo mode never reaches it. A suspended user of the wrong role sees the wrong-role screen, not the notice. | Code review only |
| R-15 | `EnquiryThreadDrawer` (FG-039) | `requestClose` ignores close while a request runs and prompts only when the message box or the open cancellation reason has text. The reason is cleared after a successful request and ignored when the form is closed (`Back` keeps the text in state, which is shown again when reopened and is never sent from a hidden form). The loading state and the loaded state are different `Dialog` instances: the first unmounts before the second mounts, so the body-scroll lock and focus restore stay consistent. | Code review only |
| R-16 | `Dialog` focus trap (FG-040) | Fixed this pass: Tab now redirects whenever focus is not on an enabled control in the dialog (body, or a just-disabled button), and disabled inputs, selects and textareas are excluded from the focus list. Only the newest dialog handles Escape and Tab, so a `ConfirmDialog` over the drawer keeps focus inside the confirmation; closing it restores focus to the control that opened it. A dialog with no enabled control other than Close still has Close. | Code review only |

## 7. Commands for the owner (PowerShell, project root `S:\Projects\TutorLink\tutorlink\frontend`)

The scripts in `package.json` are `dev`, `build` (`tsc --noEmit && vite build`), `typecheck` (`tsc --noEmit`) and `preview`. There is no test or lint script. Run these in order and stop at the first failure.

```powershell
cd S:\Projects\TutorLink\tutorlink\frontend

# A. TypeScript
npm run typecheck

# B. Demo production build
npm run build

# C. API-mode production build (temporary variables, removed afterwards)
$env:VITE_DATA_MODE='api'; $env:VITE_API_BASE_URL='http://localhost:8000'; npm run build; Remove-Item Env:VITE_DATA_MODE, Env:VITE_API_BASE_URL

# D1. Test runner discovery (expected: nothing found)
Select-String -Path package.json -Pattern 'vitest|jest|playwright|cypress|"test"'
Get-ChildItem -Recurse src -Include *.test.*,*.spec.* | Select-Object FullName

# D2. console.* and dangerouslySetInnerHTML (not yet searched by any session)
Get-ChildItem -Recurse src -Include *.ts,*.tsx | Select-String -Pattern 'console\.|dangerouslySetInnerHTML'

# D3. Changed files (read-only; works only if this folder is already a git repository)
if (Test-Path .git) { git status --short; git diff --stat }

# D4. Edited files end cleanly (each should end with a closing brace or the last export)
'src\components\ui\Dialog.tsx','src\pages\TutorProfile.tsx','src\pages\dashboard\AdminDashboard.tsx','src\auth\RequireRole.tsx','src\components\enquiry\EnquiryThreadDrawer.tsx','src\api\errors.ts','src\api\http.ts' | ForEach-Object { "--- $_"; Get-Content $_ -Tail 3 }

# D5. Demo data must not be in the API bundle (FG-015): use any tutor name from src\db\seed.ts, after command C and before running B again
Select-String -Path dist\assets\*.js -Pattern '<a sample tutor name from seed.ts>' -List
```

Command C leaves an API-mode `dist` folder; run D5 straight after it, then run B again if you want a demo `dist`.

**Expected output.** A and B finish with no `error TS` lines; B ends with `built in …s`. C finishes the same way. D1 finds nothing. D2 should list only calls that are intentional (none were seen in the files read). D3 lists the files edited in accounts 3 and 4 and this pass. D4 shows complete endings. D5 prints nothing.

**If a command fails, send back:** the command letter, the full error text with file names and line numbers (for `tsc`, every `error TS` line), and for D2 and D3 the full output.

| ID | Command | Status |
|---|---|---|
| T-01R | A. `npm run typecheck` | **Passed (user executed, 2026-10-31, after all account-4 and fourth-pass edits including the `Dialog.tsx` change).** No `error TS` output. |
| T-02R | B. `npm run build` | **Passed (user executed, same run).** 1655 modules, built in 3.30 s; demo chunks `DemoStoreProvider`, `DemoIndicator`, `DemoApiProvider`, `store` emitted. |
| T-03R | C. API-mode build, plus D5 | **Build: Passed (user executed, run twice).** 1655 modules, main chunk 438.07 kB (129.68 kB gzip), built in 3.23 s and 3.48 s. **Bundle search: Passed (user executed).** `Seed: unknown` (a string from `seed.ts`) is not in the entry chunk `index-Cy8A-SnB.js`; it is in the lazy chunk `store-ClbuVUUR.js` (the search found it there, which shows the pattern works). The lazy chunk is emitted in API mode but must not be requested at run time: still needs the Network-tab check in M-08. |
| T-04 | D1. Test runner discovery | **Passed (user executed).** No match in `package.json` for a runner or test script, and no `*.test.*` or `*.spec.*` files under `src`. Confirms FG-017. |
| T-06 | D2. `console.*` and `dangerouslySetInnerHTML` search | **Passed (user executed).** No matches anywhere under `src` (`.ts` and `.tsx`). |
| T-07 | D3 and D4. Diffs and file endings | **D3: no output, inconclusive.** It prints nothing both when the folder is not a git repository and when nothing has changed; run `Test-Path .git` to tell which. **D4: not run**, now low value because typecheck and both builds pass. |

## 8. Fourth-pass manual checks (browser)

Status for every row: **Needs browser verification**. Run after A and B pass, demo mode first (`npm run dev`).

| ID | Covers | Procedure | Expected |
|---|---|---|---|
| M-30 | FG-007 | Admin console, Profile reviews: switch the filter through Pending review, Changes requested, Rejected, Published | Each list loads. Only Pending review rows have Approve, Request changes, Reject. The other lists show the status pill and a read-only note. The tab count and the overview figure show a number only for Pending review. |
| M-31 | FG-007 | Admin, Pending review: reject a profile, then switch to Rejected | The profile appears there. No Draft option exists. |
| M-32 | FG-027 | Open a published tutor with no reviews, and one with reviews (demo data) | "No reviews yet" only when the count is 0; otherwise the average, bars and the list. A tutor whose reviews are all hidden shows the "recorded, but none can be shown" text. |
| M-33 | FG-026 | API mode with a parent session and the backend returning an error for the students call | An alert with the error text and "Try again" replaces the match panel; Try again reloads it. |
| M-34 | FG-028 | API mode, a session with `account_status` suspended | The matching dashboard opens with a notice at the top. Wrong-role pages show the wrong-role screen only. |
| M-35 | FG-014 | API mode with a stub or proxy returning 429, 408 and 504 for a dashboard call | 429: "Too many requests…" text. 408: connection text. 504: "Something went wrong on our side" text. Try again works in all three. |
| M-36 | FG-039 | Open an enquiry drawer, type a message, press Escape or click the backdrop | A confirmation appears; Cancel keeps the drawer and the text; OK closes it. With an empty box it closes at once. With the cancellation form open and a reason typed, the same prompt appears. |
| M-37 | FG-040 | Drawer, Decline: press Confirm and, while the request runs, press Tab and Shift+Tab (throttle the network in dev tools to slow it down) | Focus never leaves the confirmation dialog or lands in the page behind it. Escape does nothing until the request ends. |
| M-38 | FG-040 | Admin, Reject a profile with a reason: press Confirm, then Tab quickly | Same as M-37 for the reason dialog. |
| M-39 | Nested dialogs | Login page, Forgot password; then the drawer with Decline open | Escape closes only the top dialog. Focus returns to the control that opened each dialog. |

## 9. Fifth pass (account 5): reviews, new tests, commands, manual checks

### 9.1 Read-only reviews (not tests)

Status for every row: **Code review only**. Nothing was compiled or run.

| ID | Scope | Actual result | Status |
|---|---|---|---|
| R-17 | `profileCache.ts` | Logic is correct: one promise per id, 60 s lifetime, failures removed before the rejection reaches the caller, `not_found` kept as `null`, per-API-instance `WeakMap`, fresh cache on a new version. Defect: **it was not used by any file** (FG-041 not actually implemented). Fixed: used by `useProfilesFor` (`useTutorSearch.ts`) and `useTutorProfiles.ts`. Added a 50-entry cap. | Code review only |
| R-18 | Cache and `useApiQuery` interaction | `useApiQuery` reloads on `version`, `refetch`, `enabled`, key; "Try again" reaches the server because errors are never cached. Not covered by the cache by design: `TutorProfile` (always fresh). Residual: up to 60 s of stale data on Compare or Saved after a profile changes. No CSP, storage, Cache API or service worker is involved. | Code review only |
| R-19 | `photoUrl.ts` | Correct. Defect: **not used anywhere**; `ProfileForm` had its own looser `http(s)` check. Fixed: `ProfileForm` calls `photoUrlProblem` for a changed address only. | Code review only |
| R-20 | `Saved.tsx` | Imports and props match their sources. States: empty, error (retry), first load (skeleton), loaded, "N no longer available" (shown only when the status is `ready`). Defect: **no route and no link**, so the page was unreachable. Fixed: route `saved` in `App.tsx`, heart in `Navbar.tsx` opens `/saved` for everyone. Anonymous, parent, tutor and admin all see this browser's list. | Code review only |
| R-21 | Enquiry drawer discard prompt | Close is ignored while a request runs; a prompt appears when the message box or an open cancellation reason has text. Replaced the native `window.confirm` with a `ConfirmDialog` (the dialog stack lets only the newest dialog handle Escape and Tab). Review-form text is not covered (accepted). | Code review only |
| R-22 | `vitest.config.ts`, `errors.test.ts`, `package.json` | Config is valid and isolated from the React and Tailwind plugins. Every expectation in `errors.test.ts` matches `errors.ts`. Defect: `vitest` was not in `package.json` and no test script existed, so the test file (inside `tsc`'s `src` include) would break `npm run typecheck`. Fixed: scripts `test` and `test:watch` added; the dependency must be installed (9.3). | Code review only |

### 9.2 Test files (owner-run 2026-10-31: all pass)

All use Vitest only, node environment, no browser and no React rendering. Test count is approximate and unverified.

| File | Covers | Status |
|---|---|---|
| `src/api/errors.test.ts` (from account 4, reviewed) | HTTP status to kind, malformed or missing response bodies, envelope parsing, user-facing text, no leaking of server or network details, field errors | **Pass** (23 tests, owner-run) |
| `src/data/profileCache.test.ts` (new) | Concurrent requests share one call; repeat within the lifetime hits the cache and at the limit asks again (fake timers); failures and network errors are not kept; `not_found` becomes `null` and is kept; new version resets; separate API instances; 50-entry cap | **Pass** (9 tests, owner-run) |
| `src/lib/photoUrl.test.ts` (new) | Empty and whitespace accepted; https accepted; http, ftp, javascript:, data:, file: rejected; relative and protocol-relative rejected; spaces and tabs; username and password; length limit | **Pass** (19 tests, owner-run) |
| `src/state/ClientState.test.ts` (new) | Saved and compare list migration (numbers to string ids, duplicates, invalid entries, very large string ids, idempotence); search-preference migration. Replaces the `../api` barrel with the real `ids` module through `vi.mock` so the HTTP client is not built. This is the least certain of the four files because it imports a `.tsx` module. | **Pass** (9 tests, owner-run; the `vi.mock` approach worked) |

Not covered by automated tests (needs React rendering or a browser, so a testing library or Playwright, deliberately not added): the `Saved` page, the hooks, the drawer discard prompt, the dialog focus trap.

### 9.3 Commands for the owner (PowerShell, from the `frontend` folder; executed 2026-10-31, results in 9.2 and section 10)

Scripts that exist in `package.json` now: `dev`, `build` (`tsc --noEmit && vite build`), `typecheck`, `test` (`vitest run`), `test:watch` (`vitest`), `preview`. No coverage script exists and none is configured.

```powershell
cd S:\Projects\TutorLink\tutorlink\frontend

# 0. Is vitest already installed? (expected: empty, or an error saying it is missing)
node --version
npm ls vitest

# 1. Install the one missing dev dependency (exact version, matches the project's pinning; updates package.json and package-lock.json)
npm install --save-dev --save-exact vitest@3.2.4

# 2. TypeScript (must run after step 1, because the test files import 'vitest')
npm run typecheck

# 3. Unit tests
npm run test

# 4. Demo production build
npm run build

# 5. API-mode production build (temporary variables, removed afterwards)
$env:VITE_DATA_MODE='api'; $env:VITE_API_BASE_URL='http://localhost:8000'; npm run build; Remove-Item Env:VITE_DATA_MODE, Env:VITE_API_BASE_URL

# 6. Demo data must not be in the API bundle (use a tutor name from src\db\seed.ts)
Select-String -Path dist\assets\*.js -Pattern '<a sample tutor name from seed.ts>' -List
```

Optional coverage (not configured; this is a one-off command, not a script): `npm install --save-dev --save-exact @vitest/coverage-v8@3.2.4` then `npx vitest run --coverage`. Skip it unless coverage numbers are wanted.

If step 1 reports a peer-dependency or Node-version error, send back the full text. If step 2 fails, send every `error TS` line. If step 3 fails, send the full failure output (the test names and the diff). Likely trouble spots: `ClientState.test.ts` (`vi.mock` of the `../api` barrel) and `profileCache.test.ts` (fake timers).

| ID | Command | Status |
|---|---|---|
| T-08 | Steps 1 and 2: install `vitest`, then `npm run typecheck` | **Pass** (owner-run 2026-10-31: install succeeded, no `error TS` output) |
| T-09 | Step 3: `npm run test` | **Pass** (owner-run 2026-10-31: 4 files, 60 tests, 1.58 s) |
| T-10 | Steps 4 and 5: demo and API builds after the fifth-pass edits | **Pass** as recorded in section 10 (Vite 6.4.5, 1658 modules, both modes). |

Files changed in the fifth pass (watch these for type errors): `src/data/useTutorSearch.ts`, `src/data/useTutorProfiles.ts`, `src/data/profileCache.ts`, `src/app/App.tsx`, `src/components/layout/Navbar.tsx`, `src/components/enquiry/EnquiryThreadDrawer.tsx`, `src/components/tutor/TutorEditors.tsx`, `package.json`, plus the three new test files.

### 9.4 Manual checks (browser) for the fifth pass

Status for every row: **Not run**. Demo mode first (`npm run dev`).

| ID | Covers | Procedure | Expected |
|---|---|---|---|
| M-40 | FG-025 | Signed out: save two tutors, click the heart in the navbar | `/saved` opens with both tutors and the note that the list is kept in this browser. Unsaving one removes it at once. Unsaving the last shows "No saved tutors yet". |
| M-41 | FG-025 | API mode, signed in as tutor and as admin (backend or stub) | The heart is shown and opens `/saved`; no "not available for your account" screen. |
| M-42 | FG-025, FG-041 | Parent dashboard Saved tab and `/saved` | Same tutors on both. |
| M-43 | FG-041 | Add 2 tutors to Compare, then move between Home, Find tutors and Tutor profile with the dev tools Network tab open | The tray requests each profile once, then not again for 60 seconds. `/compare` shows the same tutors without new profile requests inside that time. After 60 seconds a visit asks again. |
| M-44 | FG-041 | API mode, backend or stub returning an error for one profile | The Compare page and tray show the error with Try again; Try again sends a new request (the error was not cached). A tutor that is no longer public is skipped. |
| M-45 | FG-041 | Demo mode: change demo data (for example reset demo data) while a tutor is in Compare | The tray and Compare page reload from the new data (the demo version resets the cache). |
| M-46 | FG-039 | Open an enquiry drawer, type a message, press Escape, click the backdrop and click the X | A "Discard unsent text?" dialog appears each time. Cancel keeps the drawer and the text. "Discard and close" closes both. With an empty box the drawer closes at once. |
| M-47 | FG-010 | Tutor profile form: enter `http://x.com/a.jpg`, `https://x.com/a b.jpg`, `javascript:alert(1)`, a 600-character https address, then a valid https address | Each invalid one shows its own message and sends no request; the valid one saves. Saving other fields with an unchanged older photo address is not blocked. |
| M-48 | FG-042 | Block images.unsplash.com in the dev tools and open Home | The branded panel replaces the hero photo; nothing else breaks. |

## 10. Dependency security remediation (2026-10-31)

### Baseline

Before changes, `npm audit` reported **8 vulnerabilities: 2 critical, 4 high, 2 moderate**.
`npm audit --omit=dev` reported **3 high** vulnerabilities in the React Router dependency chain.
Installed versions were `react-router-dom` 6.28.0 / `react-router` 6.28.0 /
`@remix-run/router` 1.21.0; Vite 6.0.3 / esbuild 0.24.2; Vitest 3.2.4 /
`@vitest/mocker` 3.2.4 / tinypool 1.1.1.

### Changes

| Package | Before | After | Notes |
|---|---:|---:|---|
| `react-router-dom` | 6.28.0 | 6.30.6 | Same React Router v6 major; routes and APIs were not migrated. |
| `react-router` | 6.28.0 | 6.30.6 | Transitive, stays in lockstep with `react-router-dom`. |
| `@remix-run/router` | 1.21.0 | 1.23.4 | Transitive patched resolution. |
| `vite` | 6.0.3 | 6.4.5 | Same Vite v6 major. |
| `esbuild` | 0.24.2 | 0.25.12 | Transitive patched resolution. |
| `vitest` | 3.2.4 | 3.2.7 | Same Vitest v3 major. |
| `@vitest/mocker` | 3.2.4 | 3.2.7 | Transitive; latest audit still flags this range. |
| `tinypool` | 1.1.1 | 1.1.1 | Vitest v3 dependency; latest audit still flags this version. |

`npm install --ignore-scripts` updated the manifest and lockfile without running package install
scripts. It emitted a Windows `EPERM` cleanup warning for a locked esbuild executable, but completed;
subsequent npm tree checks, tests and builds succeeded.

### Final audits and remaining risks

- `npm audit`: **5 vulnerabilities (3 moderate, 2 critical)**.
- `npm audit --omit=dev`: **2 moderate**, both in `react-router`.
- The original React Router high advisories and `@remix-run/router` findings no longer appear;
  the upgraded `@remix-run/router` 1.23.4 is not flagged.
- Vite's vulnerable esbuild finding no longer appears at esbuild 0.25.12.
- Remaining production finding: React Router open-redirect and SSR hydration advisories affect the
  installed v6 line; npm identifies `react-router-dom@7.18.5` as the fix. This is a major-version
  migration, so v7 was not installed. This app uses client-side `BrowserRouter`, not React Router
  SSR hydration; this limits exposure to the SSR-specific advisory but does not clear the audit.
- Remaining development findings: `@vitest/mocker` moderate advisories and `tinypool` critical
  advisories. npm proposes Vitest 5.0.5, a major upgrade. No unverified override was applied.
- No production high or critical findings remain. The remaining risk is explicitly open pending
  approval and compatibility testing for React Router v7 and Vitest v5.

### Validation

| Check | Result |
|---|---|
| `npm run typecheck` | Pass |
| `npm run test` | Pass — 4 files, 60 tests |
| Demo `npm run build` | Pass — Vite 6.4.5, 1658 modules |
| API-mode `npm run build` | Pass — Vite 6.4.5, 1658 modules |
| `npm ls` | Pass — no invalid or incompatible dependency tree reported |
| Final `npm audit` | 5 remaining vulnerabilities as listed above |
| Final `npm audit --omit=dev` | 2 moderate React Router findings |

Audit remediation did not edit application source, tests, Vite configuration, the backend, or the
database. React Router runtime navigation was not separately browser-tested in this pass.
