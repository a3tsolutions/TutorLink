# Neon deployment and migration runbook

This runbook now records the completed Neon database deployment as well as the original restore procedure. **Do not rerun
the initial restore, grants, TEMP revoke, or migrations against the existing `production` branch.** Use the `testing` branch
for experiments and future rehearsals. Never put credentials or connection strings in this document.

## Current deployment status (3 Dec 2026)

| Area | Confirmed state |
| --- | --- |
| Neon project | `tutorlink` (`lingering-lab-63885634`), AWS Asia Pacific 1 (Singapore). |
| Production target | Branch `production`, database `neondb`, PostgreSQL 18.7. |
| Database restore | Completed 2 Dec 2026 from the final deployment archive listed below, with application objects owned by `tutorlink_owner`. |
| Database roles and grants | Five TutorLink roles exist; the reviewed Neon grants script completed and the documented `PUBLIC TEMPORARY` revoke was applied. |
| Read-only verification | The canonical verifier stopped on Neon/platform and sequence-state assumptions. A temporary read-only compatibility-adjusted run passed all checks; the canonical verifier file was not changed by that run. See “Verifier compatibility note”. |
| FastAPI connection | Both `tutorlink_api` and `tutorlink_public_api` connected to `neondb`; health and two reference-data endpoints returned HTTP 200 using the existing Psycopg pools. |
| Neon CLI | Existing project/production branch initialized for PostgreSQL only; `neon deploy` reported no branch-policy changes. The schema came from the PostgreSQL archive, not from a generated Neon schema or an independent migration. |
| Friend testing branch | Child branch `testing` was created 2 Dec 2026 from `production` with data and schema. It is set to expire 9 Dec 2026. Test-role passwords were reset on this branch; do not share its `neondb_owner` connection. |
| Application hosting | Not deployed here. A hosted FastAPI backend and frontend still need their own environment configuration. |
| Trial-scheduling feature | Migration 008 is included in the local source database and final deployment archive. |
| Dispute management | Migration 009 and application changes are authored in the repository but are NOT applied to Neon or any local database. Rehearse only on an isolated Neon testing branch first; production remains unchanged pending separate rollout approval. |

The final deployment archive used was
`%LOCALAPPDATA%\TutorLinkBackups\tutorlink_db_final_deployment_20261202_004649.dump` (178,436 bytes), SHA-256
`A1106CAC98B295438D4277C7FFD898D63F4EBF891897ACF606DAC2BEB1EC6B79`. Keep it outside Git and do not overwrite it.

### Current repository and product gaps

- Canonical migration files currently number 001, 002, 004–009. Migration 003 is absent/noncanonical; do not apply it. Migration 009 is new and un-applied.
- Migration 008 adds a proposed/confirmed schedule and a separate outcome proposal/final state while retaining the one-row-per-enquiry model.
- Migration 009 adds durable dispute cases, participant responses, evidence references, one appeal and append-only admin decisions. It retains the legacy interaction dispute flag only as a review-gate compatibility field.
- The agreed outcome policy is a two-party confirmation loop: the first report stays provisional; the other participant confirms it or replaces it with a counterproposal. A counterproposal stays provisional until the prior reporter confirms it or proposes another value. Only matching confirmation records a final outcome. Final outcomes are terminal; changing one needs a separate product decision. Reviews require finalized `Completed`.
- The backend/admin dashboard counts distinct parent–tutor pairs with any recorded trial date. Interaction DELETE is revoked from the backend role to preserve that evidence.
- These source changes and the verifier/grants updates are not applied to the deployed Neon database. The testing branch must be recreated or refreshed from the current production state before a migration rehearsal if its 7-day expiry has passed.

### Verifier compatibility note

