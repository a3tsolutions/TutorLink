"""Real PostgreSQL integration tests (NOT mocked: real SQL, row locks, triggers, grants and concurrent connections).

Required environment variables:
- TUTORLINK_TEST_DATABASE_URL: PostgreSQL SUPERUSER connection URI for a local server,
  connected to the maintenance database (normally `postgres`).
- TUTORLINK_TEST_API_PASSWORD: password for the dedicated non-superuser test role.

The fixtures create separate migration-test and rollback-test databases plus two brand-new roles with the same random
suffix. They apply the test schema/workflow schema and migrations 004 through 009, execute rollback checks only in the
rollback-test database, run tests as the non-superuser role, then drop exactly those four generated resources. Without
the required variables, tests skip.

Safety:
- Only the verified scratch endpoint (127.0.0.1:55432, database postgres, expected data directory and system identifier)
  is accepted. The harness refuses port 5432 and every protected database before it can create or clean up resources.
- The configured administrator must be a PostgreSQL superuser.
- The only databases and roles created, written to, or dropped by this fixture are the generated
  tutorlink_test_<hex> and tutorlink_rollback_test_<hex> databases and tutorlink_{api,backend}_test_<hex> roles. Existing roles are never
  altered. Never point this at a remote server. If a run is killed, remove leftovers by hand (see
  database/NEON_MIGRATION.md, section on test cleanup).
"""
from __future__ import annotations

import asyncio
import os
import pathlib
import re
import secrets
import warnings
from collections.abc import Iterator

import psycopg
import pytest
from psycopg import sql
from psycopg.conninfo import conninfo_to_dict, make_conninfo

# Psycopg async connections require SelectorEventLoop on Windows.
if os.name == "nt" and not isinstance(asyncio.get_event_loop_policy(), asyncio.WindowsSelectorEventLoopPolicy):
    asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())

ADMIN_URL = os.environ.get("TUTORLINK_TEST_DATABASE_URL", "")
API_PASSWORD = os.environ.get("TUTORLINK_TEST_API_PASSWORD", "")
# Name prefixes only. Every run creates its OWN roles "<prefix><random hex>" and drops them again; an existing role is
# never altered, granted to or dropped by name (roles are cluster-wide, so a fixed name could belong to something real).
API_ROLE_PREFIX = "tutorlink_api_test_"
GROUP_ROLE_PREFIX = "tutorlink_backend_test_"
# The role name written inside schema.sql; the fixture substitutes this run's group role for it.
SCHEMA_GROUP_ROLE = "tutorlink_backend_test"
_RUN_ID = re.compile(r"[0-9a-f]{8}")
SCHEMA = pathlib.Path(__file__).with_name("schema.sql")
WORKFLOW_SCHEMA = pathlib.Path(__file__).with_name("workflow_schema.sql")
INTERACTION_MIGRATION = pathlib.Path(__file__).parents[3] / "database" / "migrations" / "004_one_interaction_per_enquiry.sql"
RATE_LIMIT_MIGRATION = pathlib.Path(__file__).parents[3] / "database" / "migrations" / "005_shared_auth_rate_limits.sql"
RATE_LIMIT_ROLLBACK = pathlib.Path(__file__).parents[3] / "database" / "rollbacks" / "005_shared_auth_rate_limits_rollback.sql"
ACCOUNT_SECURITY_MIGRATION = pathlib.Path(__file__).parents[3] / "database" / "migrations" / "006_account_security_sessions.sql"
ACCOUNT_SECURITY_ROLLBACK = pathlib.Path(__file__).parents[3] / "database" / "rollbacks" / "006_account_security_sessions_rollback.sql"
ADMIN_LOCK_MIGRATION = pathlib.Path(__file__).parents[3] / "database" / "migrations" / "007_admin_moderation_lock.sql"
ADMIN_LOCK_ROLLBACK = pathlib.Path(__file__).parents[3] / "database" / "rollbacks" / "007_admin_moderation_lock_rollback.sql"
TRIAL_MIGRATION = pathlib.Path(__file__).parents[3] / "database" / "migrations" / "008_trial_scheduling_and_outcomes.sql"
TRIAL_ROLLBACK = pathlib.Path(__file__).parents[3] / "database" / "rollbacks" / "008_trial_scheduling_and_outcomes_rollback.sql"
DISPUTE_MIGRATION = pathlib.Path(__file__).parents[3] / "database" / "migrations" / "009_dispute_management.sql"
DISPUTE_ROLLBACK = pathlib.Path(__file__).parents[3] / "database" / "rollbacks" / "009_dispute_management_rollback.sql"
EXPECTED_TEST_HOST = "127.0.0.1"
EXPECTED_TEST_PORT = "55432"
EXPECTED_TEST_MAINTENANCE_DB = "postgres"
EXPECTED_TEST_SYSTEM_IDENTIFIER = "7713117875628491760"
_local_app_data = pathlib.Path(os.environ.get("LOCALAPPDATA", pathlib.Path.home() / "AppData" / "Local"))
EXPECTED_TEST_DATA_DIRECTORY = _local_app_data / "TutorLinkScratchPG18" / "data"
PROTECTED_DATABASES = frozenset({
    "tutorlink_db",
    "tutorlink_restore_test_20261127",
    "tutorlink_scratch_20261128a",
})
DATA_TABLES = (
    "review_moderation_records, reviews, tuition_interactions, enquiry_cancellation_requests, enquiries, student_profiles, "
    "profile_moderation_records, verification_records, "
    "tutor_fee_options, tutor_offerings, tutor_service_areas, tutor_teaching_languages, tutor_profiles, "
    "parent_profiles, users, localities, languages, education_boards, grades, subjects"
)


