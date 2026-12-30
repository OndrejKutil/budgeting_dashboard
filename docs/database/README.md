# Database & Migrations

This project uses a single **Supabase** project (Postgres + Auth + Edge Functions) as its
backend datastore. Schema changes are managed as **version-controlled migrations** in this
repo via the Supabase CLI — not by pasting SQL into the dashboard.

> **TL;DR for agents & devs:** never hand-edit the live schema. Add a new timestamped
> `.sql` file under `supabase/migrations/`, and merging it to `main` applies it.
> Migrations are append-only and run in filename (timestamp) order.

---

## Repo layout

```
supabase/
├── config.toml                         # CLI config (from `supabase init`)
├── migrations/                         # ordered .sql files — the schema source of truth
│   ├── 20260701000000_baseline.sql     # full snapshot of the schema (the "recreate everything" file)
│   └── <timestamp>_<name>.sql          # each later change, in order
└── functions/
    └── refresh-exchange-rates/index.ts # Edge Function (daily FX-rate refresh)
```

We use the CLI only — the paid "GitHub integration / Preview Branches" feature is
intentionally **not** used (see [why](#why-no-branching)).

---

## Data model

Naming follows a star-schema style: `dim_*` = entities/dimensions, `fct_*` = facts.
Primary keys are `<name>_id_pk`, foreign keys `<name>_id_fk`. **Every user-facing table
has Row Level Security enabled**, with policies scoped to `auth.uid()`.

| Table | Kind | Purpose |
|-------|------|---------|
| `dim_accounts` | dim | User money accounts (name, type, currency) → FK to `auth.users` |
| `dim_categories` | dim | Global default categories (a template, not user-owned; read = any authenticated user, write = migrations only) |
| `dim_categories_users` | dim | Per-user categories, **seeded from `dim_categories` on signup** by the `seed_default_categories()` trigger |
| `dim_savings_funds` | dim | Savings goals; soft-deleted via `fund_is_active` when still referenced by transactions |
| `dim_recurring` | dim | Recurring-transaction templates (`cadence`, `next_date`, `auto_post`; `amount_mode` exact/approximate, `date_mode` exact/window/month, `date_window_days`, `match_keyword` for matching — see `src/backend/helper/recurring_matching.py`) |
| `fct_recurring_postings` | fct | One row per recorded occurrence: `source` = `auto` (posted by `post_due_recurring()`), `manual` (the Post button) or `matched` (an existing transaction linked). Unique on `(recurring_id_fk, occurrence_date)` and on `transaction_id_fk`. Unacknowledged rows from the last 7 days are the app's notifications. Users may insert only `manual`/`matched` rows for their own template and transaction |
| `dim_exchange_rates` | dim | One row per currency pair; refreshed daily by the edge function (write = service role only, read = any authenticated user) |
| `dim_exchange_rates_history` | dim | One row per day and currency, units per 1 EUR (ECB via Frankfurter) from 2015 on; appended by `POST /market-data/refresh`, which fills its own gaps a year per run (write = service role only, read = any authenticated user) |
| `dim_benchmark_prices` | dim | Daily adjusted closes of the benchmark ETFs (VT, URTH, SPY, VGK, VWO, VPL) from Twelve Data, same job and access as above |
| `fct_transactions` | fct | Core ledger; FKs to account / category / fund, and `import_batch_id_fk` (→ `fct_import_batches`, `on delete set null`) for imported rows |
| `fct_import_batches` | fct | One row per imported bank statement (file name, preset, `mapping_json`, row count, date range). Undo deletes the batch's transactions, then the row. Select/insert/delete only |
| `fct_budgets` | fct | One row per user / month / year; the plan is stored as `plan_json` (JSONB) |
| `fct_dividend_portfolios` | fct | One row per user; holdings stored as `portfolio_json` (JSONB) |
| `dim_people` | dim | People the user shares costs with (only a name) |
| `fct_shared_costs` | fct | One person's part of one cost: `owed_to_me` (a part of the user's expense) or `i_owe` (they paid for the user) |
| `fct_paybacks`, `fct_payback_items` | fct | A payment that settled shared costs, and how much of which cost. Triggers keep `fct_transactions.shared_offset` and the payback's amount in step, so `counted_amount` is always the user's own part |
| `dim_payment_details` | dim | One row per user: the IBAN for QR payment requests |
| `dim_features` | dim | Global registry of gateable features (read = any authenticated user, write = migrations only) |
| `dim_features_users` | dim | Per-user flag state, **seeded to `false` on signup** by the `seed_user_features()` trigger; SELECT-only for the user |

**Enums:** `category_type` (`income`, `expense`, `saving`, `transfer`, `investment`,
`exclude`) and `spending_type` (`Core`, `Fun`, `Future`, `Income`, `Necessary`).

**Not captured by the `public`-schema baseline** (re-create manually if rebuilding from
zero): the trigger on `auth.users` that fires `seed_default_categories()`, plus Auth
settings, Storage buckets, and Edge Functions (functions live in `supabase/functions/`).

> The newer `seed_user_features()` trigger *is* in a migration
> (`20260810000000_add_feature_flags.sql`), so it survives a `db reset`. Do the same for any
> future `auth.users` trigger rather than creating it in the dashboard.

### Feature flags

Gating a feature per user takes two statements in a new migration — register it, then backfill
the users that already exist:

```sql
insert into public.dim_features (feature_key, feature_name, feature_description)
values ('<key>', '<Name>', '<what it does>');

insert into public.dim_features_users (user_id_fk, feature_key, is_enabled)
select u.id, '<key>', false from auth.users u
on conflict (user_id_fk, feature_key) do nothing;
```

New signups are covered automatically by the `seed_user_features()` trigger. The read path
(`src/backend/helper/features.py`) defaults a missing row to `false`, so forgetting the backfill
degrades to "feature off", never to an error.

Turning a flag on for one user is a **data** edit, so the SQL editor is fine here:

```sql
update public.dim_features_users
set is_enabled = true, updated_at = now()
where feature_key = '<key>'
  and user_id_fk = (select id from auth.users where email = '<you@example.com>');
```

`dim_features_users` has a SELECT policy only — users cannot enable their own features.

---

## One-time setup (per developer machine)

You do **not** create a new project — you link the existing one.

1. Install the CLI (Windows uses Scoop; `npm i -g supabase` is unsupported):
   ```powershell
   scoop bucket add supabase https://github.com/supabase/scoop-bucket.git
   scoop install supabase
   supabase --version
   ```
2. Initialise and link:
   ```powershell
   supabase init                              # creates supabase/config.toml
   supabase login                             # opens browser, stores access token
   supabase link --project-ref <ref>          # <ref> = subdomain of PROJECT_URL, prompts for DB password
   ```
3. The baseline already exists (`20260701000000_baseline.sql`) and is recorded as applied
   on the remote, so the repo and live project are already in sync. Confirm with:
   ```powershell
   supabase migration list                    # baseline should show on BOTH Local and Remote
   ```

> **Docker note:** `db pull`, `db diff`, `db reset`, and the local stack (`supabase start`)
> need Docker Desktop running (they use a throwaway "shadow" Postgres). `db push`,
> `functions deploy`, `login`, and `link` do **not**.

---

## Everyday workflow: making a schema change

```powershell
# 1. Create a migration file
supabase migration new add_some_table
#    → writes supabase/migrations/<timestamp>_add_some_table.sql — put your DDL in it

# 2. (Optional, needs Docker) rebuild a local DB by replaying ALL migrations from scratch.
#    Best safety net: proves the whole chain applies cleanly.
supabase db reset

# 3. Preview what would be applied
supabase db push --dry-run

# 4. Open a PR. Merging it applies the migration (see "Auto-deploy on merge to main")
```

### How `db push` decides what to run
Supabase tracks applied versions in `supabase_migrations.schema_migrations` on the remote.
`db push` runs **only** migrations not yet recorded there, in ascending timestamp order.
A local `db reset` is different — it drops the local DB and replays **all** migrations from
empty. Because of this, **migrations are forward-only and immutable**: never edit one that
has already been pushed; add a new migration instead.

### Conventions (match the existing schema)
- `dim_*` / `fct_*` prefixes; PK `<name>_id_pk`, FK `<name>_id_fk`.
- **Enable RLS on every user-facing table** with policies scoped to `auth.uid()` — the
  backend relies on RLS for per-user isolation (it queries with the user's JWT).
- Reference `auth.users(id)` with `on delete cascade` for user-owned rows.

### Cleaning something up
Deleting a table in the **dashboard** only changes the live DB — it does *not* remove the
migration that created it, so a later `db reset` would recreate it. To remove something
"properly" everywhere, add a migration:
```powershell
supabase migration new drop_whatever
# body: drop table if exists public.whatever;
supabase db push
```
This is the golden rule: **the database is changed by migrations; the dashboard is for
viewing and one-off pokes.** Mixing them causes drift — which this setup exists to prevent.

---

## Recurring auto-post job

`public.post_due_recurring()` (migration `20261114000000_add_recurring_auto_post.sql`) posts due
occurrences of templates with `auto_post = true`. Like the other scheduled jobs it is triggered
from the Raspberry Pi: `scripts/post_recurring.py` calls `POST /recurring/post-due` on the backend
once a day (X-Job-Secret = `T212_SYNC_JOB_SECRET`), and the backend calls the function with the
service-role client.

For every active `auto_post` template whose `next_date` is due and at most 31 days old, it posts
each due occurrence (catching up missed days, max 10 per template per run), dated on its due date,
records it in `fct_recurring_postings`, and advances `next_date`. A day the Pi is off only delays
postings. Templates overdue by more than 31 days are left for the user to post by hand, so
switching auto-post on never back-posts months of history. Each template runs in its own
savepoint; a failing one is skipped with a `WARNING` (Postgres logs) instead of aborting the run.
"Today" is Europe/Prague. The function is `SECURITY DEFINER` and acts for all users, so `EXECUTE`
is granted to `service_role` only.

Run it by hand from the SQL editor: `select public.post_due_recurring();` (returns rows posted).

Its month stepping must stay in line with `_advance_date` in `routers/recurring.py` (used by
the manual Post button): both clamp month-end the same way (Jan 31 → Feb 28).

---

## Edge Functions

`supabase/functions/refresh-exchange-rates/index.ts` fetches FX rates from Frankfurter and
upserts them into `dim_exchange_rates`. It's triggered daily by
`scripts/refresh_exchange_rates.py` (job `fx` on the Raspberry Pi, see
[docs/scripts](../scripts/README.md)), and can also be invoked manually from the dashboard.

Deploy after changes:
```powershell
supabase functions deploy refresh-exchange-rates
```

---

## Auto-deploy on merge to `main` (CI)

Merging a PR to `main` applies its new migrations: the `migrations` job in
`.github/workflows/ci.yml` runs `supabase db push` after the tests pass. Render waits for every
check on the commit (`autoDeployTrigger: checksPass` in `render.yaml`), so the schema is updated
*before* the new backend goes live, and a failed migration stops the deploy.

A PR that adds a migration gets a `Migrations (preview)` check, whose log lists what the merge
would apply. You can still run `supabase db push` yourself first; the job then finds nothing to do.

It uses two repo secrets (Settings → Secrets and variables → Actions):

| Secret | Where to get it |
|--------|-----------------|
| `SUPABASE_ACCESS_TOKEN` | supabase.com/dashboard/account/tokens |
| `SUPABASE_PROJECT_ID` | your project ref (subdomain of `PROJECT_URL`) |

The database password isn't needed: the CLI gets a temporary login with the token. (The weekly
backup on the Raspberry Pi does use the password, so resetting it means updating `~/budget/.env`.)

This is a plain CLI call in CI — **not** the Branching feature — so it costs nothing beyond
normal GitHub Actions minutes.

> **Destructive changes & timing (expand/contract).** Because migrations run *before* the
> backend redeploys, a migration that **drops or renames** something still used by the
> currently-running backend will break it during the gap. Do it in two deploys: first ship
> additive changes + the code that stops using the old shape; then, in a later migration,
> drop the old column/table. Additive migrations are always safe.

---

## Why no branching

Supabase's native GitHub integration spins up a full ephemeral Postgres/Auth/Functions
instance per PR (Preview Branches). Useful for teams shipping risky schema changes, but it
requires a paid plan and bills compute per branch-hour. For this solo project the
migrations-in-repo workflow above gives the main benefit — reproducible, reviewable
schema — without the cost.
