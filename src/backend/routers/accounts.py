# fastapi
# logging
import logging

import fastapi

# other
import polars as pl
from fastapi import APIRouter, Depends, Query, Request, status

# auth dependencies
from ..auth.auth import api_key_auth, get_current_user

# supabase client
from ..data.database import get_db_client

# Load environment variables
from ..helper.calculations import accounts_calc

# helper
from ..helper.columns import ACCOUNTS_COLUMNS, TRANSACTIONS_COLUMNS
from ..helper.exchange_rates import get_rate

# rate limiting
from ..helper.rate_limiter import RATE_LIMITS, limiter
from ..helper.transaction_filters import fetch_all_pages
from ..schemas.base import AccountData
from ..schemas.requests import AccountRequest, AccountUpdateRequest
from ..schemas.responses import AccountsResponse, AccountSuccessResponse

# ================================================================================================
#                                   Settings and Configuration
# ================================================================================================

# Load environment variables

# Create logger for this module
logger = logging.getLogger(__name__)

# ================================================================================================
#                                   Router Configuration
# ================================================================================================

router = APIRouter()

#? prefix - /accounts

@router.get("/", response_model=AccountsResponse)
@limiter.limit(RATE_LIMITS["read_only"])
async def get_all_accounts(
    request: Request,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
    account_id: int | None = Query(None, description="Optional filtering for only the given account for getting its name"),
    account_name: str | None = Query(None, description="Optional filtering for only the given account for getting its name"),
    base_currency: str | None = Query(None, description="If provided, also return current_balance_base converted into this currency")
) -> AccountsResponse:

    try:
        user_supabase_client = get_db_client(user["access_token"])

        account_fields = ",".join([
            ACCOUNTS_COLUMNS.ID.value,
            ACCOUNTS_COLUMNS.USER_ID.value,
            ACCOUNTS_COLUMNS.NAME.value,
            ACCOUNTS_COLUMNS.TYPE.value,
            ACCOUNTS_COLUMNS.CURRENCY.value,
            ACCOUNTS_COLUMNS.IS_ACTIVE.value,
            ACCOUNTS_COLUMNS.CREATED_AT.value,
            ACCOUNTS_COLUMNS.GROUP_ID.value
        ])
        query = user_supabase_client.table("dim_accounts").select(account_fields)

        if account_id:
            query = query.eq(ACCOUNTS_COLUMNS.ID.value, account_id)
        if account_name:
            query = query.eq(ACCOUNTS_COLUMNS.NAME.value, account_name)
        
        response = query.execute()

        # Fetch transactions for metrics calculation
        # Paged: over 1000 transactions, one request returns only some of them and balances come out wrong.
        transactions = fetch_all_pages(
            user_supabase_client.table("fct_transactions")
            .select(f"{TRANSACTIONS_COLUMNS.ACCOUNT_ID.value},{TRANSACTIONS_COLUMNS.AMOUNT.value},{TRANSACTIONS_COLUMNS.DATE.value}")
            .order(TRANSACTIONS_COLUMNS.ID.value)
        )

        metrics = {}
        if transactions:
            transactions_df = pl.from_dicts(transactions, infer_schema_length=None)
            metrics = accounts_calc.calculate_account_metrics(transactions_df)

        # Merge metrics
        data = []
        for item in response.data:
            acc_id = str(item.get(ACCOUNTS_COLUMNS.ID.value))
            if acc_id in metrics:
                acc_metrics = metrics[acc_id]
                item['current_balance'] = acc_metrics["current_balance"]
                item['net_flow_mtd'] = acc_metrics["net_flow_mtd"]
                item['history_30d'] = acc_metrics.get("history_30d", [])
            else:
                # Default values if no transactions
                item['current_balance'] = 0.0
                item['net_flow_mtd'] = 0.0
                item['history_30d'] = []

            # One rate per account, applied to both figures -- the group card on the accounts
            # page sums these across members to show a combined total in the user's currency.
            rate = get_rate(item.get(ACCOUNTS_COLUMNS.CURRENCY.value), base_currency) if base_currency else None
            item['current_balance_base'] = round(item['current_balance'] * rate, 2) if rate is not None else None
            item['net_flow_mtd_base'] = round(item['net_flow_mtd'] * rate, 2) if rate is not None else None

            data.append(AccountData(**item))

        return AccountsResponse(
            data=data,
            count=len(response.data),
            success=True,
            message="Accounts fetched successfully"
        )

    except Exception as e:
        logger.info(f"Database query failed for get_all_accounts: {str(e)}")
        logger.info(f"Query parameters - account_id: {account_id}, account_name: {account_name}")
        logger.error("Failed to fetch accounts from database")
        
        raise fastapi.HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, 
            detail="Database query failed"
        )
    

