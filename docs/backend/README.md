# Backend Documentation

## Architecture Overview

FastAPI application with Supabase as the database and auth provider. Deployed as a containerized service.

```
backend/
├── backend_server.py    # Entry point, middleware, router registration
├── auth/                # Authentication logic
├── routers/             # API endpoints grouped by domain
├── schemas/             # Pydantic models (base, requests, responses)
├── helper/              # Utilities (env, rate limiting, calculations)
└── data/                # Database client
```

---

## Authentication

### Dual-Layer Auth

Every request requires **two** authentication checks:

1. **API Key** (`X-API-KEY` header) - App-level key shared by all frontend clients
2. **JWT** (`Authorization: Bearer ...`) - User-specific token from Supabase

The API key prevents unauthorized apps from hitting the API. The JWT identifies and authorizes the specific user.

### Token Flow

```
Login → Backend calls Supabase auth → Returns access_token + refresh_token
          ↓
Frontend stores both tokens in localStorage
          ↓
All requests include: X-API-KEY + Authorization: Bearer <access_token>
          ↓
Token expires (detected by 498 status) → Frontend calls /refresh/ with refresh_token
          ↓
Backend exchanges refresh_token with Supabase → Returns new token pair
```

The frontend also refreshes *proactively*, before the token expires — see the
[frontend docs](../frontend/README.md#auto-token-refresh).

### Session Lifetime

| Lifetime | Value | Set in |
|---|---|---|
| Access token (JWT) | 1 hour | `jwt_expiry` in `supabase/config.toml` |
| Refresh token | rotates on each use | `enable_refresh_token_rotation` |
| Absolute session cap | 30 days | `[auth.sessions] timebox` |
| Idle timeout | 7 days | `[auth.sessions] inactivity_timeout` |

The session settings bound how long a stolen refresh token stays useful. **`config.toml` drives
the local stack only** — the deployed project runs on Supabase Cloud, so the same values must be
set in the hosted dashboard under Authentication → Sessions.

### Logout

`POST /auth/logout` revokes the caller's session with Supabase (GoTrue `/auth/v1/logout` with
`scope=local`, so other devices stay signed in). Without it, clearing browser storage left the
refresh token valid server-side indefinitely.

It is called through GoTrue's REST API rather than `client.auth.sign_out()` because
`get_db_client` authenticates only the PostgREST layer — the Python client has no GoTrue session
to sign out of. The endpoint always returns success: a client that has decided to log out must
never be blocked by a failure here.

### Re-authentication for Destructive Actions

`POST /profile/delete-account` requires proof of identity beyond the ambient JWT, verified
*before* anything is deleted:

- Accounts with an `email` identity send their current `password`, checked with
  `sign_in_with_password` on a throwaway client.
- OAuth-only accounts (GitHub/Google) have no password, so they type their own email address into
  `email_confirmation` instead.

Which one is demanded is decided server-side from the user's linked identities
(`helper/identity.py::has_password_identity`) — never from a client-supplied flag. A wrong
credential returns `401`, a missing one `400`.

This replaced the old `DELETE /profile/me`; POST because the confirmation travels in the body.

### Custom Status Code

- **498** - Token expired (not standard HTTP, chosen to differentiate from 401 which means "invalid token")

### JWT Verification

```python
# 5 second leeway for clock drift between systems
# Audience verification disabled - Supabase handles this
jwt.decode(token, SECRET, algorithms=["HS256"], leeway=5, options={"verify_aud": False})
```

---

## Rate Limiting

Uses `slowapi` with in-memory storage (works for single-instance deployment).

### Presets

| Preset          | Limit        | Use Case                           |
|-----------------|--------------|-------------------------------------|
| `health`        | 300/min      | Health checks, warmup calls         |
| `read_only`     | 120/min      | GET endpoints                       |
| `standard`      | 60/min       | CRUD operations                     |
| `write`         | 30/min       | Create, update, delete              |
| `heavy`         | 20/min       | Analytics, reports                  |
| `auth`          | 50/min       | Registration                        |
| `login`         | 1000/min     | Login (high for UX, brute force handled by Supabase) |
| `bulk`          | 10/min       | Batch operations                    |
| `password_reset`| 3/min        | Reset flows                         |

### Client Identification Priority

