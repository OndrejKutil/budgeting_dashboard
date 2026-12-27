# fastapi
# logging
import logging

# other
import uuid
from datetime import date, timedelta
from decimal import Decimal

import fastapi
from fastapi import APIRouter, Depends, Query, Request, status

# auth dependencies
from ..auth.auth import api_key_auth, get_current_user
from ..data.database import get_db_client

# Load environment variables
# helper
from ..helper.calculations.years_calc import years_with_data
from ..helper.columns import (
    CATEGORIES_COLUMNS,
    FUND_WITHDRAWAL_CATEGORY,
    TRANSACTION_TAGS_COLUMNS,
    TRANSACTIONS_COLUMNS,
)
from ..helper.imports import fetch_active_fund_ids
from ..helper.merchant_history import HAS_MERCHANT_OR_NOTES, INDEX_LOOKBACK_DAYS, build_description_index
from ..helper.merchants import load_merchant_book

# rate limiting
from ..helper.rate_limiter import RATE_LIMITS, limiter
from ..helper.shared_costs_store import (
    SHARED_PARTS_EMBED,
    SharedPartsPlan,
    plan_shared_parts,
    save_shared_parts,
    to_shared_parts,
)
from ..helper.transaction_filters import apply_common_filters, fetch_all_pages, summarise_amounts
from ..schemas.base import TagData, TransactionData
from ..schemas.requests import CreateTransactionRequest, OneOffRequest, TransactionRequest
from ..schemas.responses import (
    DescriptionIndexResponse,
    TransactionsResponse,
    TransactionSuccessResponse,
    TransactionSummaryResponse,
    TransactionYearsResponse,
)

# ================================================================================================
#                                   Settings and Configuration
# ================================================================================================

# Create logger for this module
logger = logging.getLogger(__name__)

# ================================================================================================
#                                   Router Configuration
# ================================================================================================

router = APIRouter()

#? This router prefix is /transactions


def _build_transaction_data(item: dict) -> TransactionData:
    """Flatten the nested fct_transaction_tags -> dim_tags structure into TransactionData.tags."""
    raw_junction = item.pop("fct_transaction_tags", None) or []
    tags = [TagData(**jt["dim_tags"]) for jt in raw_junction if jt.get("dim_tags")]
    shared_parts = to_shared_parts(item.pop("fct_shared_costs", None))
    return TransactionData(**item, tags=tags if tags else None, shared_parts=shared_parts)


_LINK_CHUNK = 200  # ids per request, to keep the URL short


def _attach_fund_links(client, rows: list[dict]) -> None:
    """
    Fill in both ends of "Pay from a fund": on a withdrawal what it paid for (linked_purchase), on a
    purchase the fund it was paid from (paid_from_fund_id). The other end may be on another page.
    """
    id_col = TRANSACTIONS_COLUMNS.ID.value
    linked_col = TRANSACTIONS_COLUMNS.LINKED_TRANSACTION_ID.value
    fund_col = TRANSACTIONS_COLUMNS.SAVINGS_FUND_ID.value
    merchant_col, notes_col = TRANSACTIONS_COLUMNS.MERCHANT.value, TRANSACTIONS_COLUMNS.NOTES.value

    def fetch(column: str, values: list[str], fields: str) -> list[dict]:
        found: list[dict] = []
        for i in range(0, len(values), _LINK_CHUNK):
            chunk = values[i:i + _LINK_CHUNK]
            found += client.table("fct_transactions").select(fields).in_(column, chunk).execute().data or []
        return found

    purchase_ids = [r[id_col] for r in rows if float(r[TRANSACTIONS_COLUMNS.AMOUNT.value]) < 0]
    funds = {
        r[linked_col]: r[fund_col] for r in fetch(linked_col, purchase_ids, f"{linked_col},{fund_col}")
    }
    paid_for = {
        r[id_col]: r[merchant_col] or r[notes_col]
        for r in fetch(id_col, [r[linked_col] for r in rows if r.get(linked_col)], f"{id_col},{merchant_col},{notes_col}")
    }
    for row in rows:
        row["paid_from_fund_id"] = funds.get(row[id_col])
        row["linked_purchase"] = paid_for.get(row.get(linked_col))


