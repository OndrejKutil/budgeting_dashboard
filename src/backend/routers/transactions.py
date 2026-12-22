# fastapi
# logging
import logging

# other
from datetime import date, timedelta

import fastapi
from fastapi import APIRouter, Depends, Query, Request, status

# auth dependencies
from ..auth.auth import api_key_auth, get_current_user
from ..data.database import get_db_client

# Load environment variables
# helper
from ..helper.calculations.years_calc import years_with_data
from ..helper.columns import TRANSACTION_TAGS_COLUMNS, TRANSACTIONS_COLUMNS
from ..helper.merchant_history import INDEX_LOOKBACK_DAYS, build_description_index

# rate limiting
from ..helper.rate_limiter import RATE_LIMITS, limiter
from ..helper.shared_costs_store import (
    SHARED_PARTS_EMBED,
    plan_shared_parts,
    save_shared_parts,
    to_shared_parts,
)
from ..helper.transaction_filters import apply_common_filters, fetch_all_pages, summarise_amounts
from ..schemas.base import TagData, TransactionData
from ..schemas.requests import TransactionRequest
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
    months: str | None = Query(None, description="Comma-separated YYYY-MM list; matches any of them"),
    import_batch_id: str | None = Query(None, description="Only transactions from this statement import"),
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
            months=months, import_batch_id=import_batch_id,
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
    Every description the user has written in the last two years, with how they filed it.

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
                TRANSACTIONS_COLUMNS.NOTES.value,
                TRANSACTIONS_COLUMNS.CATEGORY_ID.value,
                TRANSACTIONS_COLUMNS.ACCOUNT_ID.value,
                TRANSACTIONS_COLUMNS.DATE.value,
            ]))
            .gte(TRANSACTIONS_COLUMNS.DATE.value, since.isoformat())
            .not_.is_(TRANSACTIONS_COLUMNS.NOTES.value, "null")
            .order(TRANSACTIONS_COLUMNS.ID.value)
        )
        index = build_description_index(fetch_all_pages(query), today=date.today())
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
    search: str | None = Query(None, description="Search term for filtering transactions by notes"),
    category_type: str | None = Query(None, description="Filter by category type (income, expense, etc)"),
    min_amount: float | None = Query(None, description="Filter by minimum amount value"),
    max_amount: float | None = Query(None, description="Filter by maximum amount value"),
    tag_id: str | None = Query(None, description="Filter by tag ID"),
    months: str | None = Query(None, description="Comma-separated YYYY-MM list; matches any of them"),
    import_batch_id: str | None = Query(None, description="Only transactions from this statement import"),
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
            TRANSACTIONS_COLUMNS.NOTES.value,
            TRANSACTIONS_COLUMNS.CREATED_AT.value,
            TRANSACTIONS_COLUMNS.SAVINGS_FUND_ID.value,
            TRANSACTIONS_COLUMNS.COUNTED_AMOUNT.value,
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
            months=months, import_batch_id=import_batch_id,
        )

        query = query.order(TRANSACTIONS_COLUMNS.DATE.value, desc=True)

        if limit is not None and offset is not None:
            # postgrest-py 2.x's range() end is inclusive: `limit` rows starting at `offset`.
            query = query.range(offset, offset + limit - 1)

        response = query.execute()
        response_data = response.data or []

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


@router.post("/", response_model=TransactionSuccessResponse)
@limiter.limit(RATE_LIMITS["write"])
async def create_transaction(
    request: Request,
    transaction_data: TransactionRequest,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user)
) -> TransactionSuccessResponse:
    """
    Create a new transaction record.
    """

    try:
        user_supabase_client = get_db_client(user["access_token"])

        data = transaction_data.model_dump()
        tag_ids: list[int] = data.pop("tags") or []
        data.pop("shared_parts")
        parts_plan = plan_shared_parts(
            user_supabase_client, transaction_data.shared_parts, amount=transaction_data.amount,
            account_id=transaction_data.account_id_fk, category_id=transaction_data.category_id_fk,
            tx_date=transaction_data.date,
        )
        data[TRANSACTIONS_COLUMNS.USER_ID.value] = user["user_id"]

        # Convert Decimal to float for JSON serialization
        if data.get(TRANSACTIONS_COLUMNS.AMOUNT.value) is not None:
            data[TRANSACTIONS_COLUMNS.AMOUNT.value] = float(data[TRANSACTIONS_COLUMNS.AMOUNT.value])

        # Convert date to ISO string for JSON serialization
        if data.get(TRANSACTIONS_COLUMNS.DATE.value) is not None:
            data[TRANSACTIONS_COLUMNS.DATE.value] = data[TRANSACTIONS_COLUMNS.DATE.value].isoformat()

        # Convert datetime to ISO string for JSON serialization
        if data.get(TRANSACTIONS_COLUMNS.CREATED_AT.value) is not None:
            data[TRANSACTIONS_COLUMNS.CREATED_AT.value] = data[TRANSACTIONS_COLUMNS.CREATED_AT.value].isoformat()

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

        data = transaction_data.model_dump()
        tag_ids: list[int] = data.pop("tags") or []
        data.pop("shared_parts")
        parts_plan = plan_shared_parts(
            user_supabase_client, transaction_data.shared_parts, amount=transaction_data.amount,
            account_id=transaction_data.account_id_fk, category_id=transaction_data.category_id_fk,
            tx_date=transaction_data.date, transaction_id=transaction_id,
        )
        data[TRANSACTIONS_COLUMNS.USER_ID.value] = user["user_id"]

        # Convert Decimal to float for JSON serialization
        if data.get(TRANSACTIONS_COLUMNS.AMOUNT.value) is not None:
            data[TRANSACTIONS_COLUMNS.AMOUNT.value] = float(data[TRANSACTIONS_COLUMNS.AMOUNT.value])

        # Convert date to ISO string for JSON serialization
        if data.get(TRANSACTIONS_COLUMNS.DATE.value) is not None:
            data[TRANSACTIONS_COLUMNS.DATE.value] = data[TRANSACTIONS_COLUMNS.DATE.value].isoformat()

        # Convert datetime to ISO string for JSON serialization
        if data.get(TRANSACTIONS_COLUMNS.CREATED_AT.value) is not None:
            data[TRANSACTIONS_COLUMNS.CREATED_AT.value] = data[TRANSACTIONS_COLUMNS.CREATED_AT.value].isoformat()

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