The canonical `database/tests/neon_post_restore_verification.sql` currently assumes that PostgreSQL-generated range constructor
functions are owned by the database owner, while Neon reports its platform owner (`cloud_admin`). Its identity check also uses
`pg_sequences.last_value`, which is NULL for restored sequences set with `setval(..., false)` even when the sequence relation's
`last_value`/`is_called` state is correctly ahead of table data. The unmodified verifier therefore reported these false failures
on this Neon deployment. A temporary, read-only compatibility-adjusted copy checked those platform-owned functions and direct
sequence state and passed all checks; no canonical file was edited during that run. Correct this verifier separately before
using its unmodified output as a future release gate.

## Historical initial-deployment procedure

The detailed sections below preserve how the initial deployment was prepared. Their original `PENDING` labels are historical;
the production restore is complete. Do not rerun those steps on `production`. For a future schema change, branch from the current
production state, verify that branch's identity and isolation, apply only the reviewed migration there, and keep production
unchanged until a separate cutover is explicitly approved.

## Compatibility decisions

- The production database was confirmed on PostgreSQL 18.7. Confirm the version again for any future branch/target; the dump
  was produced by PostgreSQL 18 tools and contains syntax (for example `SET transaction_timeout`) older servers reject.
- **Direct endpoint** (hostname without `-pooler`): dump/restore, role creation, the grants script, the TEMP revoke and the
  verifier. They need session state (`SET ROLE`, one read-only transaction) and DDL. **Pooled endpoint** (hostname with
  `-pooler`, transaction-mode PgBouncer): only the running API as `tutorlink_api`. The two are not interchangeable.
- The API pool is per process. Set `DATABASE_POOL_MAX_SIZE` with the total process/worker count in mind; the maximum possible
  client connections is `pool_max_size x API_processes`.
- The backend disables Psycopg automatic prepared statements for transaction poolers. Do not enable them unless the pooler
  support is verified.
- Do not use the Neon project owner/admin role as `DATABASE_URL`. Startup checks reject superusers, roles with
  role/database creation or replication privileges, `BYPASSRLS`, and membership in Neon's `neon_superuser`.

## Windows PowerShell conventions

```powershell
$PgBin = "C:\Program Files\PostgreSQL\18\bin"
& "$PgBin\pg_dump.exe" --version
& "$PgBin\pg_restore.exe" --version
& "$PgBin\psql.exe" --version        # all three must report 18.x
```

Never type or paste a URL or password into chat, a file or the shell history. Enter each connection string through a hidden
prompt that sets a variable for the current PowerShell session only:

```powershell
function Read-SecretUrl([string]$Prompt) {
  $s = Read-Host -Prompt $Prompt -AsSecureString
  $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
  try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
}
$env:LOCAL_DATABASE_URL = Read-SecretUrl "Local database URL (hidden)"
$env:NEON_DIRECT_URL    = Read-SecretUrl "Neon DIRECT URL of the project owner role (hidden)"
```

`--dbname=$env:...` places the URL in the child process's command line, visible to other local processes; run these steps
on a trusted machine and close the session afterwards (`Remove-Item Env:LOCAL_DATABASE_URL, Env:NEON_DIRECT_URL`). Run from
the repository root so the `database\...` paths resolve.

## 1. Final deployment dump (completed 2 Dec 2026; retained as a reference procedure)

The archive at the path and checksum in “Current deployment status” was created and used for the initial restore. Do not
overwrite it. The following commands document how a future separately approved deployment archive should be produced; they
are not a pending step for the existing production branch.

1. Record the local PostgreSQL version, database name, extension versions, size and row counts for the tables in
   `db_descibe.txt`. Confirm the source is `tutorlink_db`. Pause local writes for the final dump.