@router.get("/summary", response_model=TransactionSummaryResponse)
@limiter.limit(RATE_LIMITS["read_only"])
async def get_transactions_summary(
    request: Request,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
    start_date: date | None = Query(None),
    end_date: date | None = Query(None),
    category_id: str | None = Query(None),
    account_id: str | None = Query(None),
    savings_fund_id: str | None = Query(None),
    search: str | None = Query(None),
    category_type: str | None = Query(None),
    min_amount: float | None = Query(None),
    max_amount: float | None = Query(None),
    tag_id: str | None = Query(None),
    merchant: str | None = Query(None, description="Exact merchant names, percent-encoded and comma-separated"),
    months: str | None = Query(None, description="Comma-separated YYYY-MM list; matches any of them"),
    import_batch_id: str | None = Query(None, description="Only transactions from this statement import"),
    one_off: bool | None = Query(None, description="Only transactions marked as one-offs (true) or only the others (false)"),
    base_currency: str = Query("CZK", description="Currency to convert all amounts into"),
    by_day: bool = Query(False, description="Also return day_totals: the net per date, transfers excluded"),
) -> TransactionSummaryResponse:
    """
    Return count and total_amount for all transactions matching the given filters.
    No pagination — covers the full filtered set.

    Amounts are stored in the currency of the owning account, so every row is converted
    into `base_currency` before summing — otherwise a filtered total would add up
    mismatched currencies (e.g. CZK + EUR).
    """
    try:
        from ..helper.exchange_rates import get_rate

        client = get_db_client(user["access_token"])

        needs_tag_filter = bool(tag_id)
        needs_type_filter = bool(category_type)

        # dim_accounts(currency) is a left join — needed to convert each amount
        select_parts = [TRANSACTIONS_COLUMNS.ID.value, TRANSACTIONS_COLUMNS.AMOUNT.value, "dim_accounts(currency)"]
        if needs_type_filter:
            select_parts.append("dim_categories_users!inner(type)")
        elif by_day:
            # Day totals leave out transfers between own accounts, so they need the type.
            select_parts.append("dim_categories_users(type)")
        if by_day:
            select_parts.append(TRANSACTIONS_COLUMNS.DATE.value)
        if needs_tag_filter:
            select_parts.append("fct_transaction_tags!inner(tag_id_fk)")

        query = client.table("fct_transactions").select(",".join(select_parts))

        query = apply_common_filters(
            query, start_date, end_date, category_id, account_id,
            savings_fund_id, category_type, min_amount, max_amount, search, tag_id,
            months=months, import_batch_id=import_batch_id, merchant=merchant, one_off=one_off,
        )

        rows = fetch_all_pages(query.order(TRANSACTIONS_COLUMNS.ID.value))
        total, day_totals = summarise_amounts(rows, base_currency, get_rate, by_day=by_day)

        return TransactionSummaryResponse(
            success=True,
            message="Transaction summary retrieved successfully",
            count=len(rows),
            total_amount=total,
            base_currency=base_currency,
            day_totals=day_totals,
        )

    except fastapi.HTTPException:
        # A rejected filter value is the caller's problem — don't relabel it as a 500.
        raise
    except Exception as e:
        logger.error(f"Transaction summary query failed: {str(e)}")
        raise fastapi.HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to retrieve transaction summary",
        )


@router.get("/description-index", response_model=DescriptionIndexResponse)
@limiter.limit(RATE_LIMITS["read_only"])
async def get_description_index(
    request: Request,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> DescriptionIndexResponse:
    """
    Every merchant (or note, on older transactions) of the last two years, with how the user filed it.

    Fetched once per session by the add-transaction dialog, which then matches what you type
    against it on the device -- no request per keystroke. About 30 KB for 700 descriptions.
    """
    try:
        client = get_db_client(user["access_token"])
        since = date.today() - timedelta(days=INDEX_LOOKBACK_DAYS)
        query = (
            client.table("fct_transactions")
            .select(",".join([
                TRANSACTIONS_COLUMNS.ID.value,
                TRANSACTIONS_COLUMNS.MERCHANT.value,
                TRANSACTIONS_COLUMNS.NOTES.value,
                TRANSACTIONS_COLUMNS.CATEGORY_ID.value,
                TRANSACTIONS_COLUMNS.ACCOUNT_ID.value,
                TRANSACTIONS_COLUMNS.DATE.value,
            ]))
            .gte(TRANSACTIONS_COLUMNS.DATE.value, since.isoformat())
            .or_(HAS_MERCHANT_OR_NOTES)
            .order(TRANSACTIONS_COLUMNS.ID.value)
        )
        book = load_merchant_book(client)
        index = build_description_index(
            fetch_all_pages(query), today=date.today(), canonical=book.canonical, aliases=book.aliases
        )
        return DescriptionIndexResponse(
            success=True,
            message="Description index retrieved successfully",
            data=index,
        )

    except Exception as e:
        logger.error(f"Description index query failed: {str(e)}")
        raise fastapi.HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to retrieve description index",
        )