def _connection_for_database(
    conninfo: str,
    dbname: str,
    *,
    user: str | None = None,
    password: str | None = None,
) -> str:
    """Preserve libpq connection settings while safely overriding database/user/password.

    psycopg's conninfo helpers correctly quote credentials and handle IPv6 hosts;
    unlike rebuilding a URI with urlsplit/urlunsplit, they do not drop passwords.
    """
    params = conninfo_to_dict(conninfo)
    params["dbname"] = dbname
    if user is not None:
        params["user"] = user
    if password is not None:
        params["password"] = password
    return make_conninfo(**params)


def _validate_local_admin_connection(conninfo: str) -> dict[str, str]:
    if not conninfo:
        pytest.skip("TUTORLINK_TEST_DATABASE_URL is not set: real PostgreSQL integration tests skipped")
    if not API_PASSWORD:
        pytest.skip("TUTORLINK_TEST_API_PASSWORD is not set: real PostgreSQL integration tests skipped")

    try:
        params = conninfo_to_dict(conninfo)
    except Exception as exc:
        pytest.exit(f"Invalid TUTORLINK_TEST_DATABASE_URL connection string: {type(exc).__name__}.", returncode=2)

    reason = _connection_target_error(params)
    if reason:
        pytest.exit(reason, returncode=2)
    return params


def _connection_target_error(params: dict[str, str]) -> str | None:
    """Hard-fence this destructive test fixture to the one verified scratch cluster."""
    if params.get("host") != EXPECTED_TEST_HOST or params.get("hostaddr", EXPECTED_TEST_HOST) != EXPECTED_TEST_HOST:
        return f"Refusing test connection: host and hostaddr must both be {EXPECTED_TEST_HOST}."
    if params.get("port") != EXPECTED_TEST_PORT:
        return f"Refusing test connection: port must be the disposable scratch port {EXPECTED_TEST_PORT}."
    if params.get("dbname") != EXPECTED_TEST_MAINTENANCE_DB:
        return f"Refusing test connection: maintenance database must be {EXPECTED_TEST_MAINTENANCE_DB}."
    if params.get("service") or params.get("options"):
        return "Refusing test connection strings with service or options overrides."
    if params.get("dbname") in PROTECTED_DATABASES:
        return f"Refusing test connection to protected database {params['dbname']}."
    return None