2. Write the dump to an **absolute path outside the repository** in an existing, access-restricted directory, under a new
   name; the guard refuses to overwrite anything.

   ```powershell
   $DumpDir  = "C:\SecureBackups\TutorLink"        # example: existing, access-restricted, NOT inside S:\Projects\TutorLink\tutorlink
   $DumpFile = Join-Path $DumpDir ("tutorlink_db_deploy_{0}.dump" -f (Get-Date -Format "yyyyMMdd_HHmmss"))
   if (-not (Test-Path -LiteralPath $DumpDir -PathType Container)) { throw "Dump directory does not exist" }
   if (Test-Path -LiteralPath $DumpFile) { throw "Refusing to overwrite an existing file" }
   & "$PgBin\pg_dump.exe" --format=custom --no-owner --no-acl --file=$DumpFile --dbname=$env:LOCAL_DATABASE_URL
   ```

   `--no-owner --no-acl` is intentional: ownership and permissions are rebuilt explicitly on Neon. It also means the local
   TEMPORARY revoke (a database-level ACL) is **not** carried into the dump; section 5 applies it on Neon.
3. List and inspect the dump (no database connection needed) and record its checksum:

   ```powershell
   & "$PgBin\pg_restore.exe" --list $DumpFile                    # verify against the matching migration set and catalog verifier
   & "$PgBin\pg_restore.exe" --schema-only --file="$DumpDir\inspect_schema.sql" $DumpFile
   Select-String -LiteralPath "$DumpDir\inspect_schema.sql" -Pattern "pg_temp" | Measure-Object   # the 7 SECURITY DEFINER functions should show it
   Select-String -LiteralPath "$DumpDir\inspect_schema.sql" -Pattern "An active admin is required"  # migration 001 body present
   (Get-FileHash -Algorithm SHA256 -LiteralPath $DumpFile).Hash
   ```

   These are quick pre-checks only; the verifier (section 6) is the authority.
4. Keep the recovery backup untouched and keep an independent copy of the source. The dump contains private application
   data: never put it in the repository, a ticket or a transcript.

## 2. Prepare a clean Neon target (completed for the initial deployment; reference only)

Create a **non-production rehearsal branch** with an empty database (no application data) and confirm its PostgreSQL major
version. Copy the direct and pooled strings separately. Require TLS (`sslmode=require`).

Connect to the empty target through the direct endpoint as the project owner and create the roles. Stop if any of these
names already exist; inspect their attributes and memberships instead of altering them blindly.

```sql
CREATE ROLE tutorlink_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE tutorlink_backend NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE tutorlink_public_reader NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE tutorlink_api LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE tutorlink_public_api LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT tutorlink_owner TO <neon_project_owner_role>;
GRANT CONNECT, CREATE ON DATABASE <target_database> TO tutorlink_owner;
GRANT USAGE, CREATE ON SCHEMA public TO tutorlink_owner;
GRANT USAGE ON SCHEMA public TO tutorlink_backend, tutorlink_public_reader;
GRANT CONNECT ON DATABASE <target_database> TO tutorlink_api;
GRANT tutorlink_backend TO tutorlink_api;
GRANT CONNECT ON DATABASE <target_database> TO tutorlink_public_api;
GRANT tutorlink_public_reader TO tutorlink_public_api;
```

Role architecture: `tutorlink_owner` owns restored objects and the SECURITY DEFINER functions;
`tutorlink_backend` and `tutorlink_public_reader` are NOLOGIN permission groups. `tutorlink_api` inherits only
`tutorlink_backend`; `tutorlink_public_api` inherits only `tutorlink_public_reader`. Keep their connection strings separate:
`DATABASE_URL` for the application pool, `PUBLIC_DATABASE_URL` for public reads. Never grant either login the other group,
owner, or an administrative role. Keep `tutorlink_owner` membership limited to the project owner.

`tutorlink_owner` is deliberately **not** made the database owner and is not a member of the database owner role. The two
schema `USAGE` grants must be run by the project owner (the database owner owns schema `public`); the grants script stops
with an error if they are missing. `btree_gist` is created by the restore as `tutorlink_owner`, which relies on that
extension being installable by a non-superuser with `CREATE` on the database. Confirm this at rehearsal time.

Set both login passwords with `psql`'s interactive `\password tutorlink_api` and `\password tutorlink_public_api`; never place them in a file or history.

**No role switching.** Private/application requests use `tutorlink_api`; public discovery and reference-data reads use a
separate pool authenticated as `tutorlink_public_api`.