@router.post("/", response_model=AccountSuccessResponse)
@limiter.limit(RATE_LIMITS["write"])
async def create_account(
    request: Request,
    account_data: AccountRequest,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user)
) -> AccountSuccessResponse:

    try:
        user_supabase_client = get_db_client(user["access_token"])

        data : dict = account_data.model_dump(exclude_none=True)

        # user_id is optional and will not really be provided, as we can easily get it from the user object from the access token
        if not data.get("user_id"):
            data[ACCOUNTS_COLUMNS.USER_ID.value] = user["user_id"]

        # Convert datetime to ISO string for JSON serialization
        if data.get(ACCOUNTS_COLUMNS.CREATED_AT.value) is not None:
            data[ACCOUNTS_COLUMNS.CREATED_AT.value] = data[ACCOUNTS_COLUMNS.CREATED_AT.value].isoformat()

        response = user_supabase_client.table("dim_accounts").insert(data).execute()
        created = response.data[0] if response.data else {}

        return AccountSuccessResponse(
            success=True,
            message="Account created successfully",
            account_id=created.get(ACCOUNTS_COLUMNS.ID.value),
        )

    except Exception as e:
        logger.info(f"Full error details: {str(e)}")
        logger.error("Account creation failed")
        
        raise fastapi.HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, 
            detail="Failed to create account"
        )
    


@router.put("/{account_id}", response_model=AccountSuccessResponse)
@limiter.limit(RATE_LIMITS["write"])
async def update_account(
    request: Request,
    account_id: str,
    account_data: AccountUpdateRequest,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user)
) -> AccountSuccessResponse:

    try:
        user_supabase_client = get_db_client(user["access_token"])

        # exclude_unset (not exclude_none): a field the client omitted stays untouched, but one
        # sent explicitly as null (e.g. account_group_id_fk to ungroup) is applied as NULL.
        data = account_data.model_dump(exclude_unset=True)

        # user_id is optional and will not really be provided, as we can easily get it from the user object from the access token
        if not data.get(ACCOUNTS_COLUMNS.USER_ID.value):
            data[ACCOUNTS_COLUMNS.USER_ID.value] = user["user_id"]
        
        # Convert datetime to ISO string for JSON serialization
        if data.get(ACCOUNTS_COLUMNS.CREATED_AT.value) is not None:
            data[ACCOUNTS_COLUMNS.CREATED_AT.value] = data[ACCOUNTS_COLUMNS.CREATED_AT.value].isoformat()
            
        user_supabase_client.table("dim_accounts").update(data).eq(ACCOUNTS_COLUMNS.ID.value, account_id).execute()

        return AccountSuccessResponse(
            success=True,
            message="Account updated successfully"
        )

    except Exception as e:
        logger.info(f"Account update failed for account_id: {account_id}")
        logger.info(f"Full error details: {str(e)}")
        logger.error(f"Account update failed for account {account_id}")
        
        raise fastapi.HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, 
            detail="Failed to update account"
        )
    

@router.delete("/{account_id}", response_model=AccountSuccessResponse)
@limiter.limit(RATE_LIMITS["write"])
async def delete_account(
    request: Request,
    account_id: str,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user)
) -> AccountSuccessResponse:
    """
    Delete an account by its ID.

    If the account has associated transactions, it will be soft-deleted
    (account_is_active set to false) instead of hard-deleted.
    """
    try:
        user_supabase_client = get_db_client(user["access_token"])

        tx_amounts = (
            user_supabase_client.table("fct_transactions")
            .select("amount")
            .eq(TRANSACTIONS_COLUMNS.ACCOUNT_ID.value, account_id)
            .execute()
        )
        has_transactions = bool(tx_amounts.data)
        current_balance = sum(tx["amount"] for tx in tx_amounts.data) if tx_amounts.data else 0.0

        if round(current_balance, 2) != 0:
            raise fastapi.HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Cannot delete or deactivate an account with a non-zero balance ({current_balance}). Please transfer the funds first."
            )

        if has_transactions:
            # Soft delete: deactivate
            (
                user_supabase_client.table("dim_accounts")
                .update({ACCOUNTS_COLUMNS.IS_ACTIVE.value: False})
                .eq(ACCOUNTS_COLUMNS.ID.value, account_id)
                .execute()
            )
            return AccountSuccessResponse(
                success=True,
                message=f"Account {account_id} has existing transactions and was deactivated instead of deleted",
            )
        else:
            # Hard delete: safe, no references
            (
                user_supabase_client.table("dim_accounts")
                .delete()
                .eq(ACCOUNTS_COLUMNS.ID.value, account_id)
                .execute()
            )
            return AccountSuccessResponse(
                success=True,
                message=f"Account {account_id} deleted successfully",
            )
    except fastapi.HTTPException:
        raise
    except Exception as e:
        logger.info(f"Account deletion failed for account_id: {account_id}")
        logger.info(f"Full error details: {str(e)}")
        logger.error(f"Account deletion failed for account {account_id}")
        
        raise fastapi.HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, 
            detail="Failed to delete account"
        )