def _assert_scratch_cluster_identity(conn: psycopg.Connection) -> None:
    identity = conn.execute(
        """
        SELECT current_database(), current_setting('data_directory'),
               (pg_control_system()).system_identifier::text,
               r.rolsuper
          FROM pg_roles AS r
         WHERE r.rolname = current_user
        """
    ).fetchone()
    expected_directory = os.path.normcase(os.path.abspath(EXPECTED_TEST_DATA_DIRECTORY))
    actual_directory = os.path.normcase(os.path.abspath(identity[1])) if identity else None
    if (
        not identity
        or identity[0] != EXPECTED_TEST_MAINTENANCE_DB
        or actual_directory != expected_directory
        or identity[2] != EXPECTED_TEST_SYSTEM_IDENTIFIER
        or not identity[3]
    ):
        pytest.exit(
            "Refusing integration tests: cluster identity must match the verified PostgreSQL 18 scratch cluster "
            "(maintenance database, data directory, system identifier, and superuser).",
            returncode=2,
        )


@pytest.fixture(scope="session")
def pg() -> Iterator[dict[str, str]]:
    admin_params = _validate_local_admin_connection(ADMIN_URL)
    admin_dbname = admin_params.get("dbname", "")
    if admin_dbname in PROTECTED_DATABASES or admin_dbname != EXPECTED_TEST_MAINTENANCE_DB:
        pytest.exit(
            "TUTORLINK_TEST_DATABASE_URL must connect only to the verified scratch cluster's postgres database, "
            "never a protected or application database.",
            returncode=2,
        )

    run_id = secrets.token_hex(4)
    assert _RUN_ID.fullmatch(run_id)
    dbname = f"tutorlink_test_{run_id}"
    rollback_dbname = f"tutorlink_rollback_test_{run_id}"
    group_role = f"{GROUP_ROLE_PREFIX}{run_id}"
    api_role = f"{API_ROLE_PREFIX}{run_id}"

    created_roles: list[str] = []
    created_databases: list[str] = []
    super_url = _connection_for_database(ADMIN_URL, dbname)
    app_url = _connection_for_database(ADMIN_URL, dbname, user=api_role, password=API_PASSWORD)
    rollback_super_url = _connection_for_database(ADMIN_URL, rollback_dbname)
    try:
        with psycopg.connect(ADMIN_URL, autocommit=True) as admin:
            _assert_scratch_cluster_identity(admin)
            admin_identity = admin.execute(
                """
                SELECT current_user, r.rolsuper
                FROM pg_roles AS r
                WHERE r.rolname = current_user
                """
            ).fetchone()
            if not admin_identity or not admin_identity[1]:
                pytest.exit("TUTORLINK_TEST_DATABASE_URL must authenticate as a PostgreSQL superuser.", returncode=2)

            # Roles are cluster-wide. This run creates its OWN uniquely named roles and refuses to continue if any of
            # the generated names already exists, so no existing role is ever altered, granted to or dropped.
            taken = admin.execute(
                "SELECT (SELECT count(*) FROM pg_roles WHERE rolname = ANY(%s)) "
                "+ (SELECT count(*) FROM pg_database WHERE datname = ANY(%s))",
                ([group_role, api_role], [dbname, rollback_dbname]),
            ).fetchone()[0]
            if taken:
                pytest.exit("A generated test database or role name already exists; refusing to continue.", returncode=2)

            admin.execute(
                sql.SQL("CREATE ROLE {} NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION").format(
                    sql.Identifier(group_role)
                )
            )
            created_roles.append(group_role)
            admin.execute(
                sql.SQL("CREATE ROLE {} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD {}").format(
                    sql.Identifier(api_role), sql.Literal(API_PASSWORD)
                )
            )
            created_roles.append(api_role)
            admin.execute(sql.SQL("GRANT {} TO {}").format(sql.Identifier(group_role), sql.Identifier(api_role)))
            admin.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(dbname)))
            created_databases.append(dbname)
            admin.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(rollback_dbname)))
            created_databases.append(rollback_dbname)

        schema_sql = SCHEMA.read_text(encoding="utf-8")
        assert SCHEMA_GROUP_ROLE in schema_sql  # the GRANT lines must name the placeholder role
        for target_url in (super_url, rollback_super_url):
            with psycopg.connect(target_url, autocommit=True) as conn:
                conn.execute(schema_sql.replace(SCHEMA_GROUP_ROLE, group_role))
                conn.execute(WORKFLOW_SCHEMA.read_text(encoding="utf-8").replace(SCHEMA_GROUP_ROLE, group_role))
                conn.execute(INTERACTION_MIGRATION.read_text(encoding="utf-8"))
                conn.execute(RATE_LIMIT_MIGRATION.read_text(encoding="utf-8").replace("tutorlink_backend", group_role))
                conn.execute(ACCOUNT_SECURITY_MIGRATION.read_text(encoding="utf-8").replace("tutorlink_backend", group_role))
                conn.execute(ADMIN_LOCK_MIGRATION.read_text(encoding="utf-8"))
                trial_sql = TRIAL_MIGRATION.read_text(encoding="utf-8").replace("tutorlink_backend", group_role).replace("tutorlink_api", api_role)
                conn.execute(trial_sql)
                dispute_sql = DISPUTE_MIGRATION.read_text(encoding="utf-8").replace("tutorlink_backend", group_role).replace("tutorlink_api", api_role)
                conn.execute(dispute_sql)
        with psycopg.connect(rollback_super_url, autocommit=True) as conn:
            dispute_rollback = DISPUTE_ROLLBACK.read_text(encoding="utf-8").replace("tutorlink_backend", group_role).replace("tutorlink_api", api_role)
            conn.execute(dispute_rollback)
            dispute_rolled_back = conn.execute("SELECT to_regclass('public.disputes') IS NULL AND position('Dispute status cannot change from % to %' in pg_get_functiondef('public.fn_interaction_guard()'::regprocedure))>0").fetchone()[0]
            if not dispute_rolled_back:
                raise RuntimeError("Migration 009 rollback verification failed in the separate rollback database.")
            trial_rollback = TRIAL_ROLLBACK.read_text(encoding="utf-8").replace("tutorlink_backend", group_role).replace("tutorlink_api", api_role)
            conn.execute(trial_rollback)
            trial_rolled_back = conn.execute("SELECT NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='tuition_interactions' AND column_name='trial_scheduled_at') AND has_table_privilege(%s,'public.tuition_interactions','DELETE')", (group_role,)).fetchone()[0]
            if not trial_rolled_back:
                raise RuntimeError("Migration 008 rollback verification failed in the separate rollback database.")

            # Verify the deliberate legacy-trial stop on this disposable rollback database. A complete minimal
            # accepted enquiry is retained when 008 aborts; the preserved scratch baseline is never used here.
            with conn.transaction():
                parent_user = conn.execute(
                    "INSERT INTO users (full_name,email,password_hash,role) VALUES (%s,%s,'x','parent') RETURNING user_id",
                    ("Migration 008 fixture parent", f"m008-parent-{run_id}@example.test"),
                ).fetchone()[0]
                parent_profile = conn.execute(
                    "INSERT INTO parent_profiles (user_id) VALUES (%s) RETURNING parent_profile_id",
                    (parent_user,),
                ).fetchone()[0]
                tutor_user = conn.execute(
                    "INSERT INTO users (full_name,email,password_hash,role) VALUES (%s,%s,'x','tutor') RETURNING user_id",
                    ("Migration 008 fixture tutor", f"m008-tutor-{run_id}@example.test"),
                ).fetchone()[0]
                tutor_id = conn.execute(
                    "INSERT INTO tutor_profiles (user_id,qualifications_summary,experience_years,offers_online_tuition) "
                    "VALUES (%s,'Fixture qualification',1,true) RETURNING tutor_id",
                    (tutor_user,),
                ).fetchone()[0]
                student_id = conn.execute(
                    "INSERT INTO student_profiles (parent_profile_id,student_name) VALUES (%s,'Fixture student') RETURNING student_id",
                    (parent_profile,),
                ).fetchone()[0]
                enquiry_id = conn.execute(
                    "INSERT INTO enquiries (parent_profile_id,student_id,tutor_id,message,status) "
                    "VALUES (%s,%s,%s,'Migration preflight fixture','Pending') RETURNING enquiry_id",
                    (parent_profile, student_id, tutor_id),
                ).fetchone()[0]
                conn.execute("UPDATE enquiries SET status='Accepted' WHERE enquiry_id=%s", (enquiry_id,))
                interaction_id = conn.execute(
                    "INSERT INTO tuition_interactions (enquiry_id,interaction_type,interaction_status,reported_by_user_id) "
                    "VALUES (%s,'TRIAL_LESSON','Not Scheduled',%s) RETURNING interaction_id",
                    (enquiry_id, parent_user),
                ).fetchone()[0]

        try:
            with psycopg.connect(rollback_super_url, autocommit=True) as conn:
                conn.execute(trial_sql)
        except psycopg.Error as exc:
            if exc.sqlstate != "P0001" or "Migration 008 stopped: legacy trial interactions" not in str(exc):
                raise
            trial_preflight_sqlstate = exc.sqlstate
        else:
            raise RuntimeError("Migration 008 did not refuse the disposable legacy trial interaction.")

        with psycopg.connect(rollback_super_url, autocommit=True) as conn:
            legacy_preserved = conn.execute(
                "SELECT count(*)=1 AND bool_and(interaction_id=%s) FROM tuition_interactions "
                "WHERE interaction_type='TRIAL_LESSON'",
                (interaction_id,),
            ).fetchone()[0]
            columns_absent = conn.execute(
                "SELECT NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' "
                "AND table_name='tuition_interactions' AND column_name LIKE 'trial_schedule_%')"
            ).fetchone()[0]
            if not legacy_preserved or not columns_absent:
                raise RuntimeError("Migration 008 preflight failure changed legacy data or left partial schema changes.")

            conn.execute(ACCOUNT_SECURITY_ROLLBACK.read_text(encoding="utf-8").replace("tutorlink_backend", group_role))
            conn.execute(ADMIN_LOCK_ROLLBACK.read_text(encoding="utf-8"))
            rolled_back = conn.execute("SELECT to_regclass('public.user_sessions') IS NULL AND to_regclass('public.email_action_tokens') IS NULL AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='users' AND column_name='email_verified_at')").fetchone()[0]
            if not rolled_back:
                raise RuntimeError("Migration 006/007 rollback verification failed in the separate rollback database.")
        with psycopg.connect(rollback_super_url, autocommit=True) as conn:
            conn.execute(RATE_LIMIT_ROLLBACK.read_text(encoding="utf-8"))
            rolled_back = conn.execute("SELECT to_regclass('public.auth_rate_limit_events') IS NULL").fetchone()[0]
            if not rolled_back:
                raise RuntimeError("Migration 005 rollback verification failed in the separate rollback database.")
        yield {
            "super": super_url, "app": app_url, "dbname": dbname, "rollback_dbname": rollback_dbname,
            "rollback_super": rollback_super_url, "rollback_verified": "true",
            "trial_preflight_sqlstate": trial_preflight_sqlstate,
            "legacy_trial_preserved": "true",
            "api_role": api_role, "group_role": group_role,
        }
    finally:
        _drop_run_resources(created_databases, created_roles)