## 3. Restore, then verify object ownership (completed for the initial deployment; reference only)

Restore only into the empty target. `--role=tutorlink_owner` makes `tutorlink_owner` own everything the restore creates,
including the SECURITY DEFINER functions. Never add `--clean`. The roles of section 2 must exist first, and the connecting
project owner must be able to `SET ROLE tutorlink_owner` (granted above).

```powershell
& "$PgBin\pg_restore.exe" --exit-on-error --no-owner --no-acl --role=tutorlink_owner `
    --dbname=$env:NEON_DIRECT_URL $DumpFile
```

**Do not rerun migrations 001, 002 or 004–008 after restoring the approved final deployment archive.** That archive contains their effects. Migration 009 is a separate, un-applied feature migration: rehearse it on a new isolated Neon branch and run the dispute verification and end-to-end API checks before scheduling any production rollout. Do not use this runbook to apply it to `production`.

Verify ownership (read-only). This is the manual equivalent of the verifier's ownership section: every relation, sequence and
function in `public`, plus the two range types, must be owned by `tutorlink_owner`. Extension-managed objects (`btree_gist`)
are excluded, exactly as in the verifier and the grants script. Expect zero rows; any row is an application or unexpected
object that is not owned by `tutorlink_owner`, which blocks the next step:

```sql
SELECT 'relation' AS kind, c.relname::text AS name, pg_get_userbyid(c.relowner) AS owner
  FROM pg_class c
 WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r','p','v','m','S','f')
   AND pg_get_userbyid(c.relowner) <> 'tutorlink_owner'
   AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')
UNION ALL
SELECT 'function', p.oid::regprocedure::text, pg_get_userbyid(p.proowner)
  FROM pg_proc p
 WHERE p.pronamespace = 'public'::regnamespace AND pg_get_userbyid(p.proowner) <> 'tutorlink_owner'
   AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
UNION ALL
SELECT 'type', t.typname::text, pg_get_userbyid(t.typowner)
  FROM pg_type t
 WHERE t.typnamespace = 'public'::regnamespace AND t.typname IN ('timerange','timemultirange')
   AND pg_get_userbyid(t.typowner) <> 'tutorlink_owner';
```

The grants script checks the application relations and restricted functions it grants on (it deliberately ignores extension-managed, helper and platform objects it never touches); the verifier checks all application relations, sequences, explicit functions and the two range types.
The five PostgreSQL-generated range constructor functions are checked against the database owner. If anything else is not
owned by `tutorlink_owner`, discard the
rehearsal branch and repeat from section 2; do not patch ownership by hand.

## 4. Apply the explicit ACLs (completed for the initial deployment; reference only)

`database/neon_roles_and_grants.sql` runs as `tutorlink_owner` against the **Neon** target after restore. For local rehearsal,
run it only against a separate disposable schema-only copy; never against the local source or restore-test databases. It stops
unless: the role is `tutorlink_owner`, all five roles exist, `tutorlink_api` is a member of
`tutorlink_backend`, `tutorlink_public_api` is a member of `tutorlink_public_reader`, both schema `USAGE` grants exist, and
the expected relations and 19 restricted functions it grants on exist and are owned by `tutorlink_owner`. It then
issues explicit grants only: 19 restricted functions (PUBLIC revoked, EXECUTE granted to `tutorlink_backend`; four of them also
to `tutorlink_public_reader`) and table/view grants. It is repeatable, creates no default privileges, and runs in a single transaction (`BEGIN` ...
`COMMIT`) with `ON_ERROR_STOP`: any failed precondition or statement aborts and rolls back everything, so no partial ACL
remains. Do not add `--single-transaction`.

```powershell
& "$PgBin\psql.exe" --set ON_ERROR_STOP=1 --dbname=$env:NEON_DIRECT_URL --command="SET ROLE tutorlink_owner" `
    --file=database\neon_roles_and_grants.sql
```