1. API Key (first 8 chars)
2. User ID from JWT
3. IP address (fallback)

---

## Routers

Each router handles a domain and is registered in `backend_server.py`. All protected
endpoints use `Depends(api_key_auth)` and `Depends(get_current_user)`.

| Router               | Prefix         | Purpose                                    |
|----------------------|----------------|--------------------------------------------|
| `transactions`       | `/transactions`| CRUD + filtered listing with pagination    |
| `login`              | `/auth`        | Login/register via Supabase                |
| `token_refresh`      | `/refresh`     | Exchange refresh token for new pair        |
| `export`             | `/export`      | Data export                                |
| `categories`         | `/categories`  | Category management                        |
| `accounts`           | `/accounts`    | Account management                         |
| `profile`            | `/profile`     | User profile CRUD (+ account deletion)     |
| `summary`            | `/summary`     | Dashboard summary data                     |
| `yearly_analytics`   | `/yearly`      | Year-over-year analytics                   |
| `monthly_analytics`  | `/monthly`     | Month-by-month analytics                   |
| `merchants`          | `/merchants`   | Merchant list and page, rename/merge, sorting old notes |
| `savings_funds`      | `/funds`       | Savings fund tracking                      |
| `budgets`            | `/budgets`     | Monthly budget plans (`plan_json`)         |
| `dividends`          | `/dividends`   | Dividend portfolio calculator              |
| `recurring`          | `/recurring`   | Recurring-transaction templates + auto-post notifications (`/recurring/notifications`) |
| `shared_costs`       | `/shared-costs` | Who owes the user a part of an expense and whom the user owes, payments that settle it, and QR payment requests (rules in `helper/shared_costs.py`). An expense's own parts are saved with the transaction (`shared_parts`) |
| `net_worth`          | `/net-worth`   | Net-worth chart data                       |
| `investments`        | `/investments` | Holdings (typed in or synced), value history, performance, targets and what to buy next |
| `investment_scenarios` | `/investments` | Index history behind the Forecast and What if tabs |
| `investment_taxes`   | `/investments/tax` | Czech tax helper: purchases, yearly limit, order import (rules in `docs/specs/tax-helper.md`) |
| `trading212`         | `/trading212`  | Trading 212 connection and sync            |
| `market_data`        | `/market-data` | Daily refresh of exchange rates and index prices (Pi job) |
| `features`           | `/features`    | Per-user feature flags (read-only)         |
| `screenshot_import`  | `/screenshot-import` | Screenshot → draft transactions (flag-gated) |
| `statement_import`   | `/statement-import` | Bank statement CSV/XLSX → reviewed transactions (open to all; the flag gates only AI category suggestions; rules in `helper/statement_import/`) |
| `imports`            | `/imports`          | Past imports of every kind (file, screenshot, AI app) and undo |

> The auto-generated OpenAPI at `/docs` (Swagger) and `/redoc` is the canonical, always
> up-to-date endpoint reference — there is no hand-maintained endpoint list.

---

### Spending forecast

`GET /monthly/forecast` (current month only, `data: null` otherwise) expects each expense category to
spend what it spent after this day of the month in past months, plus the recurring templates still due.
The model and its reasons are in `helper/calculations/spending_forecast.py`. Every request also replays
up to twelve past months; `forecast` is only filled in when that beat the plain six-month average
(`beats_average`), which takes at least four full months of data. Templates aren't part of that replay,
because they only describe the present.

### Statement import

`/statement-import/preview` parses a bank export into draft rows and writes nothing; `/commit`
saves the reviewed rows as one `fct_import_batches` batch (all rows in one insert, the batch row
deleted again if that fails). Listing and undo are `/imports` (`routers/imports.py`), shared with
screenshot and AI imports; batch and balance helpers are in `helper/imports.py`. Parsing lives in
`helper/statement_import/` (`reader` → `mapping` presets → `normalize` → `duplicates` →
`suggest`). A bank preset is only added from a real export. The suggestion call sends the model
merchant text, direction, kind and short scrubbed messages only -- never amounts, dates or
account numbers. Its failure never fails the preview (`suggestions_available: false`). The user can
switch the model off per import (`use_ai=false`), and transfers to the account holder's own name are
never sent. Commit can also book savings-fund opening balances (`fund_balances`). Spec:
[`docs/specs/statement-import.md`](../specs/statement-import.md).

