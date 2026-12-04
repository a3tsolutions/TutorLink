# TutorLink

TutorLink is a tutor marketplace with a React/TypeScript frontend, a FastAPI backend, and a
PostgreSQL database contract. The frontend supports demo data and an API mode; API mode uses the
backend and never falls back to demo data.

## Repository layout

- `frontend/` — Vite application, API and demo data providers, unit tests.
- `backend/` — FastAPI application, PostgreSQL repositories, services, schemas, and tests.
- `database/` — PostgreSQL v4 schema backup and its database description.
- `API_CONTRACT_MATRIX.md` — current backend routes and frontend API integration status.

## Quick start

### Frontend

Requires Node.js 18 or newer. From `frontend/`:

```powershell
npm ci
npm run dev
npm run typecheck
npm run test
npm run build
```

For backend integration, configure `VITE_DATA_MODE=api` and `VITE_API_BASE_URL` in the frontend
environment. Demo mode is the default when configured for demo data.

### Backend

Requires Python 3.11 or newer and a PostgreSQL database using the schema described in
`database/db_descibe.txt`. From `backend/`:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python -m pytest
uvicorn app.main:app --reload
```

Configure `DATABASE_URL`, `SESSION_SECRET`, and `CORS_ORIGINS` for the backend before starting it.

### Environments (development / test / production)

Keep one database and one `.env` per environment; never share a database or secrets between them.

- **development** (`APP_ENV=development`, the default): local PostgreSQL, `tutorlink_api` login, `COOKIE_SECURE=false`.
- **test**: integration tests create a throw-away database and run-named roles on a disposable PostgreSQL server and
  drop them afterwards. `TUTORLINK_TEST_DATABASE_URL` must be the superuser URL of a disposable server only, never Neon and never your normal local cluster.
- **production** (`APP_ENV=production`): the API refuses to start unless `COOKIE_SECURE=true`, every `CORS_ORIGINS`
  entry is `https://`, and `DATABASE_URL` is non-local, uses `sslmode=require` and a non-owner, non-superuser role.
  Use the Neon **pooled** URL for the app and the **direct** URL only for dump, restore and migrations.

The pool replaces connections that went stale while Neon's compute was suspended (idle for about 5 minutes) when they
are taken from the pool. Backups: take `pg_dump --format=custom --no-owner --no-acl` from the direct URL; dump files
are git-ignored and must never be committed. Restore, migration, rollback and cutover steps are in
[the Neon migration runbook](database/NEON_MIGRATION.md).

See [backend/README.md](backend/README.md) for environment settings, endpoint behavior, and
deployment notes.

## Current verification

As of 2026-11-27, local validation reports:

- Backend non-PostgreSQL suite: **620 passed** with `python -m pytest -q --ignore=tests/integration`.
- PostgreSQL integration suite: **60 passed, 6 Python 3.14 event-loop deprecation warnings** against a newly created,
  disposable PostgreSQL 18.6 cluster. The run-specific database and role fixture left no test-prefixed databases or
  roles behind. The cluster was separate from the running local PostgreSQL service.
- The full v4 schema-only snapshot restore, migration 001, migration SQL tests, and `database/neon_roles_and_grants.sql` passed on
  that same disposable cluster. The migration SQL test rolled back its seeded data.
- Python compilation passed with `python -m compileall -q app tests scripts`.
- Frontend typecheck passed; **61 tests across 5 files** passed; production build passed.

Figures above are as reported on the project owner's machine; an independent Linux/PostgreSQL 16 sandbox run of the
backend suite (including the production-config and stale-connection tests added afterwards) gave 698 passed, 1 skipped
(a Windows-only test). Re-run the commands above on your own machine to confirm.

No Neon or persistent database was accessed. The local validation does not establish Neon connectivity, deployment,
or production browser/cookie behavior; follow [the Neon migration runbook](database/NEON_MIGRATION.md) for the
remaining externally dependent rehearsal and cutover steps.

## Documentation

- [API contract matrix](API_CONTRACT_MATRIX.md) — implemented routes, client coverage, and deferred
  contract items.
- [Backend README](backend/README.md) — backend setup and implemented behavior.
- [Backend progress](backend/BACKEND_PROGRESS.md) — implementation status and outstanding work.
- [Backend development report](backend/BACKEND_DEVELOPMENT_REPORT.md) — historical development
  findings and current status note.
- [Neon migration runbook](database/NEON_MIGRATION.md) — source backup, target roles, restore, grants,
  verification, and rollback procedure.
- [Frontend gap register](frontend/FRONTEND_GAP_REGISTER.md) — open and verification-needed frontend
  work.
- [Frontend test report](frontend/FRONTEND_TEST_REPORT.md) — test commands, results, and manual
  verification coverage.

The database schema backup and description in `database/` document the database contract; database
changes are not implied by the application documentation.