## 4a. Migration 009 dispute-management rehearsal (not applied)

Migration 009 is an additive application/schema change and is **not in the 2 Dec 2026 deployment archive**. Do not apply it to `production` as part of this feature implementation. Rehearse only on a fresh child of `production` named for the rehearsal, after confirming the parent branch and that no dispute tables already exist. Use the direct endpoint as `tutorlink_owner`; the file is transactional and contains its own `BEGIN`/`COMMIT`, so pair it with `ON_ERROR_STOP` and do not add `--single-transaction`:

```powershell
& "$PgBin\psql.exe" --set ON_ERROR_STOP=1 --dbname=$env:NEON_REHEARSAL_DIRECT_URL --file=database\migrations\009_dispute_management.sql
```

Set `NEON_REHEARSAL_DIRECT_URL` in that shell only after copying the **direct endpoint for the disposable rehearsal branch**, not the production branch. Keep the database URL out of command text, files and shell history; use the hidden prompt pattern in the PowerShell section above.

Then run the catalog verifier read-only, connect to the rehearsal branch through the pooled application role, and exercise report creation, the other-party response, admin review/decision and appeal using dedicated test accounts. Check both API responses and durable rows; no message content or evidence belongs in notification email. If any step fails, discard the rehearsal branch and investigate. Production rollout requires a fresh backup, a separately reviewed execution window and explicit approval; do not treat this prepared script or successful local tests as approval to change production. The rollback refuses to erase non-empty dispute history and is for a disposable, empty rehearsal only.

The local dump ends with an `ALTER DEFAULT PRIVILEGES` granting broad DML on future tables to `tutorlink_backend`; it is
deliberately not reproduced (see "Future migrations: explicit grants").

## 5. Revoke TEMPORARY from PUBLIC (completed for the initial deployment; reference only)

**What and why.** PostgreSQL gives PUBLIC the TEMPORARY privilege on every database by default. The seven SECURITY DEFINER
functions now pin `search_path` to `pg_catalog, public, pg_temp`, and the application source has no dependency on temporary
tables or `pg_temp`; removing the right to create temporary tables is defence in depth against object shadowing. After the
revoke `tutorlink_api`, `tutorlink_public_api`, `tutorlink_backend` and `tutorlink_public_reader` have no effective TEMPORARY. The database owner
keeps it. `tutorlink_owner` also loses it unless it owns the database or has a direct grant; it needs none.

**Who.** A database-level ACL can be changed only by the database owner (or a member of the owner role, or a superuser).
`tutorlink_owner` is deliberately not assumed to qualify: it received only `CONNECT, CREATE` from the project owner, and
the revoke must not be run after `SET ROLE tutorlink_owner`. Find the owner first, and run the revoke as that role:

```sql
SELECT pg_get_userbyid(d.datdba) AS database_owner, current_user,
       pg_has_role(current_user, d.datdba, 'USAGE') AS can_act_as_owner
  FROM pg_database d WHERE d.datname = current_database();
```

Do not rely on an error or a warning to show whether the revoke took effect; always check the result below. The database name
is not hardcoded; the statement is built from the connected database:

```powershell
@'
SELECT format('REVOKE TEMPORARY ON DATABASE %I FROM PUBLIC', current_database()) \gexec
'@ | & "$PgBin\psql.exe" --set ON_ERROR_STOP=1 --dbname=$env:NEON_DIRECT_URL
```

**Check (read-only).** Expect `effective_temp` FALSE for the four application roles and no `PUBLIC` row in the second query:

```sql
SELECT r AS role_name, has_database_privilege(r::name, current_database(), 'TEMPORARY') AS effective_temp
  FROM unnest(ARRAY['tutorlink_api','tutorlink_public_api','tutorlink_backend','tutorlink_public_reader','tutorlink_owner']) AS r;

SELECT CASE a.grantee WHEN 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END AS grantee, a.privilege_type
  FROM pg_database d CROSS JOIN LATERAL aclexplode(coalesce(d.datacl, acldefault('d', d.datdba))) a
 WHERE d.datname = current_database() AND a.privilege_type = 'TEMPORARY';
```