@router.get("/years", response_model=TransactionYearsResponse)
@limiter.limit(RATE_LIMITS["read_only"])
async def get_transaction_years(
    request: Request,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> TransactionYearsResponse:
    """
    Return the years the user has transactions in, for the frontend's period pickers.

    Derived on the fly from the earliest and latest transaction date (two indexed
    single-row reads) instead of being stored, so it can never drift from the data.
    """
    try:
        client = get_db_client(user["access_token"])
        date_col = TRANSACTIONS_COLUMNS.DATE.value

        def edge(desc: bool) -> date | None:
            rows = (
                client.table("fct_transactions")
                .select(date_col)
                .order(date_col, desc=desc)
                .limit(1)
                .execute()
            ).data
            return date.fromisoformat(rows[0][date_col][:10]) if rows else None

        years = years_with_data(edge(desc=False), edge(desc=True), date.today())

        return TransactionYearsResponse(
            success=True,
            message="Transaction years retrieved successfully",
            years=years,
        )

    except Exception as e:
        logger.error(f"Transaction years query failed: {str(e)}")
        raise fastapi.HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to retrieve transaction years",
        )


@router.get("/", response_model=TransactionsResponse)
@limiter.limit(RATE_LIMITS["read_only"])
async def get_all_data(
    request: Request,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
    start_date: date | None = Query(None, description="Starting date for filtering transactions"),
    end_date: date | None = Query(None, description="Ending date for filtering transactions"),
    category_id: str | None = Query(None, description="Category for filtering transactions"),
    account_id: str | None = Query(None, description="Account for filtering transactions"),
    transaction_id: str | None = Query(None, description="Transaction ID for filtering transactions"),
    savings_fund_id: str | None = Query(None, description="Savings Fund ID for filtering transactions"),
    search: str | None = Query(None, description="Search term for filtering transactions by merchant or notes"),
    category_type: str | None = Query(None, description="Filter by category type (income, expense, etc)"),
    min_amount: float | None = Query(None, description="Filter by minimum amount value"),
    max_amount: float | None = Query(None, description="Filter by maximum amount value"),
    tag_id: str | None = Query(None, description="Filter by tag ID"),
    merchant: str | None = Query(None, description="Exact merchant names, percent-encoded and comma-separated"),
    months: str | None = Query(None, description="Comma-separated YYYY-MM list; matches any of them"),
    import_batch_id: str | None = Query(None, description="Only transactions from this statement import"),
    one_off: bool | None = Query(None, description="Only transactions marked as one-offs (true) or only the others (false)"),
    limit: int | None = Query(100, ge=1, le=1000, description="Number of items to return (max 1000)"),
    offset: int | None = Query(0, ge=0, description="Number of items to skip")
) -> TransactionsResponse:
    """
    Get all transactions with optional filtering and pagination.

    Returns transactions ordered by date (most recent first).
    """

    try:
        user_supabase_client = get_db_client(user["access_token"])

        transaction_fields = ",".join([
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
            TRANSACTIONS_COLUMNS.LINKED_TRANSACTION_ID.value,
            TRANSACTIONS_COLUMNS.COUNTED_AMOUNT.value,
            TRANSACTIONS_COLUMNS.IS_ONE_OFF.value,
            SHARED_PARTS_EMBED,
        ])

        # Always embed tags (left join — returns [] when none)
        tags_embed = "fct_transaction_tags(tag_id_fk,dim_tags(tags_id_pk,tag_name))"

        needs_type_filter = bool(category_type)
        needs_tag_filter = bool(tag_id)

        if needs_type_filter and needs_tag_filter:
            select_str = f"{transaction_fields}, dim_categories_users!inner(type), fct_transaction_tags!inner(tag_id_fk,dim_tags(tags_id_pk,tag_name))"
        elif needs_type_filter:
            select_str = f"{transaction_fields}, dim_categories_users!inner(type), {tags_embed}"
        elif needs_tag_filter:
            select_str = f"{transaction_fields}, fct_transaction_tags!inner(tag_id_fk,dim_tags(tags_id_pk,tag_name))"
        else:
            select_str = f"{transaction_fields}, {tags_embed}"

        query = user_supabase_client.table("fct_transactions").select(select_str)

        if transaction_id:
            query = query.eq(TRANSACTIONS_COLUMNS.ID.value, transaction_id)

        query = apply_common_filters(
            query, start_date, end_date, category_id, account_id,
            savings_fund_id, category_type, min_amount, max_amount, search, tag_id,
            months=months, import_batch_id=import_batch_id, merchant=merchant, one_off=one_off,
        )

        # Within a day the last added comes first. Rows saved together (a purchase and the withdrawal
        # that pays for it) share created_at; the purchase comes first. The id makes pages stable.
        query = (
            query.order(TRANSACTIONS_COLUMNS.DATE.value, desc=True)
            .order(TRANSACTIONS_COLUMNS.CREATED_AT.value, desc=True)
            .order(TRANSACTIONS_COLUMNS.AMOUNT.value)
            .order(TRANSACTIONS_COLUMNS.ID.value)
        )

        if limit is not None and offset is not None:
            # postgrest-py 2.x's range() end is inclusive: `limit` rows starting at `offset`.
            query = query.range(offset, offset + limit - 1)

        response = query.execute()
        response_data = response.data or []
        _attach_fund_links(user_supabase_client, response_data)

        return TransactionsResponse(
            data=[_build_transaction_data(item) for item in response_data],
            count=len(response_data),
            success=True,
            message="Transactions retrieved successfully"
        )

    except fastapi.HTTPException:
        # A rejected filter value is the caller's problem — don't relabel it as a 500.
        raise
    except Exception as e:
        logger.error(f"Database query failed for get_all_data: {str(e)}")
        logger.info(f"Query parameters - start_date: {start_date}, end_date: {end_date}, category_id: {category_id}, account_id: {account_id}, limit: {limit}, offset: {offset}")

        raise fastapi.HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Database query failed"
        )


