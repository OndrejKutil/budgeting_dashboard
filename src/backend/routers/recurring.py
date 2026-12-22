import calendar
import dataclasses
import logging
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from zoneinfo import ZoneInfo

import fastapi
import httpx
from fastapi import APIRouter, Depends, Query, Request, status

from ..auth.auth import api_key_auth, get_current_user, job_secret_auth
from ..data.database import get_db_client
from ..helper import environment as env
from ..helper import recurring_matching as rm
from ..helper.columns import (
    ACCOUNTS_COLUMNS,
    CATEGORIES_COLUMNS,
    RECURRING_COLUMNS,
    RECURRING_POSTINGS_COLUMNS,
    TRANSACTIONS_COLUMNS,
)
from ..helper.features import is_feature_enabled
from ..helper.rate_limiter import RATE_LIMITS, limiter
from ..schemas.base import (
    RecurringCandidate,
    RecurringData,
    RecurringNotification,
    RecurringSuggestion,
    RecurringSummary,
)
from ..schemas.requests import RecurringLinkRequest, RecurringRequest, RecurringToggleRequest
from ..schemas.responses import (
    RecurringCandidatesResponse,
    RecurringLinkResponse,
    RecurringNotificationsResponse,
    RecurringResponse,
    RecurringSuccessResponse,
)
from .transactions import _build_transaction_data

logger = logging.getLogger(__name__)

router = APIRouter()

MATCHING_FEATURE = "recurring_matching"
# The app's home timezone, as in post_due_recurring(): "today" is the local day.
HOME_TZ = ZoneInfo("Europe/Prague")


def _today() -> date:
    return datetime.now(HOME_TZ).date()

CADENCE_MONTHLY_FACTOR: dict[str, float] = {
    "weekly": 52 / 12,
    "biweekly": 26 / 12,
    "monthly": 1.0,
    "quarterly": 1 / 3,
    "yearly": 1 / 12,
}