The verifier (section 6) repeats these checks as `tutorlink_owner`; reading effective privileges and the ACL needs no
special role, so no separate operator query is required for verification, only for applying the revoke. To be confirmed on
Neon: that no Neon-managed role depends on PUBLIC TEMPORARY, and that a new database or branch inherits the revoke (repeat it
on every new database). A revoke does not remove a temporary schema a pooled session already created; the application
creates none.

**Never run temp-table scripts here.** `database/tests/001_admin_authorization_active_status_test.sql` uses temporary tables
or `pg_temp` functions, and so would a migration 002 shadowing test (only a proposal exists, under `database/_review/`; it is
not part of the repository's tests and has not been approved or run). Run such scripts only on a disposable scratch database
(see "Test types"), never on `tutorlink_db`, `tutorlink_restore_test_20261127` or any Neon database.

## 6. Run the read-only verification (initial deployment checked; verifier compatibility issue documented above)

Run after sections 3, 4 and 5, before the backend is configured. Direct endpoint, as `tutorlink_owner`:

```powershell
& "$PgBin\psql.exe" --set ON_ERROR_STOP=1 --dbname=$env:NEON_DIRECT_URL --command="SET ROLE tutorlink_owner" `
    --file=database\tests\neon_post_restore_verification.sql
```

The script runs in one `BEGIN READ ONLY` transaction that is rolled back: catalog reads, privilege functions and the maximum
id of each identity column only. It prints `PASS:` per section and stops at the first section that fails with
`FAIL [section]:` and every problem found in it. It checks:

- the five roles' attributes and isolated memberships; `tutorlink_api` inherits only backend permissions and
  `tutorlink_public_api` inherits only public-reader permissions; no application role can
  create objects in the database or schema;
- `btree_gist`, the `timerange` types and the availability exclusion constraint;
- 33 tables, 5 views, 54 explicit functions (19 restricted, 35 helper) and 46 triggers after migrations 005–009, correctly wired, nothing unexpected;
  the restored range types also create five constructor functions in `pg_proc` automatically (not separate dump/TOC entries);
- **migration 004:** a valid, ready, one-column unique index on `tuition_interactions(enquiry_id)`;
- **migration 002:** exactly seven SECURITY DEFINER functions, each with exactly one setting, `search_path =
  pg_catalog, public, pg_temp`, and no other SECURITY DEFINER function owned by the application or in `public`;
- **migrations 001 and 007:** `fn_require_admin()` is a SECURITY INVOKER plpgsql trigger function whose body (comments and whitespace
  ignored) equals the migration's, and the three admin triggers are enabled with the exact `pg_get_triggerdef()` text
  (BEFORE, FOR EACH ROW, expected events, no WHEN, expected argument). Migration 007 also locks the active admin row so a
  concurrent account suspension and moderation write serialize; the repository contains no suspension endpoint/service;
- ownership by `tutorlink_owner` (the five PostgreSQL-generated range constructors belong to the database owner); the table/view privilege matrix; PUBLIC holds nothing; no default privileges for
  application roles; function EXECUTE for the 19 restricted functions; identity columns and sequences;
- **TEMPORARY:** FALSE for the four application roles, no PUBLIC or direct grant, and the database owner keeps CONNECT and
  TEMPORARY.

Any `FAIL` is a stop. Correct the cause, or discard the test branch and repeat from section 2 if a future restore is wrong.
The unmodified verifier did not pass on Neon because of the two platform/sequence assumptions described above. A temporary,
read-only compatibility-adjusted run passed all sections. Do not represent that as an unmodified canonical-verifier pass.
For any future deployment, fix and review the verifier before treating its final PASS as a gate. The following comparisons were
also recorded as part of the original checklist:

- Compare source and target row counts for every application table in `db_descibe.txt`.
- Compare constraints and indexes with the source contract (the verifier checks the migration 004 index; other indexes still need manual comparison).
- Inspect tables, views, functions, triggers, indexes and constraints against the source.
- Confirm both `tutorlink_api` and `tutorlink_public_api` logins work (passwords cannot be read from the catalog; never print them).

## 7. Backend configuration and Neon application smoke tests (limited read-only smoke completed; hosting remains pending)

For the initial local smoke, the existing backend was launched with process environment values from the ignored
`backend/.env.neon`: `APP_ENV`, the **pooled** `DATABASE_URL` for `tutorlink_api`, `PUBLIC_DATABASE_URL` for
`tutorlink_public_api`, and `SESSION_SECRET`. The existing `backend/.env` was not overwritten. Verified GETs were `/health`,
`/v1/reference-data`, and `/v1/reference-data/subjects?education_level=Schooling` (HTTP 200). The broader signup/login, write
workflows, admin moderation, uploads, email delivery, and concurrent-load checklist below was not run against Neon. The hosted
backend still needs its own secret environment configured. Any future write smoke tests must use the `testing` branch, not
`production`.

Administrative (change something): sections 2, 3, 4, 5. Read-only: ownership query, TEMP checks and section 6. Application
writes: section 7.

## 8. Future application cutover (not part of the completed database restore)

The initial database restore to the `production` branch completed on 2 Dec 2026. This section applies only to a future change
that points a hosted API/frontend at Neon or replaces the deployed database state. Get explicit approval for that separate
cutover and record who approved it and when. Before a future restore, require a successful rehearsal, a new recovery backup
and checksum, a new final deployment archive generated after writes are paused, a fresh empty target, role/grant/TEMP setup,
the corrected verifier, row-count checks, hosted environment configuration, and the agreed smoke checks. Enable monitoring
before routing users to a newly deployed API.

**Rollback limitation.** Pointing the backend back at the local database is not a lossless rollback once Neon has accepted
writes: those writes exist only in Neon. Before reverting, they must be reconciled into the local database or the
decision to lose them must be recorded. Do not treat an environment-variable switch as a data-safe rollback. Keep the source
database and both backup artifacts unchanged during the rollback window.

## Rollback of database changes

Migration 001 has a function-body rollback at `database/rollbacks/001_admin_authorization_active_status_rollback.sql`. It
restores the previous (weaker) trigger rule; review that before using it, and it does not roll back data.

Migration 002 has a local-only rollback at `database/rollbacks/002_security_definer_search_path_rollback.sql`. It checks
that the seven exact functions are in the hardened state (owner `postgres`) and restores only `search_path=public`, which
reopens finding H-01. Use it only if the original configuration is known to be correct, and never on Neon (owner
`tutorlink_owner`; Neon is rebuilt from the dump instead). After it runs, the Neon verifier fails by design. It has never been
executed; it has been inspected statically only, and its runtime behaviour is untested until run on a disposable
PostgreSQL 18. A failed rehearsal is discarded by deleting the branch.

## L-04 decision: approved

`public.fn_enquiry_parties(bigint)` is SECURITY INVOKER and STABLE. Its callers are `fn_cancel_request_guard`,
`fn_interaction_guard`, `get_enquiry_thread` and the backend's direct repository call. The deployment grants script now
revokes PUBLIC EXECUTE and grants EXECUTE to `tutorlink_backend`; `tutorlink_api` inherits that grant through membership.
The verifier classifies it among the 19 restricted functions. The schema dump retains the source ACL, so the grants script
must run after restore. The catalog-level grant/verifier rehearsal and cancellation/interaction workflow regression as
`tutorlink_api` both passed on disposable schema copies; neither changed the source database.

## Test types: local disposable integration tests versus Neon application smoke tests

Different activities with different targets. Do not run one in place of the other.

| | Local disposable PostgreSQL integration tests | Neon application smoke tests |
| --- | --- | --- |
| Question answered | Does the backend and SQL logic behave correctly (triggers, constraints, concurrency, pool code)? | Does the deployed configuration work on Neon (pooled URL, `tutorlink_api` role, TLS, pooler, restored data)? |
| Target | A newly created throw-away database on the one verified local scratch cluster. | The Neon rehearsal branch (later the approved production database) through the pooled endpoint. |
| Where it lives | `backend/tests/integration/` (Python) and `database/tests/001_admin_authorization_active_status_test.sql`. | Manual checks against the running API (section 7); there is no automated Neon fixture. |
| Connection and safety | Superuser maintenance connection is pinned to `127.0.0.1:55432`, maintenance database `postgres`, and the verified scratch data directory/system identifier; protected databases and port 5432 are refused. Run-specific migration and rollback databases and role names are created. Migrations 008 and 009 are included; rollbacks are checked only in the separate rollback database. | Dedicated `tutorlink_api` login, never the Neon project owner. |
| Data | Seeds and discards its own data. | Writes real rows into the branch it runs against. |
| Must never | Connect to or modify port 5432, `tutorlink_db`, `tutorlink_restore_test_20261127`, or `tutorlink_scratch_20261128a`; it may create/drop only its exact generated test database and roles on the verified scratch cluster. | Run against the local scratch cluster as a substitute, or against production before approval. |

The scratch cluster may be stopped between runs. Its `tutorlink_scratch_20261128a` baseline database is preserved; only generated
`tutorlink_test_<8-hex>` databases are disposable. The read-only verifier (section 6) is a third, separate check: it changes
nothing and runs before either kind of test.

## Future migrations: explicit grants

Neon default privileges are intentionally not configured. A default such as `ALTER DEFAULT PRIVILEGES ... GRANT SELECT,
INSERT, UPDATE, DELETE ON TABLES TO tutorlink_backend` would give the application full DML on every table or view a later
migration creates, including append-only tables whose privileges are narrower (`enquiry_responses` and
`review_moderation_records` are `SELECT, INSERT`; `enquiry_cancellation_requests` has no `DELETE`; `tutor_offerings` is
`SELECT` only and is written through SECURITY DEFINER functions). Every migration that adds an object grants explicitly, as
`tutorlink_owner`, in the same migration file:

- `GRANT` only the table privileges the API needs to `tutorlink_backend`; omit `UPDATE` and `DELETE` on append-only tables.
  Grant `SELECT` on a public view to `tutorlink_public_reader` only when it is meant to be public.
- `REVOKE ALL ON FUNCTION ... FROM PUBLIC`, then `GRANT EXECUTE` to `tutorlink_backend` (and to `tutorlink_public_reader`
  only for public functions). New functions are executable by PUBLIC until revoked. Any new SECURITY DEFINER function must
  set `search_path = pg_catalog, public, pg_temp` and be added to the verifier.
- Update `database/neon_roles_and_grants.sql` and `database/tests/neon_post_restore_verification.sql` in the same change.

This applies to Neon only; the local schema dump still ends with a broad default for `postgres`, and this runbook does not
change the local database.

## Disposable PostgreSQL integration-test cleanup

`backend/tests/integration/conftest.py` accepts only `127.0.0.1:55432`, the `postgres` maintenance database, the expected
scratch data directory and system identifier, and a superuser. It refuses port 5432, host lists, overrides, and the protected
database names before creating anything. It creates one `tutorlink_test_<8-hex>` database and two randomly named roles, and
drops only those exact run-created objects in `finally`. It never opens the protected baseline or restore-test databases.
If a process is killed and skips `finally`, inspect that run's
exact database and role names from its output and remove only confirmed leftovers; never bulk-drop by prefix. The SQL
migration test has a separate disposable-database name guard and rolls back its transaction.

## Neon and driver references

- [Neon connection pooling](https://neon.com/docs/connect/connection-pooling)
- [Neon role management](https://neon.com/docs/manage/roles)
- [Psycopg prepared statements with PgBouncer](https://www.psycopg.org/psycopg3/docs/advanced/prepare.html)
