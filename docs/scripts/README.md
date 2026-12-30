# Scheduled scripts (Raspberry Pi)

The dashboard has a few jobs that must run on a schedule (FX-rate refresh, Trading212 sync,
recurring auto-post, database backup). They live in [`scripts/`](../../scripts/) and run on a Raspberry Pi
(reachable over Tailscale as `pi@100.72.194.100`) via systemd timers, managed by the `bd`
command. The Pi follows the `main` branch: **merge to `main`, then `bd update` on the Pi.**

Day-to-day usage on the Pi: [`scripts/pi/README.md`](../../scripts/pi/README.md) (also at
`~/budget/README.md` on the Pi).

## Layout

| Path | What |
|------|------|
| `scripts/*.py` | The jobs. Each runs **once** and exits. |
| `scripts/_common.py` | Shared helpers: `env()` (required env var), `post()` (HTTP POST, exit 1 on failure), `notify_failure()` (ntfy push), `logger`. |
| `scripts/requirements.txt` | Dependencies for all jobs (one shared venv on the Pi). |
| `scripts/pi/jobs.conf` | Which script runs when. Source of truth for the schedule. |
| `scripts/pi/bd` | The management CLI (bash). Generates systemd units from `jobs.conf`. |
| `scripts/pi/env.example` | Every env var the jobs need, with placeholder values. |

On the Pi:

```
~/budget/
├── .env      real secrets (chmod 600), loaded by systemd into every job
├── .venv/    shared venv, built from requirements.txt by `bd update`
└── repo/     sparse clone of this repo (scripts/ only), branch main
```

| Job | Script | Schedule | Calls |
|-----|--------|----------|-------|
| `recurring` | `post_recurring.py` | daily 05:00 | `POST /recurring/post-due` (backend) |
| `fx` | `refresh_exchange_rates.py` | daily 06:00 | `refresh-exchange-rates` Edge Function |
| `trading` | `sync_trading212.py` | every hour | `POST /trading212/sync-all` (backend) |
| `market` | `refresh_market_data.py` | daily 06:30 | `POST /market-data/refresh` (backend): daily FX history and benchmark ETF prices for the Trading212 returns |
| `backup` | `backup_database.py` | Sundays 04:00 | `pg_dump` of the Supabase database into `~/budget/backups` |