### Merchants

`fct_transactions.merchant` holds the shop, `notes` anything the user wrote. Rows from before the
column existed can have the shop only in `notes`, so search, form suggestions and recurring
matching read both. `dim_merchant_aliases` maps other spellings to the user's name for the shop;
imports look names up there first (`helper/merchants.py`), and renaming or merging adds the old
name to it. `/merchants/old-notes` suggests merchants for old notes (`helper/merchant_notes.py`) and
writes nothing until the user posts the ones they want.

A purchase paid from a savings fund is two rows saved in one insert: the purchase, and a withdrawal
that points to it. Deleting the purchase leaves the withdrawal in place.

### AI import over MCP

An AI app connected to the MCP server imports with `start_import` → `add_import_rows` (≤ 500 rows
a call, every ID checked against the user's own) → `finish_import`, which checks the row count
and total the AI says it sent, skips rows already in the ledger (account, date, amount, one for
one), adds starting-balance and fund-opening rows, and commits. Rows wait in
`fct_import_staged_rows` until then, so a half-sent import never shows in balances; pending
batches older than 24 h are cleared on the next `start_import`. `create_account` and
`create_category` add what the user agreed to. `get_guide(topic)` (`mcp_server/guide.py`)
explains the app's money model to the AI, and `mcp_server/prompts.py` offers ready-made prompts
(import a statement, review a month, plan a budget, tidy categories).

Everyday changes have their own tools, following the app's rules for each kind of data:
`create_transactions` / `update_transaction` / `delete_transactions` (≤ 50 IDs) in
`tools/edit_transactions.py`; create, update and delete for accounts, categories, savings funds and
tags in `tools/setup.py` (an account or fund must be at zero to delete; anything in use is archived
instead); recurring payments and `set_budget` / `delete_budget` in `tools/planning.py`, validated
with the app's own `RecurringRequest` and `BudgetPlan`. Every referenced ID is checked as the user's
own first, since foreign-key checks bypass RLS. Merchants (`tools/merchants.py`: list, rename or
merge, sort old notes; `create_transactions` / `update_transaction` take a `merchant` that is
resolved through the user's aliases), shared costs (`tools/shared_costs.py`, on the helpers of the
Shared costs page; `helper/shared_costs_payback.py` holds the payback logic the router and the
tool share) and investments (`tools/investments.py`, on the Investments page's loaders; the
Trading 212 connection row is never returned) follow the same rules. `summarize_transactions`
counts `counted_amount` (the user's own part), like the analytics pages. The server instructions,
the field descriptions and `get_guide('merchants')` ask the AI for one short merchant name and a
few-word note; statement imports don't carry a merchant yet (`fct_import_staged_rows` has no such
column), so the guide sends the AI to `list_notes_to_sort` afterwards. Tools that change or delete data carry
`destructiveHint`, so clients ask before running them. The consent page
(`OAuthConsentPage.tsx`, `PERMISSIONS`) lists the same verbs per data type.

## Schemas

Organized in three files under `schemas/`:

- **`base.py`** - Core domain models (Transaction, Account, Category, etc.)
- **`requests.py`** - Input validation for POST/PUT bodies
- **`responses.py`** - Response wrappers with success/data structure

All schemas use Pydantic v2.

---

## Database

All data access goes through Supabase's REST API via the Python client
(`data/database.py`). Two factories:

- **`get_db_client(access_token)`** — creates a client with the anon key, then
  authenticates it with the **user's JWT** (`client.postgrest.auth(token)`). This is the
  key decision: every user query runs under that user's identity, so **Postgres Row Level
  Security enforces per-user isolation** — routers generally don't add manual
  `where user_id = …` filters; RLS does it. `auto_refresh_token` and `persist_session` are
  disabled (the frontend owns token refresh).
- **`get_service_db_client()`** — uses the `SERVICE_ROLE_KEY` (bypasses RLS). Used **only**
  for account deletion, and only after the user is authenticated at the API layer.

Schema is **not** managed from here — it lives as migrations in `supabase/`. See
[docs/database](../database/README.md).

---

## Commands

From `src/backend/`:

```powershell
pip install -e ".[dev,test]"            # install with dev + test extras
uvicorn backend_server:app --reload     # dev server → http://localhost:8000
ruff check .                            # lint (config in pyproject.toml)
mypy .                                  # type check (config in pyproject.toml)
pytest                                  # tests + coverage
```

---

## Environment Variables

| Variable              | Purpose                                    |
|-----------------------|--------------------------------------------|
| `FRONTEND_URL`        | CORS origin whitelist                      |
| `API_KEY`             | App-level API key                          |
| `ADMIN_KEY`           | Admin-only endpoints (e.g., log access)    |
| `PROJECT_URL`         | Supabase project URL                       |
| `ANON_KEY`            | Supabase anon key                          |
| `SERVICE_ROLE_KEY`    | Supabase service role key for account deletion |
| `MCP_SERVER_URL`      | Public URL of the MCP endpoint (`https://<api-host>/mcp`). Set in production: turns on OAuth (Supabase Auth as authorization server) and allows that host past the MCP Host check. Empty locally. |
| `SUPABASE_JWT_SECRET` | JWT verification secret                    |
| `INFERENCE_API_KEY`   | Vision-model API key for `/screenshot-import` |
| `INFERENCE_MODEL`     | Vision-model identifier for `/screenshot-import` (stage one), e.g. `qwen/qwen3.8-27b` |
| `REASONING_MODEL`     | Text-only reasoning-model identifier for `/screenshot-import` (stage two) and the category-suggestion call of `/statement-import/preview`, e.g. `openai/gpt-oss-120b` |
| `NTFY_TOPIC_URL`      | Optional ntfy topic URL (e.g. `https://ntfy.sh/<secret-topic>`) for operational push alerts; empty disables them |
| `NTFY_TOKEN`          | Optional Bearer token for a protected ntfy topic |
| `ERROR_ALERT_LINK`    | Optional URL opened when an error push is tapped (e.g. the Render logs page) |

> Both model ids must be ones the provider still serves. Groq retires ids on its own schedule and
> a retired one answers with a 400 `model_decommissioned` or 404 `model_not_found`, which
> `/screenshot-import/extract` reports as a 503. When `NTFY_TOPIC_URL` is set, the backend also
> pushes an ntfy notification naming the model (at most once per model every 6 hours) -- if
> extraction breaks with no code change behind it, check these two values first.

## Developer error alerts

With `NTFY_TOPIC_URL` set, the backend pushes an ntfy alert for two kinds of failure nobody would
otherwise notice:

- **Unhandled 500s.** The global exception handler sends e.g.
  `500 on PUT /transactions/: KeyError: 'amount' (ref a1b2c3d4e5f6)`; the `ref` is the `error_id`
  in the log line and in the response. At most one push per (method, route template, exception
  type) per 10 minutes. Only the exception text (truncated to 200 chars) is included -- never
  request bodies, query strings, headers or tokens. The push is sent as a background task after
  the response, so it can't delay or break it.
- **Frontend crashes.** `POST /client-errors/` (API key required, no login, rate limited to
  10/minute) takes `message`, optional `stack`, `page` (pathname only) and `app_version`, logs a
  warning and forwards a one-line push, deduplicated on the message for 10 minutes. The frontend
  reports from the error boundary and the `error`/`unhandledrejection` window events
  (`src/frontend/src/lib/report-error.ts`), only in production builds.

`ERROR_ALERT_LINK` makes the notification tappable. The Raspberry Pi jobs send their own failure
alerts to the same topic, see [scripts docs](../scripts/README.md).

---

## Logging

- **File**: `backend.log` (INFO and above, overwritten on restart)
- **Console**: WARNING and above only

Sensitive data (full tokens, passwords) is never logged - only error types and safe metadata.

---

## Deployment Notes

- Dockerfile in `backend/` for containerization
- The image and CI install the exact versions in `uv.lock`. After changing dependencies in
  `pyproject.toml`, run `uv lock` in `src/backend/` and commit both files; CI fails if they disagree
- Render runs it as described in `render.yaml` (repo root) and deploys `main` once CI passes
- `DEPLOYMENT.md` contains full deployment guide
- CORS configured for single frontend origin only
- Rate limiter uses in-memory storage (not suitable for multi-instance without Redis)