def _sync_transaction_tags(client, transaction_id: str, tag_ids: list[int], user_id: str) -> None:
    """Replace junction rows for a transaction with the given tag_ids."""
    client.table("fct_transaction_tags").delete().eq(
        TRANSACTION_TAGS_COLUMNS.TRANSACTION_ID.value, transaction_id
    ).execute()

    if tag_ids:
        rows = [
            {
                TRANSACTION_TAGS_COLUMNS.TRANSACTION_ID.value: transaction_id,
                TRANSACTION_TAGS_COLUMNS.TAG_ID.value: tid,
                TRANSACTION_TAGS_COLUMNS.USER_ID.value: user_id,
            }
            for tid in tag_ids
        ]
        client.table("fct_transaction_tags").insert(rows).execute()


def _transaction_row(transaction: TransactionRequest, user_id: str) -> dict:
    """The fct_transactions row of a request, as JSON values. Tags, the withdrawal and shared parts are saved apart."""
    row: dict = transaction.model_dump(exclude={"tags", "fund_withdrawal", "shared_parts"})
    row[TRANSACTIONS_COLUMNS.USER_ID.value] = user_id
    row[TRANSACTIONS_COLUMNS.AMOUNT.value] = float(transaction.amount)
    row[TRANSACTIONS_COLUMNS.DATE.value] = transaction.date.isoformat()
    if transaction.created_at is not None:
        row[TRANSACTIONS_COLUMNS.CREATED_AT.value] = transaction.created_at.isoformat()
    return row


def _bad_request(detail: str) -> fastapi.HTTPException:
    return fastapi.HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=detail)