Times are Europe/Prague (the Pi's timezone).

## Rules for a job script

- **Run once, then exit.** No `while True` / `schedule` loops — the timer handles timing.
- **Exit non-zero on failure** so `bd status` shows FAILED. `_common.post()` already does this;
  otherwise `sys.exit(1)` (and call `notify_failure(reason)` first if you want the push alert).
- **No secrets in code.** The repo is public. Read config with `env("NAME")`, and add every new
  variable to `scripts/pi/env.example`.
- **Safe to re-run.** A missed run is caught up after boot and `bd run` can fire it anytime, so
  running twice must not do anything twice (the existing endpoints are idempotent).
- Log with `logger.info(...)` / `logger.error(...)` to stdout; journald stores it.
- Extra packages go in `scripts/requirements.txt`.

## Failure alerts

When a job fails, `post()` (HTTP error) and `env()` (missing variable) call
`_common.notify_failure(reason)` before exiting, which POSTs a one-line push to the ntfy topic in
`NTFY_TOPIC_URL` (optional `NTFY_TOKEN` for a protected topic). The title carries the script name,
the body only a short reason (status code / error type, never the response body). The alert is
best-effort with a 5 s timeout: it can't change the job's exit code, and it is skipped silently
when `NTFY_TOPIC_URL` is unset. Use the same topic as the backend's `NTFY_TOPIC_URL` to get
everything on one phone.

## Database backup

`backup` writes `~/budget/backups/budget-YYYY-MM-DD.dump` every Sunday: the app's data (`public`),
the logins it belongs to (`auth`) and the list of applied migrations. It checks that the file reads
back and holds the main tables, then keeps the 8 newest backups plus one per month for a year.
Files are readable by the `pi` user only; they hold everything, so treat them like `.env`.

One-time setup on the Pi:

1. `pg_dump` must be at least as new as the server (Postgres 17): `sudo apt install postgresql-client-17`.
   If apt doesn't know it, first run `sudo apt install postgresql-common` and
   `sudo /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh`.
2. `bd env`: add `SUPABASE_DB_URL` (Supabase dashboard > Connect > **Session pooler**; the direct
   address is IPv6-only and the transaction pooler can't be dumped from).
3. `bd update`, then `bd run backup`.

### Encrypting backups

A backup holds every user's data and login, so encrypt it. On your own computer (not the Pi) run
`age-keygen -o budget-backup.key` and keep that file somewhere safe: **without it the backups cannot
be read**. On the Pi, `sudo apt install age`, then put the public key it printed (`age1…`) in
`BACKUP_AGE_RECIPIENT` with `bd env` and run `bd run backup`. Older unencrypted files stay until the
pruning removes them; delete them by hand if you want them gone now.

### Restoring a backup

An encrypted file is decrypted first:
`age --decrypt -i budget-backup.key -o budget.dump budget-2027-01-03.dump.age`.

After restoring, delete again any account that was deleted since the backup was made.

Look inside, without a database: `pg_restore --list budget-2026-12-27.dump`.

Try it on a throwaway database (worth doing once in a while):

```bash
docker run -d --name restore-test -e POSTGRES_PASSWORD=x -p 5433:5432 postgres:17
export PGPASSWORD=x
psql -h localhost -p 5433 -U postgres -c "create extension pg_trgm"
pg_restore -h localhost -p 5433 -U postgres -d postgres --no-owner --no-privileges budget-2026-12-27.dump
psql -h localhost -p 5433 -U postgres -c "select count(*), max(date) from fct_transactions"
docker rm -f restore-test
```

Errors about missing Supabase roles, extensions or an existing `public` schema are expected there;
the tables and rows come back anyway.

To get rows back into the live project, restore into a throwaway database first and copy over only
what is missing. For a brand new Supabase project: `supabase db push` for the schema, then
`pg_restore --data-only --disable-triggers --schema=auth --table=users --table=identities` and the
same for `--schema=public`.

## Adding a job

1. Create `scripts/my_job.py`:
   ```python
   """What it does. Env: BACKEND_URL, BACKEND_API_KEY, JOB_SECRET."""

   from _common import env, logger, post


   def main() -> None:
       base = env("BACKEND_URL").rstrip("/")
       data = post(
           f"{base}/some/endpoint",
           headers={"X-API-KEY": env("BACKEND_API_KEY"), "X-Job-Secret": env("JOB_SECRET")},
           timeout=120,  # Render may be cold-starting
       )
       logger.info(f"Done — {data}")


   if __name__ == "__main__":
       main()
   ```
2. Add a line to `scripts/pi/jobs.conf`: `my-job   my_job.py   07:00`.
   The schedule is a systemd
   [`OnCalendar`](https://www.freedesktop.org/software/systemd/man/latest/systemd.time.html#Calendar%20Events)
   expression (`06:00`, `*:0/30`, `hourly`, `Mon *-*-* 08:00`, …). `bd update` rejects invalid ones.
3. New env vars → `scripts/pi/env.example`.
4. Merge to `main`. On the Pi: `bd env` (add the new keys) → `bd update` → `bd run my-job`.

Changing a schedule or removing a job works the same way: edit `jobs.conf`, merge, `bd update`.

## Running a job locally (PC)

```powershell
cd scripts
pip install -r requirements.txt
$env:BACKEND_URL="http://localhost:8000"; $env:BACKEND_API_KEY="..."; $env:JOB_SECRET="..."
python post_recurring.py
```

## Operating the Pi (for agents)

You can SSH in non-interactively: `ssh -o BatchMode=yes pi@100.72.194.100 '<cmd>'`.
In non-login shells `~/.local/bin` isn't on `PATH`, so call `~/.local/bin/bd …` there.

- Check health: `~/.local/bin/bd status`, then `bd logs <job>` for anything FAILED.
- Deploy merged changes: `~/.local/bin/bd update`.
- Never print or copy `~/budget/.env` — it holds live secrets.
- Don't edit files under `~/budget/repo` or `~/.config/systemd/user/bd-*` by hand; both are
  overwritten by `bd update`.

How `bd` works: for each line in `jobs.conf` it writes `~/.config/systemd/user/bd-<job>.service`
(oneshot: `~/budget/.venv/bin/python scripts/<script>` with `EnvironmentFile=~/budget/.env`) and
`bd-<job>.timer` (`OnCalendar=<schedule>`, `Persistent=true`), enables timers for new jobs,
restarts existing enabled ones (so schedule changes apply without un-pausing paused jobs), and
removes units whose job is gone. User lingering (`loginctl enable-linger pi`, done by
`bd install`) keeps the timers running without a login session. Logs live in the journal
(`journalctl --user-unit bd-<job>.service`), which is in-memory on this Pi, so they're cleared on reboot.
