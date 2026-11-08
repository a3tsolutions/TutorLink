"""Create the first admin account. Public sign-up can never create admins.

Run it from the backend folder on your own computer, pointing DATABASE_URL (in .env) at the
database as the tutorlink_api role. Render's free plan has no shell, so this is not run there.

    python -m scripts.create_admin --email you@example.com --name "Your Name"

The password is typed at a hidden prompt and never stored anywhere except as an argon2 hash.
"""
import argparse
import getpass
import sys

import psycopg

from app.core.config import get_settings
from app.core.security import hash_password, password_problem
from app.schemas.auth import SignUpInput


def main() -> int:
    parser = argparse.ArgumentParser(description="Create an admin user.")
    parser.add_argument("--email", required=True)
    parser.add_argument("--name", required=True, help="Full name")
    args = parser.parse_args()

    settings = get_settings()
    if not settings.database_url:
        print("DATABASE_URL is not set (put it in .env).", file=sys.stderr)
        return 2

    # Reuse the sign-up validators for the name and email (role is irrelevant here).
    try:
        checked = SignUpInput(full_name=args.name, email=args.email, password="Placeholder1", role="parent")
    except ValueError as exc:
        print(f"Invalid input: {exc}", file=sys.stderr)
        return 2

    password = getpass.getpass("Password: ")
    if password != getpass.getpass("Repeat password: "):
        print("The passwords do not match.", file=sys.stderr)
        return 2
    problem = password_problem(password)
    if problem:
        print(problem, file=sys.stderr)
        return 2

    with psycopg.connect(settings.database_url, connect_timeout=settings.database_connect_timeout_seconds) as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT 1 FROM users WHERE email = %s", (checked.email,))
            if cur.fetchone():
                print("A user with that email already exists.", file=sys.stderr)
                return 1
            cur.execute(
                "INSERT INTO users (full_name, email, password_hash, role) VALUES (%s, %s, %s, 'admin') RETURNING user_id",
                (checked.full_name, checked.email, hash_password(password)),
            )
            row = cur.fetchone()
    print(f"Admin created (user_id {row[0]}). You can log in now.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