def _create_paid_from_fund(
    client, transaction: CreateTransactionRequest, purchase: dict, tag_ids: list[int],
    parts_plan: SharedPartsPlan | None, user_id: str,
) -> TransactionSuccessResponse:
    """
    Save a purchase and the withdrawal from a savings fund that pays for it. Both rows go in one
    insert (one SQL statement), so either both are saved or neither.

    The withdrawal is the same kind of row as one entered under "From fund": positive, on the
    purchase's account, in that account's currency (a fund adds up plain amounts).
    """
    withdrawal = transaction.fund_withdrawal
    assert withdrawal is not None
    if transaction.amount >= 0:
        raise _bad_request("Only a purchase can be paid from a fund.")

    fund_id = withdrawal.savings_fund_id_fk
    try:
        uuid.UUID(fund_id)
    except ValueError as exc:
        raise _bad_request("The savings fund doesn't exist.") from exc
    if fund_id not in fetch_active_fund_ids(client):
        raise _bad_request("The savings fund doesn't exist.")

    # Money in a fund is stored as negative amounts.
    fund_rows = fetch_all_pages(
        client.table("fct_transactions")
        .select(f"{TRANSACTIONS_COLUMNS.ID.value},{TRANSACTIONS_COLUMNS.AMOUNT.value}")
        .eq(TRANSACTIONS_COLUMNS.SAVINGS_FUND_ID.value, fund_id)
        .order(TRANSACTIONS_COLUMNS.ID.value)
    )
    held = -sum((Decimal(str(r[TRANSACTIONS_COLUMNS.AMOUNT.value])) for r in fund_rows), Decimal(0))
    if withdrawal.amount > held:
        raise _bad_request(f"The fund only holds {max(held, Decimal(0)):.2f}.")

    category = (
        client.table("dim_categories_users")
        .select(CATEGORIES_COLUMNS.ID.value)
        .eq(CATEGORIES_COLUMNS.NAME.value, FUND_WITHDRAWAL_CATEGORY)
        .limit(1)
        .execute()
    ).data
    if not category:
        raise _bad_request(f'The "{FUND_WITHDRAWAL_CATEGORY}" category is missing.')

    purchase_id = str(uuid.uuid4())
    rows = [
        {
            **purchase,
            TRANSACTIONS_COLUMNS.ID.value: purchase_id,
            TRANSACTIONS_COLUMNS.LINKED_TRANSACTION_ID.value: None,
        },
        {
            **purchase,
            TRANSACTIONS_COLUMNS.ID.value: str(uuid.uuid4()),
            TRANSACTIONS_COLUMNS.CATEGORY_ID.value: category[0][CATEGORIES_COLUMNS.ID.value],
            TRANSACTIONS_COLUMNS.AMOUNT.value: float(withdrawal.amount),
            TRANSACTIONS_COLUMNS.MERCHANT.value: None,
            TRANSACTIONS_COLUMNS.NOTES.value: withdrawal.notes,
            TRANSACTIONS_COLUMNS.SAVINGS_FUND_ID.value: fund_id,
            TRANSACTIONS_COLUMNS.LINKED_TRANSACTION_ID.value: purchase_id,
        },
    ]
    # created_at has a database default, which a null in the row would override.
    if transaction.created_at is None:
        for row in rows:
            del row[TRANSACTIONS_COLUMNS.CREATED_AT.value]
    inserted = client.table("fct_transactions").insert(rows).execute().data

    if tag_ids or parts_plan:
        try:
            if tag_ids:
                _sync_transaction_tags(client, purchase_id, tag_ids, user_id)
            if parts_plan:
                save_shared_parts(client, parts_plan, purchase_id, user_id)
        except Exception:
            client.table("fct_transactions").delete().in_(
                TRANSACTIONS_COLUMNS.ID.value, [row[TRANSACTIONS_COLUMNS.ID.value] for row in rows]
            ).execute()
            raise

    return TransactionSuccessResponse(
        success=True,
        message="Transaction created successfully",
        data=[TransactionData(**item) for item in inserted],
    )


@router.post("/", response_model=TransactionSuccessResponse)
@limiter.limit(RATE_LIMITS["write"])
async def create_transaction(
    request: Request,
    transaction_data: CreateTransactionRequest,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user)
) -> TransactionSuccessResponse:
    """
    Create a new transaction record. With `fund_withdrawal`, also the withdrawal that pays for it.
    """

    try:
        user_supabase_client = get_db_client(user["access_token"])

        data = _transaction_row(transaction_data, user["user_id"])
        tag_ids = transaction_data.tags or []
        parts_plan = plan_shared_parts(
            user_supabase_client, transaction_data.shared_parts, amount=transaction_data.amount,
            account_id=transaction_data.account_id_fk, category_id=transaction_data.category_id_fk,
            tx_date=transaction_data.date,
        )

        if transaction_data.fund_withdrawal is not None:
            return _create_paid_from_fund(user_supabase_client, transaction_data, data, tag_ids, parts_plan, user["user_id"])

        response = user_supabase_client.table("fct_transactions").insert(data).execute()

        if response.data and tag_ids:
            new_id = response.data[0][TRANSACTIONS_COLUMNS.ID.value]
            _sync_transaction_tags(user_supabase_client, new_id, tag_ids, user["user_id"])

        if response.data and parts_plan:
            new_id = response.data[0][TRANSACTIONS_COLUMNS.ID.value]
            try:
                save_shared_parts(user_supabase_client, parts_plan, new_id, user["user_id"])
            except Exception:
                # Without its parts the whole amount would count as the user's own.
                user_supabase_client.table("fct_transactions").delete().eq(TRANSACTIONS_COLUMNS.ID.value, new_id).execute()
                raise

        return TransactionSuccessResponse(
            success=True,
            message="Transaction created successfully",
            data=[TransactionData(**item) for item in response.data] if response.data else None
        )

    except fastapi.HTTPException:
        raise
    except Exception as e:
        logger.error(f"Transaction creation failed: {str(e)}")
        logger.info(f"Transaction data: {transaction_data}")

        raise fastapi.HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to create transaction"
        )


