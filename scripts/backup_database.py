"""
Back up the Supabase database to this machine's disk.

Dumps the app's data (`public`), the logins it belongs to (`auth`) and the list of applied
migrations with pg_dump, checks that the file can be read back and holds the important tables,
encrypts it if a key is set, then deletes old copies. Kept: the 8 newest weekly backups, plus one per month for 12 months.
How to restore one: docs/scripts/README.md, "Restoring a backup".

Runs once and exits; scheduled on the Pi by scripts/pi/jobs.conf (job `backup`). Running it twice
on one day replaces that day's file.
Env: SUPABASE_DB_URL (Session pooler connection string), BACKUP_DIR (optional, default
~/budget/backups), BACKUP_AGE_RECIPIENT (optional: an age public key; backups are then written as
*.dump.age, and only the private key, kept somewhere other than the Pi, can read them).
Needs pg_dump and pg_restore of version 17 or newer (postgresql-client-17), and `age` to encrypt.
"""

import os
import re
import subprocess
import sys
from datetime import date
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

from _common import env, logger, notify_failure

SCHEMAS = ("public", "auth", "supabase_migrations")
# A backup without these is worthless, whatever pg_dump's exit code says.
MUST_CONTAIN = ("public fct_transactions", "public dim_accounts", "auth users")
KEEP_WEEKLY = 8
KEEP_MONTHLY = 12
FILE_NAME = re.compile(r"^budget-(\d{4}-\d{2}-\d{2})\.dump(?:\.age)?$")


def fail(reason: str) -> None:
    logger.error(reason)
    notify_failure(reason)
    sys.exit(1)


def connection_env(url: str) -> dict[str, str]:
    """The connection as PG* variables: a password on the command line would show up in `ps`."""
    parts = urlsplit(url)
    if parts.scheme not in ("postgres", "postgresql") or not parts.hostname or not parts.password:
        fail("SUPABASE_DB_URL is not a postgresql:// address with a password")
    return {
        **os.environ,
        "PGHOST": parts.hostname or "",
        "PGPORT": str(parts.port or 5432),
        "PGUSER": unquote(parts.username or "postgres"),
        "PGPASSWORD": unquote(parts.password or ""),
        "PGDATABASE": parts.path.lstrip("/") or "postgres",
        "PGSSLMODE": parse_qs(parts.query).get("sslmode", ["require"])[0],
        "PGCONNECT_TIMEOUT": "30",
    }


def run(command: list[str], environment: dict[str, str] | None = None) -> str:
    try:
        done = subprocess.run(command, env=environment, capture_output=True, text=True, timeout=540)
    except FileNotFoundError:
        package = "age" if command[0] == "age" else "postgresql-client-17"
        fail(f"{command[0]} is not installed (sudo apt install {package})")
    except subprocess.TimeoutExpired:
        fail(f"{command[0]} took longer than 9 minutes")
    if done.returncode != 0:
        logger.error(done.stderr.strip())
        # The first line names the problem, and never holds the password.
        fail(f"{command[0]} failed: {(done.stderr.strip().splitlines() or ['no message'])[0]}")
    return done.stdout


def files_to_delete(backups: dict[date, Path]) -> list[Path]:
    """Everything except the newest KEEP_WEEKLY and the newest of each of the last KEEP_MONTHLY months."""
    days = sorted(backups, reverse=True)
    keep = set(days[:KEEP_WEEKLY])
    newest_of_month: dict[tuple[int, int], date] = {}
    for day in days:
        newest_of_month.setdefault((day.year, day.month), day)
    keep.update(list(newest_of_month.values())[:KEEP_MONTHLY])
    return [backups[day] for day in days if day not in keep]


def main() -> None:
    connection = connection_env(env("SUPABASE_DB_URL"))
    folder = Path(os.environ.get("BACKUP_DIR", "").strip() or "~/budget/backups").expanduser()
    os.umask(0o077)  # the dump holds everything: readable by this user only
    folder.mkdir(parents=True, exist_ok=True)

    target = folder / f"budget-{date.today().isoformat()}.dump"
    unfinished = target.with_suffix(".part")
    logger.info("Dumping the database...")
    try:
        run(
            ["pg_dump", "--format=custom", f"--file={unfinished}", *(f"--schema={s}" for s in SCHEMAS)],
            connection,
        )
        contents = run(["pg_restore", "--list", str(unfinished)])
        missing = [name for name in MUST_CONTAIN if f"TABLE DATA {name} " not in contents]
        if missing:
            fail(f"The backup is missing {', '.join(missing)}")
        recipient = os.environ.get("BACKUP_AGE_RECIPIENT", "").strip()
        if recipient:
            encrypted = target.with_name(f"{target.name}.age")
            partial = target.with_name(f"{target.name}.age.part")
            try:
                run(["age", "--encrypt", "--recipient", recipient, "--output", str(partial), str(unfinished)])
                partial.replace(encrypted)
            finally:
                partial.unlink(missing_ok=True)
            # A plain copy from an earlier run today would defeat the point.
            target.unlink(missing_ok=True)
            target = encrypted
        else:
            unfinished.replace(target)
    finally:
        unfinished.unlink(missing_ok=True)

    # Only after a good backup, so failing for months never eats the old ones.
    backups = {
        date.fromisoformat(match[1]): path
        for path in folder.iterdir()
        if (match := FILE_NAME.match(path.name))
    }
    old = files_to_delete(backups)
    for path in old:
        path.unlink()
    logger.info(
        f"Done — {target.name}, {target.stat().st_size / 1e6:.1f} MB, "
        f"{len(backups) - len(old)} backups kept, {len(old)} deleted"
    )


if __name__ == "__main__":
    main()