def _advance_date(d: date, cadence: str) -> date:
    """Return the next recurrence date, clamping month-end overflow."""
    if cadence == "weekly":
        return d + timedelta(weeks=1)
    if cadence == "biweekly":
        return d + timedelta(weeks=2)
    if cadence == "monthly":
        month = d.month % 12 + 1
        year = d.year + (1 if d.month == 12 else 0)
        day = min(d.day, calendar.monthrange(year, month)[1])
        return d.replace(year=year, month=month, day=day)
    if cadence == "quarterly":
        month = (d.month - 1 + 3) % 12 + 1
        year = d.year + ((d.month - 1 + 3) // 12)
        day = min(d.day, calendar.monthrange(year, month)[1])
        return d.replace(year=year, month=month, day=day)
    if cadence == "yearly":
        year = d.year + 1
        day = min(d.day, calendar.monthrange(year, d.month)[1])
        return d.replace(year=year, day=day)
    raise ValueError(f"Unknown cadence: {cadence}")


def _compute_summary(templates: list[dict], account_currencies: dict[str, str], base_currency: str) -> RecurringSummary:
    from ..helper.exchange_rates import get_rate

    monthly_total = 0.0
    monthly_income = 0.0
    monthly_expense = 0.0
    for t in templates:
        if not t.get(RECURRING_COLUMNS.IS_ACTIVE.value, True):
            continue
        amount = float(t[RECURRING_COLUMNS.AMOUNT.value])
        cadence = t[RECURRING_COLUMNS.CADENCE.value]
        acct_id = t[RECURRING_COLUMNS.ACCOUNT_ID.value]
        currency = account_currencies.get(acct_id, base_currency)
        try:
            rate = get_rate(currency, base_currency) if currency != base_currency else 1.0
        except Exception:
            rate = 1.0
        monthly = amount * CADENCE_MONTHLY_FACTOR.get(cadence, 1.0) * rate
        monthly_total += monthly
        if monthly > 0:
            monthly_income += monthly
        else:
            monthly_expense -= monthly

    return RecurringSummary(
        monthly_total=round(monthly_total, 2),
        monthly_income=round(monthly_income, 2),
        monthly_expense=round(monthly_expense, 2),
        annual_total=round(monthly_total * 12, 2),
        base_currency=base_currency,
    )


RECURRING_FIELDS = ",".join([
    RECURRING_COLUMNS.ID.value,
    RECURRING_COLUMNS.USER_ID.value,
    RECURRING_COLUMNS.ACCOUNT_ID.value,
    RECURRING_COLUMNS.CATEGORY_ID.value,
    RECURRING_COLUMNS.SAVINGS_FUND_ID.value,
    RECURRING_COLUMNS.AMOUNT.value,
    RECURRING_COLUMNS.CADENCE.value,
    RECURRING_COLUMNS.NEXT_DATE.value,
    RECURRING_COLUMNS.NOTES.value,
    RECURRING_COLUMNS.IS_ACTIVE.value,
    RECURRING_COLUMNS.AUTO_POST.value,
    RECURRING_COLUMNS.AMOUNT_MODE.value,
    RECURRING_COLUMNS.DATE_MODE.value,
    RECURRING_COLUMNS.DATE_WINDOW_DAYS.value,
    RECURRING_COLUMNS.MATCH_KEYWORD.value,
    RECURRING_COLUMNS.CREATED_AT.value,
    RECURRING_COLUMNS.UPDATED_AT.value,
])


@router.get("/", response_model=RecurringResponse)
@limiter.limit(RATE_LIMITS["read_only"])
async def get_all_recurring(
    request: Request,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
    base_currency: str | None = Query("CZK", description="Base currency for totals"),
    include_inactive: bool | None = Query(False, description="Include inactive templates"),
) -> RecurringResponse:
    try:
        db = get_db_client(user["access_token"])

        query = db.table("dim_recurring").select(RECURRING_FIELDS)
        if not include_inactive:
            query = query.eq(RECURRING_COLUMNS.IS_ACTIVE.value, True)
        query = query.order(RECURRING_COLUMNS.NEXT_DATE.value, desc=False)
        response = query.execute()
        templates = response.data or []

        # Fetch account currencies for FX conversion
        acct_resp = db.table("dim_accounts").select(
            f"{ACCOUNTS_COLUMNS.ID.value},{ACCOUNTS_COLUMNS.CURRENCY.value}"
        ).execute()
        account_currencies = {
            row[ACCOUNTS_COLUMNS.ID.value]: row[ACCOUNTS_COLUMNS.CURRENCY.value]
            for row in (acct_resp.data or [])
        }

        summary = _compute_summary(templates, account_currencies, base_currency or "CZK")
        data = [RecurringData(**t) for t in templates]

        return RecurringResponse(
            data=data,
            count=len(data),
            summary=summary,
            success=True,
            message="Recurring templates retrieved successfully",
        )

    except Exception as e:
        logger.error(f"get_all_recurring failed: {e}")
        raise fastapi.HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Database query failed")


# ================================================================================================
#   Auto-post notifications
#
#   The daily job (scripts/post_recurring.py -> POST /recurring/post-due -> the SQL function
#   post_due_recurring() in supabase/migrations/20261114000000_add_recurring_auto_post.sql) posts due occurrences of auto_post templates and records each one in
#   fct_recurring_postings. These endpoints only read and dismiss those records; "Delete" on a
#   notification is a plain DELETE /transactions/{id}, which cascades the posting row away.
#   Declared before the /{recurring_id} routes so "notifications" is never read as an ID.
# ================================================================================================

def _template_name(tpl_row: dict | None, category_names: dict[int, str] | None = None) -> str | None:
    """A template's label in the UI: its notes, else its category's name."""
    if not tpl_row:
        return None
    notes = (tpl_row.get(RECURRING_COLUMNS.NOTES.value) or "").strip()
    if notes:
        return notes
    embedded = tpl_row.get("dim_categories_users") or {}
    name = embedded.get(CATEGORIES_COLUMNS.NAME.value)
    if name is None and category_names is not None:
        name = category_names.get(tpl_row.get(RECURRING_COLUMNS.CATEGORY_ID.value))  # type: ignore[arg-type]
    return name


def _to_notification(row: dict) -> RecurringNotification | None:
    """
    Flatten one posting row with its embedded transaction (tags included, same shape as
    GET /transactions/ rows, so the frontend can open its normal edit dialog on it).
    None if the transaction is gone.
    """
    tx = row.get("fct_transactions")
    if not tx:
        return None
    return RecurringNotification(
        posting_id=row[RECURRING_POSTINGS_COLUMNS.ID.value],
        recurring_id=row[RECURRING_POSTINGS_COLUMNS.RECURRING_ID.value],
        transaction_id=row[RECURRING_POSTINGS_COLUMNS.TRANSACTION_ID.value],
        occurrence_date=row[RECURRING_POSTINGS_COLUMNS.OCCURRENCE_DATE.value],
        posted_at=row[RECURRING_POSTINGS_COLUMNS.POSTED_AT.value],
        transaction=_build_transaction_data(dict(tx)),
        source=row.get(RECURRING_POSTINGS_COLUMNS.SOURCE.value) or "auto",
        template_name=_template_name(row.get("dim_recurring")),
    )


# ================================================================================================
#   Matching (feature flag recurring_matching)
#
#   The rules live in helper/recurring_matching.py; this is the database side. It runs as the
#   user (RLS scopes every read and write), when the notification feed is read -- the bell
#   refetches after every transaction write, so a new transaction is matched within moments --
#   and links by inserting a 'matched' row into fct_recurring_postings. Transactions themselves
#   are never touched.
# ================================================================================================

# Transaction fields as GET /transactions/ returns them (tags embedded), so a candidate can be
# shown and edited like any other transaction.
_TX_FIELDS = ",".join([
    TRANSACTIONS_COLUMNS.ID.value,
    TRANSACTIONS_COLUMNS.USER_ID.value,
    TRANSACTIONS_COLUMNS.ACCOUNT_ID.value,
    TRANSACTIONS_COLUMNS.CATEGORY_ID.value,
    TRANSACTIONS_COLUMNS.AMOUNT.value,
    TRANSACTIONS_COLUMNS.DATE.value,
    TRANSACTIONS_COLUMNS.MERCHANT.value,
    TRANSACTIONS_COLUMNS.NOTES.value,
    TRANSACTIONS_COLUMNS.CREATED_AT.value,
    TRANSACTIONS_COLUMNS.SAVINGS_FUND_ID.value,
    "fct_transaction_tags(tag_id_fk,dim_tags(tags_id_pk,tag_name))",
])
_TX_PAGE = 1000


def _to_template(row: dict) -> rm.Template:
    return rm.Template(
        id=row[RECURRING_COLUMNS.ID.value],
        account_id=row[RECURRING_COLUMNS.ACCOUNT_ID.value],
        category_id=int(row[RECURRING_COLUMNS.CATEGORY_ID.value]),
        amount=Decimal(str(row[RECURRING_COLUMNS.AMOUNT.value])),
        next_date=date.fromisoformat(str(row[RECURRING_COLUMNS.NEXT_DATE.value])),
        amount_mode=row.get(RECURRING_COLUMNS.AMOUNT_MODE.value) or "exact",
        date_mode=row.get(RECURRING_COLUMNS.DATE_MODE.value) or "exact",
        date_window_days=row.get(RECURRING_COLUMNS.DATE_WINDOW_DAYS.value),
        match_keyword=row.get(RECURRING_COLUMNS.MATCH_KEYWORD.value),
    )


def _account_currencies(db) -> dict[str, str]:
    resp = db.table("dim_accounts").select(
        f"{ACCOUNTS_COLUMNS.ID.value},{ACCOUNTS_COLUMNS.CURRENCY.value}"
    ).execute()
    return {r[ACCOUNTS_COLUMNS.ID.value]: r[ACCOUNTS_COLUMNS.CURRENCY.value] for r in (resp.data or [])}


def _fetch_tx_rows(db, start: date, end: date) -> list[dict]:
    """The user's transactions in [start, end] (paged; PostgREST caps a response at 1000 rows)."""
    query = (
        db.table("fct_transactions")
        .select(_TX_FIELDS)
        .gte(TRANSACTIONS_COLUMNS.DATE.value, start.isoformat())
        .lte(TRANSACTIONS_COLUMNS.DATE.value, end.isoformat())
        .order(TRANSACTIONS_COLUMNS.DATE.value)
        .order(TRANSACTIONS_COLUMNS.ID.value)
    )
    rows: list[dict] = []
    offset = 0
    while True:
        # postgrest-py 2.x's range() end is inclusive (see summary_calc._fetch_summary_transactions).
        batch = query.range(offset, offset + _TX_PAGE - 1).execute().data or []
        rows.extend(batch)
        if len(batch) < _TX_PAGE:
            return rows
        offset += _TX_PAGE


def _linked_tx_ids(db, tx_ids: list[str]) -> set[str]:
    """Which of these transactions already belong to an occurrence."""
    linked: set[str] = set()
    col = RECURRING_POSTINGS_COLUMNS.TRANSACTION_ID.value
    for i in range(0, len(tx_ids), 200):  # keep the URL short
        resp = db.table("fct_recurring_postings").select(col).in_(col, tx_ids[i:i + 200]).execute()
        linked.update(r[col] for r in (resp.data or []))
    return linked


def _to_tx(row: dict, tpl: rm.Template, currencies: dict[str, str]) -> rm.Tx:
    """A transaction with its amount converted into the template account's currency."""
    from ..helper.exchange_rates import get_rate

    amount = Decimal(str(row[TRANSACTIONS_COLUMNS.AMOUNT.value]))
    tx_cur = currencies.get(row[TRANSACTIONS_COLUMNS.ACCOUNT_ID.value])
    tpl_cur = currencies.get(tpl.account_id)
    if tx_cur and tpl_cur and tx_cur != tpl_cur:
        try:
            amount = amount * Decimal(str(get_rate(tx_cur, tpl_cur)))
        except Exception:
            pass  # unknown rate: compare as is; the amount signal just won't fire
    return rm.Tx(
        id=row[TRANSACTIONS_COLUMNS.ID.value],
        account_id=row[TRANSACTIONS_COLUMNS.ACCOUNT_ID.value],
        category_id=row.get(TRANSACTIONS_COLUMNS.CATEGORY_ID.value),
        amount=amount,
        date=date.fromisoformat(str(row[TRANSACTIONS_COLUMNS.DATE.value])),
        merchant=row.get(TRANSACTIONS_COLUMNS.MERCHANT.value),
        notes=row.get(TRANSACTIONS_COLUMNS.NOTES.value),
    )


def _to_candidate(s: rm.Scored, rows_by_id: dict[str, dict]) -> RecurringCandidate:
    return RecurringCandidate(
        transaction=_build_transaction_data(dict(rows_by_id[s.tx.id])),
        score=s.score,
        category_match=s.category,
        keyword_match=s.keyword,
        amount_match=s.amount,
        account_match=s.account,
    )


def _insert_link(db, user_id: str, recurring_id: str, tx_id: str, occurrence: date,
                 source: str, acknowledged: bool) -> bool:
    """Record a transaction as an occurrence. False if it's taken (unique tx / occurrence)."""
    row = {
        RECURRING_POSTINGS_COLUMNS.USER_ID.value: user_id,
        RECURRING_POSTINGS_COLUMNS.RECURRING_ID.value: recurring_id,
        RECURRING_POSTINGS_COLUMNS.TRANSACTION_ID.value: tx_id,
        RECURRING_POSTINGS_COLUMNS.OCCURRENCE_DATE.value: occurrence.isoformat(),
        RECURRING_POSTINGS_COLUMNS.SOURCE.value: source,
    }
    if acknowledged:
        row[RECURRING_POSTINGS_COLUMNS.ACKNOWLEDGED_AT.value] = datetime.now(UTC).isoformat()
    try:
        db.table("fct_recurring_postings").insert(row).execute()
        return True
    except Exception as e:
        logger.warning(f"recurring link {recurring_id} -> {tx_id} not recorded: {e}")
        return False


def _set_next_date(db, recurring_id: str, next_date: date) -> None:
    db.table("dim_recurring").update({
        RECURRING_COLUMNS.NEXT_DATE.value: next_date.isoformat(),
        RECURRING_COLUMNS.UPDATED_AT.value: datetime.now(UTC).isoformat(),
    }).eq(RECURRING_COLUMNS.ID.value, recurring_id).execute()


def _run_matching(db, user_id: str) -> tuple[int, list[RecurringSuggestion]]:
    """
    Match every active template whose current occurrence is open. Links the clear cases (and
    advances next_date, catching up a few occurrences at most); returns how many were linked
    and the ambiguous ones for the user to decide.
    """
    today = _today()
    tpl_resp = (
        db.table("dim_recurring")
        .select(f"{RECURRING_FIELDS},dim_categories_users(category_name)")
        .eq(RECURRING_COLUMNS.IS_ACTIVE.value, True)
        .execute()
    )
    tpl_rows = {r[RECURRING_COLUMNS.ID.value]: r for r in (tpl_resp.data or [])}
    templates = [t for t in (_to_template(r) for r in tpl_rows.values()) if rm.is_matchable(t, today)]
    if not templates:
        return 0, []

    start = min(rm.occurrence_window(t)[0] for t in templates)
    tx_rows = _fetch_tx_rows(db, start, today)
    if not tx_rows:
        return 0, []
    rows_by_id = {r[TRANSACTIONS_COLUMNS.ID.value]: r for r in tx_rows}
    linked = _linked_tx_ids(db, list(rows_by_id))
    currencies = _account_currencies(db)

    matched = 0
    suggestions: list[RecurringSuggestion] = []
    for tpl in sorted(templates, key=lambda t: t.next_date):
        current = tpl
        for _ in range(3):  # catch up at most a few occurrences per run
            if not rm.is_matchable(current, today):
                break
            txs = [_to_tx(r, current, currencies) for r in tx_rows]
            decision = rm.decide(current, rm.candidates_for(current, txs, linked))
            if decision.action == "link":
                tx_id = decision.candidates[0].tx.id
                if not _insert_link(db, user_id, current.id, tx_id, current.next_date, "matched", acknowledged=False):
                    break
                linked.add(tx_id)
                matched += 1
                current = dataclasses.replace(
                    current, next_date=_advance_date(current.next_date, tpl_rows[current.id][RECURRING_COLUMNS.CADENCE.value])
                )
                continue
            if decision.action == "ask":
                suggestions.append(RecurringSuggestion(
                    recurring_id=current.id,
                    template_name=_template_name(tpl_rows[current.id]) or "",
                    occurrence_date=current.next_date,
                    expected_amount=current.amount,
                    candidates=[_to_candidate(s, rows_by_id) for s in decision.candidates[:5]],
                ))
            break
        if current.next_date != tpl.next_date:
            _set_next_date(db, tpl.id, current.next_date)

    return matched, suggestions


@router.get("/notifications", response_model=RecurringNotificationsResponse)
@limiter.limit(RATE_LIMITS["read_only"])
async def get_notifications(
    request: Request,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
    days: int = Query(7, ge=1, le=60, description="Only postings from the last N days; older ones expire silently"),
) -> RecurringNotificationsResponse:
    """
    Automatically posted or matched occurrences the user has not dismissed yet, newest first.
    With recurring matching on, matching runs first, so the feed includes what it just linked
    and the occurrences it needs the user to decide on.
    """
    try:
        db = get_db_client(user["access_token"])

        matched_now = 0
        suggestions: list[RecurringSuggestion] = []
        if is_feature_enabled(user["access_token"], MATCHING_FEATURE):
            try:
                matched_now, suggestions = _run_matching(db, user["user_id"])
            except Exception as e:
                # Matching is a convenience; the feed must still load without it.
                logger.error(f"recurring matching failed: {e}")

        since = (datetime.now(UTC) - timedelta(days=days)).isoformat()
        resp = (
            db.table("fct_recurring_postings")
            .select(f"*,fct_transactions({_TX_FIELDS}),dim_recurring(notes,dim_categories_users(category_name))")
            .is_(RECURRING_POSTINGS_COLUMNS.ACKNOWLEDGED_AT.value, "null")
            .gte(RECURRING_POSTINGS_COLUMNS.POSTED_AT.value, since)
            .order(RECURRING_POSTINGS_COLUMNS.POSTED_AT.value, desc=True)
            .order(RECURRING_POSTINGS_COLUMNS.OCCURRENCE_DATE.value, desc=True)
            .execute()
        )
        items = [n for n in (_to_notification(r) for r in (resp.data or [])) if n is not None]
        return RecurringNotificationsResponse(
            data=items,
            count=len(items),
            suggestions=suggestions,
            matched_now=matched_now,
            success=True,
            message="Notifications retrieved successfully",
        )
    except Exception as e:
        logger.error(f"get_notifications failed: {e}")
        raise fastapi.HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Database query failed")


@router.post("/notifications/{posting_id}/unlink", response_model=RecurringSuccessResponse)
@limiter.limit(RATE_LIMITS["write"])
async def unlink_notification(
    request: Request,
    posting_id: str,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> RecurringSuccessResponse:
    """
    Undo a match: the transaction stays, the link goes, and the template's occurrence is open
    again (next_date steps back if it had moved on because of this link). Only for 'matched'
    links: an auto-posted transaction is undone by deleting it.
    """
    try:
        db = get_db_client(user["access_token"])
        resp = (
            db.table("fct_recurring_postings")
            .select(f"*,dim_recurring({RECURRING_FIELDS})")
            .eq(RECURRING_POSTINGS_COLUMNS.ID.value, posting_id)
            .execute()
        )
        if not resp.data:
            raise fastapi.HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Link not found")
        row = resp.data[0]
        if row.get(RECURRING_POSTINGS_COLUMNS.SOURCE.value) != "matched":
            raise fastapi.HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Only matched links can be unlinked")

        db.table("fct_recurring_postings").delete().eq(RECURRING_POSTINGS_COLUMNS.ID.value, posting_id).execute()

        tpl = row.get("dim_recurring")
        if tpl:
            occurrence = date.fromisoformat(str(row[RECURRING_POSTINGS_COLUMNS.OCCURRENCE_DATE.value]))
            current_next = date.fromisoformat(str(tpl[RECURRING_COLUMNS.NEXT_DATE.value]))
            if current_next == _advance_date(occurrence, tpl[RECURRING_COLUMNS.CADENCE.value]):
                _set_next_date(db, tpl[RECURRING_COLUMNS.ID.value], occurrence)
        return RecurringSuccessResponse(success=True, message="Unlinked")
    except fastapi.HTTPException:
        raise
    except Exception as e:
        logger.error(f"unlink_notification failed: {e}")
        raise fastapi.HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Failed to unlink")


@router.post("/notifications/ack-all", response_model=RecurringSuccessResponse)
@limiter.limit(RATE_LIMITS["write"])
async def acknowledge_all_notifications(
    request: Request,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> RecurringSuccessResponse:
    """Dismiss every open notification (RLS scopes the update to the caller's rows)."""
    try:
        db = get_db_client(user["access_token"])
        db.table("fct_recurring_postings").update(
            {RECURRING_POSTINGS_COLUMNS.ACKNOWLEDGED_AT.value: datetime.now(UTC).isoformat()}
        ).is_(RECURRING_POSTINGS_COLUMNS.ACKNOWLEDGED_AT.value, "null").execute()
        return RecurringSuccessResponse(success=True, message="All notifications dismissed")
    except Exception as e:
        logger.error(f"acknowledge_all_notifications failed: {e}")
        raise fastapi.HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Failed to dismiss notifications"
        )


@router.post("/notifications/{posting_id}/ack", response_model=RecurringSuccessResponse)
@limiter.limit(RATE_LIMITS["write"])
async def acknowledge_notification(
    request: Request,
    posting_id: str,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> RecurringSuccessResponse:
    """Dismiss one notification. The transaction itself is kept as posted."""
    try:
        db = get_db_client(user["access_token"])
        resp = db.table("fct_recurring_postings").update(
            {RECURRING_POSTINGS_COLUMNS.ACKNOWLEDGED_AT.value: datetime.now(UTC).isoformat()}
        ).eq(RECURRING_POSTINGS_COLUMNS.ID.value, posting_id).execute()
        if not resp.data:
            raise fastapi.HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Notification not found")
        return RecurringSuccessResponse(success=True, message="Notification dismissed")
    except fastapi.HTTPException:
        raise
    except Exception as e:
        logger.error(f"acknowledge_notification failed: {e}")
        raise fastapi.HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Failed to dismiss notification"
        )


@router.post("/post-due", include_in_schema=False)
@limiter.limit(RATE_LIMITS["health"])
async def cron_post_due(
    request: Request,
    job_secret: str = Depends(job_secret_auth),
) -> dict[str, int]:
    """
    Daily entry point for the Pi script (scripts/post_recurring.py). Same gate as
    /trading212/sync-all: the job secret, not a user token, because this posts for every user.
    The work itself is the post_due_recurring() SQL function (it runs as one transaction per
    template, so a concurrent manual Post can't double-post); this only triggers it with the
    service-role client, the only role allowed to execute it.
    """
    try:
        # Direct PostgREST call instead of supabase-py's rpc(): the pinned postgrest-py 0.10
        # only accepts a list of rows as a response and errors on this function's scalar
        # return value -- after the posting has already been committed.
        if not env.PROJECT_URL or not env.SERVICE_ROLE_KEY:
            raise OSError("PROJECT_URL or SERVICE_ROLE_KEY is not set")
        async with httpx.AsyncClient(timeout=60.0) as client:
            resp = await client.post(
                f"{env.PROJECT_URL}/rest/v1/rpc/post_due_recurring",
                headers={
                    "apikey": env.SERVICE_ROLE_KEY,
                    "Authorization": f"Bearer {env.SERVICE_ROLE_KEY}",
                },
                json={},
            )
        if resp.status_code >= 400:
            raise RuntimeError(f"HTTP {resp.status_code}: {resp.text}")
        posted = int(resp.json() or 0)
        logger.info(f"cron_post_due: posted {posted} occurrence(s)")
        return {"posted": posted}
    except Exception as e:
        logger.error(f"cron_post_due failed: {e}")
        raise fastapi.HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Failed to post due templates")


@router.post("/", response_model=RecurringSuccessResponse)
@limiter.limit(RATE_LIMITS["write"])
async def create_recurring(
    request: Request,
    body: RecurringRequest,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> RecurringSuccessResponse:
    try:
        db = get_db_client(user["access_token"])
        data = body.model_dump(exclude_none=False)
        data[RECURRING_COLUMNS.USER_ID.value] = user["user_id"]
        data[RECURRING_COLUMNS.AMOUNT.value] = float(data[RECURRING_COLUMNS.AMOUNT.value])
        data[RECURRING_COLUMNS.NEXT_DATE.value] = data[RECURRING_COLUMNS.NEXT_DATE.value].isoformat()
        resp = db.table("dim_recurring").insert(data).execute()
        return RecurringSuccessResponse(
            success=True,
            message="Recurring template created",
            data=[RecurringData(**r) for r in resp.data] if resp.data else None,
        )
    except Exception as e:
        logger.error(f"create_recurring failed: {e}")
        raise fastapi.HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Failed to create template")


@router.put("/{recurring_id}", response_model=RecurringSuccessResponse)
@limiter.limit(RATE_LIMITS["write"])
async def update_recurring(
    request: Request,
    recurring_id: str,
    body: RecurringRequest,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> RecurringSuccessResponse:
    try:
        db = get_db_client(user["access_token"])
        data = body.model_dump(exclude_none=False)
        data[RECURRING_COLUMNS.USER_ID.value] = user["user_id"]
        data[RECURRING_COLUMNS.AMOUNT.value] = float(data[RECURRING_COLUMNS.AMOUNT.value])
        data[RECURRING_COLUMNS.NEXT_DATE.value] = data[RECURRING_COLUMNS.NEXT_DATE.value].isoformat()
        data[RECURRING_COLUMNS.UPDATED_AT.value] = datetime.now(UTC).isoformat()
        resp = db.table("dim_recurring").update(data).eq(RECURRING_COLUMNS.ID.value, recurring_id).execute()
        return RecurringSuccessResponse(
            success=True,
            message=f"Recurring template {recurring_id} updated",
            data=[RecurringData(**r) for r in resp.data] if resp.data else None,
        )
    except Exception as e:
        logger.error(f"update_recurring failed: {e}")
        raise fastapi.HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Failed to update template")


@router.patch("/{recurring_id}", response_model=RecurringSuccessResponse)
@limiter.limit(RATE_LIMITS["write"])
async def toggle_recurring(
    request: Request,
    recurring_id: str,
    body: RecurringToggleRequest,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> RecurringSuccessResponse:
    """Flip is_active and/or auto_post (or set the match keyword) without resending the whole template."""
    data: dict[str, object] = dict(body.model_dump(exclude_none=True))
    if not data:
        raise fastapi.HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Nothing to update")
    try:
        db = get_db_client(user["access_token"])
        if data.get(RECURRING_COLUMNS.AUTO_POST.value):
            current = db.table("dim_recurring").select(
                f"{RECURRING_COLUMNS.AMOUNT_MODE.value},{RECURRING_COLUMNS.DATE_MODE.value}"
            ).eq(RECURRING_COLUMNS.ID.value, recurring_id).execute()
            if not current.data:
                raise fastapi.HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Template not found")
            modes = current.data[0]
            if modes.get(RECURRING_COLUMNS.AMOUNT_MODE.value, "exact") != "exact" or \
                    modes.get(RECURRING_COLUMNS.DATE_MODE.value, "exact") != "exact":
                raise fastapi.HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail="Auto-post needs an exact amount and an exact date",
                )
        data[RECURRING_COLUMNS.UPDATED_AT.value] = datetime.now(UTC).isoformat()
        resp = db.table("dim_recurring").update(data).eq(RECURRING_COLUMNS.ID.value, recurring_id).execute()
        if not resp.data:
            raise fastapi.HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Template not found")
        return RecurringSuccessResponse(
            success=True,
            message=f"Recurring template {recurring_id} updated",
            data=[RecurringData(**r) for r in resp.data],
        )
    except fastapi.HTTPException:
        raise
    except Exception as e:
        logger.error(f"toggle_recurring failed: {e}")
        raise fastapi.HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Failed to update template")


@router.delete("/{recurring_id}", response_model=RecurringSuccessResponse)
@limiter.limit(RATE_LIMITS["write"])
async def delete_recurring(
    request: Request,
    recurring_id: str,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> RecurringSuccessResponse:
    try:
        db = get_db_client(user["access_token"])
        db.table("dim_recurring").delete().eq(RECURRING_COLUMNS.ID.value, recurring_id).execute()
        return RecurringSuccessResponse(success=True, message=f"Recurring template {recurring_id} deleted")
    except Exception as e:
        logger.error(f"delete_recurring failed: {e}")
        raise fastapi.HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Failed to delete template")


@router.post("/{recurring_id}/post", response_model=RecurringSuccessResponse)
@limiter.limit(RATE_LIMITS["write"])
async def post_recurring(
    request: Request,
    recurring_id: str,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> RecurringSuccessResponse:
    """One-tap confirm: create a real transaction from the template and advance next_date."""
    try:
        db = get_db_client(user["access_token"])

        # Fetch the template
        resp = db.table("dim_recurring").select(RECURRING_FIELDS).eq(
            RECURRING_COLUMNS.ID.value, recurring_id
        ).execute()
        if not resp.data:
            raise fastapi.HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Template not found")

        tpl = resp.data[0]

        # Insert transaction
        tx = {
            TRANSACTIONS_COLUMNS.USER_ID.value: user["user_id"],
            TRANSACTIONS_COLUMNS.ACCOUNT_ID.value: tpl[RECURRING_COLUMNS.ACCOUNT_ID.value],
            TRANSACTIONS_COLUMNS.CATEGORY_ID.value: tpl[RECURRING_COLUMNS.CATEGORY_ID.value],
            TRANSACTIONS_COLUMNS.AMOUNT.value: float(tpl[RECURRING_COLUMNS.AMOUNT.value]),
            TRANSACTIONS_COLUMNS.DATE.value: tpl[RECURRING_COLUMNS.NEXT_DATE.value],
            TRANSACTIONS_COLUMNS.NOTES.value: tpl.get(RECURRING_COLUMNS.NOTES.value),
            TRANSACTIONS_COLUMNS.SAVINGS_FUND_ID.value: tpl.get(RECURRING_COLUMNS.SAVINGS_FUND_ID.value),
        }
        # Remove None values
        tx = {k: v for k, v in tx.items() if v is not None}
        inserted = db.table("fct_transactions").insert(tx).execute()

        # Advance next_date
        current_next = date.fromisoformat(tpl[RECURRING_COLUMNS.NEXT_DATE.value])

        # Record the occurrence (already acknowledged: the user just did it, nothing to notify).
        # This is what lets matching and the budget tell recurring transactions from the rest.
        # Best effort: the transaction is what matters, and it is already in.
        if inserted.data:
            _insert_link(db, user["user_id"], recurring_id, inserted.data[0][TRANSACTIONS_COLUMNS.ID.value],
                         current_next, "manual", acknowledged=True)
        new_next = _advance_date(current_next, tpl[RECURRING_COLUMNS.CADENCE.value])
        db.table("dim_recurring").update({
            RECURRING_COLUMNS.NEXT_DATE.value: new_next.isoformat(),
            RECURRING_COLUMNS.UPDATED_AT.value: datetime.now(UTC).isoformat(),
        }).eq(RECURRING_COLUMNS.ID.value, recurring_id).execute()

        return RecurringSuccessResponse(success=True, message="Transaction posted and next_date advanced")

    except fastapi.HTTPException:
        raise
    except Exception as e:
        logger.error(f"post_recurring failed: {e}")
        raise fastapi.HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Failed to post transaction")


# Manual linking: the "Link a transaction" picker searches this much further either side of
# the occurrence's own window, in case the payment came unusually early or late.
_PICKER_EXTRA_DAYS = 7


@router.get("/{recurring_id}/candidates", response_model=RecurringCandidatesResponse)
@limiter.limit(RATE_LIMITS["read_only"])
async def get_candidates(
    request: Request,
    recurring_id: str,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> RecurringCandidatesResponse:
    """Unlinked transactions going the same direction around the current occurrence, best first."""
    try:
        db = get_db_client(user["access_token"])
        resp = db.table("dim_recurring").select(RECURRING_FIELDS).eq(RECURRING_COLUMNS.ID.value, recurring_id).execute()
        if not resp.data:
            raise fastapi.HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Template not found")
        tpl = _to_template(resp.data[0])

        start, end = rm.occurrence_window(tpl)
        start -= timedelta(days=_PICKER_EXTRA_DAYS)
        end = min(end + timedelta(days=_PICKER_EXTRA_DAYS), max(_today(), start))
        tx_rows = _fetch_tx_rows(db, start, end)
        rows_by_id = {r[TRANSACTIONS_COLUMNS.ID.value]: r for r in tx_rows}
        linked = _linked_tx_ids(db, list(rows_by_id)) if rows_by_id else set()
        currencies = _account_currencies(db)
        txs = [_to_tx(r, tpl, currencies) for r in tx_rows]
        scored = rm.candidates_for(tpl, txs, linked, window=(start, end), require_signal=False)

        return RecurringCandidatesResponse(
            data=[_to_candidate(s, rows_by_id) for s in scored[:25]],
            window_start=start,
            window_end=end,
            success=True,
            message="Candidates retrieved successfully",
        )
    except fastapi.HTTPException:
        raise
    except Exception as e:
        logger.error(f"get_candidates failed: {e}")
        raise fastapi.HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Failed to load candidates")


@router.post("/{recurring_id}/link", response_model=RecurringLinkResponse)
@limiter.limit(RATE_LIMITS["write"])
async def link_transaction(
    request: Request,
    recurring_id: str,
    body: RecurringLinkRequest,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> RecurringLinkResponse:
    """
    The user says: this transaction is the template's current occurrence. Recorded as a
    'matched' link (already acknowledged), and next_date moves on. When the template has no
    keyword yet, one is suggested from the transaction's merchant (or its notes) for next time.
    """
    try:
        db = get_db_client(user["access_token"])
        resp = db.table("dim_recurring").select(RECURRING_FIELDS).eq(RECURRING_COLUMNS.ID.value, recurring_id).execute()
        if not resp.data:
            raise fastapi.HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Template not found")
        tpl_row = resp.data[0]
        tx_resp = db.table("fct_transactions").select(
            f"{TRANSACTIONS_COLUMNS.ID.value},{TRANSACTIONS_COLUMNS.MERCHANT.value},{TRANSACTIONS_COLUMNS.NOTES.value}"
        ).eq(TRANSACTIONS_COLUMNS.ID.value, body.transaction_id).execute()
        if not tx_resp.data:
            raise fastapi.HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Transaction not found")
        if _linked_tx_ids(db, [body.transaction_id]):
            raise fastapi.HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Transaction is already linked")

        occurrence = date.fromisoformat(str(tpl_row[RECURRING_COLUMNS.NEXT_DATE.value]))
        if not _insert_link(db, user["user_id"], recurring_id, body.transaction_id, occurrence, "matched", acknowledged=True):
            raise fastapi.HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This occurrence is already linked")
        next_date = _advance_date(occurrence, tpl_row[RECURRING_COLUMNS.CADENCE.value])
        _set_next_date(db, recurring_id, next_date)

        suggested = None
        if not tpl_row.get(RECURRING_COLUMNS.MATCH_KEYWORD.value):
            linked = tx_resp.data[0]
            suggested = rm.suggest_keyword(linked.get(TRANSACTIONS_COLUMNS.MERCHANT.value)) or rm.suggest_keyword(
                linked.get(TRANSACTIONS_COLUMNS.NOTES.value)
            )
        return RecurringLinkResponse(success=True, message="Linked", next_date=next_date, suggested_keyword=suggested)
    except fastapi.HTTPException:
        raise
    except Exception as e:
        logger.error(f"link_transaction failed: {e}")
        raise fastapi.HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Failed to link transaction")


@router.post("/{recurring_id}/skip", response_model=RecurringSuccessResponse)
@limiter.limit(RATE_LIMITS["write"])
async def skip_occurrence(
    request: Request,
    recurring_id: str,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> RecurringSuccessResponse:
    """It didn't happen this time: move next_date on without posting or linking anything."""
    try:
        db = get_db_client(user["access_token"])
        resp = db.table("dim_recurring").select(RECURRING_FIELDS).eq(RECURRING_COLUMNS.ID.value, recurring_id).execute()
        if not resp.data:
            raise fastapi.HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Template not found")
        tpl = resp.data[0]
        current = date.fromisoformat(str(tpl[RECURRING_COLUMNS.NEXT_DATE.value]))
        _set_next_date(db, recurring_id, _advance_date(current, tpl[RECURRING_COLUMNS.CADENCE.value]))
        return RecurringSuccessResponse(success=True, message="Occurrence skipped")
    except fastapi.HTTPException:
        raise
    except Exception as e:
        logger.error(f"skip_occurrence failed: {e}")
        raise fastapi.HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Failed to skip occurrence")