# Before /{transaction_id}, which would match it too.
@router.put("/one-off", response_model=TransactionSuccessResponse)
@limiter.limit(RATE_LIMITS["write"])
async def mark_one_off(
    request: Request,
    body: OneOffRequest,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user)
) -> TransactionSuccessResponse:
    """
    Mark several transactions as one-offs, or take the mark off. Nothing else on them changes.
    """
    try:
        client = get_db_client(user["access_token"])
        changed = (
            client.table("fct_transactions")
            .update({TRANSACTIONS_COLUMNS.IS_ONE_OFF.value: body.is_one_off})
            .in_(TRANSACTIONS_COLUMNS.ID.value, [str(i) for i in body.transaction_ids])
            .execute()
        ).data or []
        return TransactionSuccessResponse(
            success=True,
            message=f"{len(changed)} transactions updated successfully",
            data=[TransactionData(**item) for item in changed],
        )

    except Exception as e:
        logger.error(f"Marking one-offs failed: {str(e)}")
        raise fastapi.HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to update the transactions"
        )


@router.put("/{transaction_id}", response_model=TransactionSuccessResponse)
@limiter.limit(RATE_LIMITS["write"])
async def update_transaction(
    request: Request,
    transaction_id: str,
    transaction_data: TransactionRequest,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user)
) -> TransactionSuccessResponse:
    """
    Update an existing transaction record by its ID.
    """

    try:
        user_supabase_client = get_db_client(user["access_token"])

        data = _transaction_row(transaction_data, user["user_id"])
        tag_ids = transaction_data.tags or []
        # A client from before one of these fields doesn't send it; that must not erase it.
        for column in (TRANSACTIONS_COLUMNS.MERCHANT.value, TRANSACTIONS_COLUMNS.IS_ONE_OFF.value):
            if column not in transaction_data.model_fields_set:
                del data[column]
        parts_plan = plan_shared_parts(
            user_supabase_client, transaction_data.shared_parts, amount=transaction_data.amount,
            account_id=transaction_data.account_id_fk, category_id=transaction_data.category_id_fk,
            tx_date=transaction_data.date, transaction_id=transaction_id,
        )

        response = user_supabase_client.table("fct_transactions").update(data).eq(TRANSACTIONS_COLUMNS.ID.value, transaction_id).execute()

        _sync_transaction_tags(user_supabase_client, transaction_id, tag_ids, user["user_id"])

        if response.data and parts_plan:
            save_shared_parts(user_supabase_client, parts_plan, transaction_id, user["user_id"])

        return TransactionSuccessResponse(
            success=True,
            message=f"Transaction {transaction_id} updated successfully",
            data=[TransactionData(**item) for item in response.data] if response.data else None
        )

    except fastapi.HTTPException:
        raise
    except Exception as e:
        logger.error(f"Transaction update failed for transaction_id: {transaction_id}")
        logger.info(f"Update data: {transaction_data}, Error: {str(e)}")

        raise fastapi.HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to update transaction"
        )


@router.delete("/{transaction_id}", response_model=TransactionSuccessResponse)
@limiter.limit(RATE_LIMITS["write"])
async def delete_transaction(
    request: Request,
    transaction_id: str,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user)
) -> TransactionSuccessResponse:
    """
    Delete a transaction record by its ID.
    """
    try:
        user_supabase_client = get_db_client(user["access_token"])

        user_supabase_client.table("fct_transactions").delete().eq(TRANSACTIONS_COLUMNS.ID.value, transaction_id).execute()

        return TransactionSuccessResponse(
            success=True,
            message=f"Transaction {transaction_id} deleted successfully",
            data=None
        )

    except Exception as e:
        logger.error(f"Transaction deletion failed for transaction_id: {transaction_id}")
        logger.info(f"Full error details: {str(e)}")

        raise fastapi.HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to delete transaction"
        )