def _drop_run_resources(databases: list[str], roles: list[str]) -> None:
    """Drops only resources THIS run created, by their exact generated names: databases first, then roles."""
    try:
        with psycopg.connect(ADMIN_URL, autocommit=True) as admin:
            _assert_scratch_cluster_identity(admin)
            for dbname in reversed(databases):
                admin.execute(sql.SQL("DROP DATABASE IF EXISTS {} WITH (FORCE)").format(sql.Identifier(dbname)))
            for role in reversed(roles):
                admin.execute(sql.SQL("DROP ROLE IF EXISTS {}").format(sql.Identifier(role)))
    except psycopg.Error as exc:
        warnings.warn(
            f"Integration-test cleanup failed ({type(exc).__name__}). Remove by hand: databases {databases}, roles {roles}.",
            stacklevel=2,
        )


@pytest.fixture
def db(pg: dict[str, str]) -> Iterator["Seeder"]:
    """A superuser connection for seeding and inspecting, on an empty generated test database."""
    with psycopg.connect(pg["super"], autocommit=True) as conn:
        conn.execute(f"TRUNCATE {DATA_TABLES} RESTART IDENTITY CASCADE")
        yield Seeder(conn, pg)


class Seeder:
    """Seeds fixtures with triggers disabled; application code runs with triggers enabled."""

    def __init__(self, conn: psycopg.Connection, pg: dict[str, str]) -> None:
        self.conn, self.pg = conn, pg
        self._n = 0

    def _one(self, query: str, params: tuple = ()) -> int:
        with self.conn.transaction():
            self.conn.execute("SET LOCAL session_replication_role = replica")
            row = self.conn.execute(query, params).fetchone()
        assert row is not None
        return row[0]

    def user(self, role: str = "admin", status: str = "active") -> int:
        self._n += 1
        return self._one(
            "INSERT INTO users (full_name, email, phone, password_hash, role, account_status) "
            "VALUES (%s, %s, '9000000000', 'x', %s, %s) RETURNING user_id",
            (f"{role.title()} {self._n}", f"{role}{self._n}@example.test", role, status),
        )

    def tutor(self, status: str = "pending_review", *, publishable: bool = False) -> int:
        uid = self.user("tutor")
        tid = self._one(
            "INSERT INTO tutor_profiles (user_id, bio, qualifications_summary, experience_years, offers_online_tuition, "
            "profile_status, submitted_for_review_at) VALUES (%s, 'Bio', 'MSc', 3, true, %s, "
            "CASE WHEN %s IN ('pending_review','published') THEN now() - interval '1 hour' END) RETURNING tutor_id",
            (uid, status, status),
        )
        if publishable:
            self.make_publishable(tid)
        return tid

    def make_publishable(self, tutor_id: int, *, approve_profile: bool = True) -> None:
        admin = self.user("admin")
        with self.conn.transaction():
            self.conn.execute("SET LOCAL session_replication_role = replica")
            lang = self.conn.execute(
                "INSERT INTO languages (language_name) VALUES (%s) RETURNING language_id",
                (f"Lang{tutor_id}",),
            ).fetchone()[0]
            board = self.conn.execute(
                "INSERT INTO education_boards (board_name) VALUES (%s) RETURNING board_id",
                (f"Board{tutor_id}",),
            ).fetchone()[0]
            grade = self.conn.execute(
                "INSERT INTO grades (grade_name, sort_order, education_level) VALUES (%s, %s, "
                "'Schooling') RETURNING grade_id",
                (f"G{tutor_id}", tutor_id),
            ).fetchone()[0]
            subj = self.conn.execute(
                "INSERT INTO subjects (subject_name) VALUES (%s) RETURNING subject_id",
                (f"Subj{tutor_id}",),
            ).fetchone()[0]
            self.conn.execute(
                "INSERT INTO tutor_teaching_languages VALUES (%s, %s)", (tutor_id, lang)
            )
            self.conn.execute(
                "INSERT INTO tutor_offerings VALUES (%s, %s, %s, %s)",
                (tutor_id, board, grade, subj),
            )
            self.conn.execute(
                "INSERT INTO tutor_fee_options (tutor_id, subject_id, teaching_mode, amount_inr, fee_unit) "
                "VALUES (%s, %s, 'online', 500, 'hourly')",
                (tutor_id, subj),
            )
            for kind in ("identity", "qualification"):
                self.conn.execute(
                    "INSERT INTO verification_records (tutor_id, verification_type, status, reviewed_by_admin_id, "
                    "reviewed_at, document_reference) VALUES (%s, %s, 'approved', %s, now(), 'ref')",
                    (tutor_id, kind, admin),
                )
            if approve_profile:
                self.conn.execute(
                    "INSERT INTO profile_moderation_records (tutor_id, admin_user_id, decision) "
                    "VALUES (%s, %s, 'approved')",
                    (tutor_id, admin),
                )

    def verification(
        self,
        tutor_id: int,
        kind: str = "identity",
        status: str = "pending",
        admin: int | None = None,
    ) -> int:
        admin = admin or (self.user("admin") if status != "pending" else None)
        return self._one(
            "INSERT INTO verification_records (tutor_id, verification_type, status, reviewed_by_admin_id, reviewed_at, "
            "document_reference) VALUES (%s, %s, %s, %s, CASE WHEN %s <> 'pending' THEN now() END, "
            "'https://docs.example/ref') RETURNING verification_id",
            (tutor_id, kind, status, admin, status),
        )

    def review(self, status: str = "visible", tutor_id: int | None = None) -> int:
        tutor_id = tutor_id or self.tutor("published")
        parent_user = self.user("parent")
        pid = self._one(
            "INSERT INTO parent_profiles (user_id) VALUES (%s) RETURNING parent_profile_id",
            (parent_user,),
        )
        student_id = self._one(
            "INSERT INTO student_profiles (parent_profile_id, student_name) VALUES (%s, 'Review fixture') "
            "RETURNING student_id",
            (pid,),
        )
        enquiry_id = self._one(
            "INSERT INTO enquiries (parent_profile_id, student_id, tutor_id, message, status) "
            "VALUES (%s, %s, %s, 'Review fixture', 'Accepted') RETURNING enquiry_id",
            (pid, student_id, tutor_id),
        )
        iid = self._one(
            "INSERT INTO tuition_interactions (enquiry_id, interaction_type, interaction_status, "
            "reported_by_user_id) VALUES (%s, 'TRIAL_LESSON', 'Completed', %s) RETURNING interaction_id",
            (enquiry_id, parent_user),
        )
        return self._one(
            "INSERT INTO reviews (interaction_id, parent_profile_id, tutor_id, rating, review_text, "
            "moderation_status) VALUES (%s, %s, %s, 4, 'Good lessons', %s) RETURNING review_id",
            (iid, pid, tutor_id, status),
        )

    # ---- inspection ----
    def scalar(self, query: str, params: tuple = ()):
        row = self.conn.execute(query, params).fetchone()
        return row[0] if row else None

    def profile_decisions(self, tutor_id: int) -> list[str]:
        return [
            r[0]
            for r in self.conn.execute(
                "SELECT decision FROM profile_moderation_records WHERE tutor_id = %s ORDER BY moderation_id",
                (tutor_id,),
            )
        ]

    def review_decisions(self, review_id: int) -> list[str]:
        return [
            r[0]
            for r in self.conn.execute(
                "SELECT decision FROM review_moderation_records WHERE review_id = %s ORDER BY review_moderation_id",
                (review_id,),
            )
        ]

    def blocked_backends(self) -> int:
        return self.scalar(
            "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() "
            "AND wait_event_type = 'Lock'"
        )
