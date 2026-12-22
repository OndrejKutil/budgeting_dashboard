# fastapi
import logging

import fastapi
from fastapi import APIRouter, Depends, Query, Request, status

# auth dependencies
from ..auth.auth import api_key_auth, get_current_user, job_secret_auth

# database
from ..data.database import get_db_client, get_service_db_client
from ..helper import trading212_client as t212

# helpers
from ..helper.columns import (
    T212_CASH_FLOWS_COLUMNS,
    T212_CONNECTION_COLUMNS,
    T212_ORDERS_COLUMNS,
    T212_POSITIONS_COLUMNS,
    T212_VALUE_HISTORY_COLUMNS,
)
from ..helper.features import is_feature_enabled
from ..helper.rate_limiter import RATE_LIMITS, limiter
from ..helper.trading212_cash_flows import (
    CASH_FLOWS_TABLE,
)
from ..helper.trading212_crypto import encrypt_credentials
from ..helper.trading212_orders import ORDERS_TABLE
from ..helper.trading212_sync import sync_all_connections, sync_one_connection

# schemas
from ..schemas.base import (
    T212ConnectionData,
    T212SyncStatus,
)
from ..schemas.requests import T212ConnectionRequest
from ..schemas.responses import (
    T212ConnectionResponse,
    T212ConnectionSuccessResponse,
)

# ================================================================================================
#                                   Settings and Configuration
# ================================================================================================

logger = logging.getLogger(__name__)

router = APIRouter()

#? prefix - /trading212

# Matches the feature_key registered in the migration. Not "trading212" -- that would
# silently desync from the row `is_feature_enabled` actually looks up, and the feature would
# read as permanently off for everyone.
FEATURE_KEY = "t212_integration"

CONNECTION_TABLE = "fct_t212_connection"
POSITIONS_TABLE = "fct_t212_positions"
VALUE_HISTORY_TABLE = "fct_t212_value_history"


def _require_feature(access_token: str) -> None:
    """
    404, not 403: a disabled feature must be indistinguishable from a route that doesn't exist
    at all, so the generic detail text below deliberately doesn't mention Trading212 or
    "feature" -- that alone would leak that the route exists.
    """
    if not is_feature_enabled(access_token, FEATURE_KEY):
        raise fastapi.HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not Found")


def _connection_to_data(row: dict) -> T212ConnectionData:
    raw_status = row.get(T212_CONNECTION_COLUMNS.LAST_SYNC_STATUS.value)
    return T212ConnectionData(
        connected=True,
        last_synced_at=row.get(T212_CONNECTION_COLUMNS.LAST_SYNCED_AT.value),
        last_sync_status=T212SyncStatus(raw_status) if raw_status else None,
        account_currency=row.get(T212_CONNECTION_COLUMNS.ACCOUNT_CURRENCY.value),
    )


def _not_connected() -> T212ConnectionData:
    return T212ConnectionData(connected=False, last_synced_at=None, last_sync_status=None, account_currency=None)


def _get_connection_row(db_client, user_id: str) -> dict | None:
    response = (
        db_client.table(CONNECTION_TABLE)
        .select("*")
        .eq(T212_CONNECTION_COLUMNS.USER_ID_FK.value, user_id)
        .limit(1)
        .execute()
    )
    return response.data[0] if response.data else None


def _validate_key(payload: T212ConnectionRequest) -> dict:
    """The account summary read with this key, or the HTTP error that says why it can't be read."""
    try:
        summary: dict = t212.validate_credentials(payload.api_key, payload.api_secret)
        return summary
    except t212.T212AuthError:
        raise fastapi.HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Trading212 rejected this API key/secret. Check the credentials and try again.",
        )
    except t212.T212RateLimitError:
        raise fastapi.HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Trading212 rate limit hit while validating the key. Try again shortly.",
        )
    except t212.T212ApiError:
        raise fastapi.HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Could not reach Trading212 to validate the key. Try again shortly.",
        )


# ================================================================================================
#                                   Connection Endpoints
# ================================================================================================

@router.get("/connection", response_model=T212ConnectionResponse)
@limiter.limit(RATE_LIMITS["read_only"])
async def get_connection(
    request: Request,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> T212ConnectionResponse:
    """Connection status only -- never returns the stored key/secret, not even masked."""
    try:
        _require_feature(user["access_token"])
        db = get_db_client(user["access_token"])
        row = _get_connection_row(db, user["user_id"])

        return T212ConnectionResponse(
            data=_connection_to_data(row) if row else _not_connected(),
            success=True,
            message="Trading212 connection status retrieved successfully.",
        )

    except fastapi.HTTPException:
        raise
    except Exception as e:
        logger.error("Failed to fetch Trading212 connection status")
        logger.info(f"Error: {str(e)}")
        raise fastapi.HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to fetch Trading212 connection status.",
        )


@router.post("/connection", status_code=status.HTTP_201_CREATED, response_model=T212ConnectionSuccessResponse)
@limiter.limit(RATE_LIMITS["write"])
async def create_connection(
    request: Request,
    payload: T212ConnectionRequest,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> T212ConnectionSuccessResponse:
    """
    Connect a Trading212 account. Validates the key/secret against T212 *before* writing
    anything -- a bad key should fail this request, not surface 30 minutes later in a cron
    log. 409 if a connection already exists; disconnect first to rotate a key.

    Read-only scope cannot be verified in code -- T212 exposes no scope introspection endpoint
    (QUESTIONS.md §2) -- so it is enforced only by this backend never calling a write
    endpoint, and documented as a manual step in the connect UI copy.
    """
    try:
        _require_feature(user["access_token"])
        db = get_db_client(user["access_token"])

        existing = _get_connection_row(db, user["user_id"])
        if existing is not None:
            raise fastapi.HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="A Trading212 connection already exists. Disconnect it before reconnecting.",
            )

        summary = _validate_key(payload)
        encrypted = encrypt_credentials(payload.api_key, payload.api_secret)

        data = {
            T212_CONNECTION_COLUMNS.USER_ID_FK.value: user["user_id"],
            T212_CONNECTION_COLUMNS.CREDENTIALS_CIPHERTEXT.value: encrypted,
            T212_CONNECTION_COLUMNS.ACCOUNT_CURRENCY.value: summary.get("currency"),
        }
        db.table(CONNECTION_TABLE).insert(data).execute()

        return T212ConnectionSuccessResponse(
            success=True,
            message="Trading212 connected successfully. The first sync will run within the next cron cycle, or trigger one manually.",
        )

    except fastapi.HTTPException:
        raise
    except Exception as e:
        logger.error("Failed to create Trading212 connection")
        logger.info(f"Error: {str(e)}")
        raise fastapi.HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to connect Trading212.",
        )


@router.delete("/connection", response_model=T212ConnectionSuccessResponse)
@limiter.limit(RATE_LIMITS["write"])
async def delete_connection(
    request: Request,
    delete_history: bool = Query(
        False, description="Also permanently delete recorded portfolio value history and orders"
    ),
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> T212ConnectionSuccessResponse:
    """
    Always deletes the connection row (and the key with it) and fct_t212_positions, a disposable
    snapshot. fct_t212_value_history (and fct_t212_cash_flows and fct_t212_orders with it) is
    deleted only when delete_history=true -- there is no backfill path for the value history, so this is the one
    irreversible option here.
    """
    try:
        _require_feature(user["access_token"])
        db = get_db_client(user["access_token"])

        existing = _get_connection_row(db, user["user_id"])
        if existing is None:
            raise fastapi.HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="No Trading212 connection found to disconnect.",
            )

        db.table(POSITIONS_TABLE).delete().eq(T212_POSITIONS_COLUMNS.USER_ID_FK.value, user["user_id"]).execute()

        if delete_history:
            db.table(VALUE_HISTORY_TABLE).delete().eq(
                T212_VALUE_HISTORY_COLUMNS.USER_ID_FK.value, user["user_id"]
            ).execute()
            db.table(CASH_FLOWS_TABLE).delete().eq(
                T212_CASH_FLOWS_COLUMNS.USER_ID_FK.value, user["user_id"]
            ).execute()
            db.table(ORDERS_TABLE).delete().eq(T212_ORDERS_COLUMNS.USER_ID.value, user["user_id"]).execute()

        db.table(CONNECTION_TABLE).delete().eq(
            T212_CONNECTION_COLUMNS.ID_PK.value, existing[T212_CONNECTION_COLUMNS.ID_PK.value]
        ).execute()

        return T212ConnectionSuccessResponse(
            success=True,
            message="Trading212 disconnected successfully."
            + (" Portfolio history was also deleted." if delete_history else ""),
        )

    except fastapi.HTTPException:
        raise
    except Exception as e:
        logger.error("Failed to delete Trading212 connection")
        logger.info(f"Error: {str(e)}")
        raise fastapi.HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to disconnect Trading212.",
        )


# ================================================================================================
#                                   Sync Endpoints
# ================================================================================================

@router.post("/sync", response_model=T212ConnectionSuccessResponse)
@limiter.limit(RATE_LIMITS["t212_sync"])
async def manual_sync(
    request: Request,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> T212ConnectionSuccessResponse:
    """
    Manual refresh. Runs the identical sync code path the cron job uses, just scoped to this
    user's own JWT-authenticated client instead of the service-role client. Tightly rate
    limited so this can't be used to burn the cron job's T212 rate-limit budget.
    """
    try:
        _require_feature(user["access_token"])
        db = get_db_client(user["access_token"])

        connection = _get_connection_row(db, user["user_id"])
        if connection is None:
            raise fastapi.HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="No Trading212 connection found. Connect an account first.",
            )

        result_status = sync_one_connection(db, connection)
        refreshed = _get_connection_row(db, user["user_id"])

        messages = {
            "ok": "Trading212 synced successfully.",
            "auth_failed": "Trading212 rejected the stored credentials. Reconnect with a fresh key.",
            "rate_limited": "Trading212 rate limit hit. Try again later.",
            "error": "Trading212 sync failed. It will retry on the next scheduled run.",
        }

        return T212ConnectionSuccessResponse(
            success=result_status == "ok",
            message=messages.get(result_status, "Trading212 sync finished with an unknown status."),
            data=_connection_to_data(refreshed) if refreshed else None,
        )

    except fastapi.HTTPException:
        raise
    except Exception as e:
        logger.error("Manual Trading212 sync failed unexpectedly")
        logger.info(f"Error: {str(e)}")
        raise fastapi.HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Trading212 sync failed unexpectedly.",
        )


@router.post("/sync-all", include_in_schema=False)
@limiter.limit(RATE_LIMITS["health"])
async def cron_sync_all(
    request: Request,
    job_secret: str = Depends(job_secret_auth),
) -> dict[str, int]:
    """
    Cron entry point for the Pi script. Gated on the job secret specifically -- not
    api_key_auth + get_current_user -- so a logged-in user cannot drive this path themselves; see QUESTIONS.md §5 for why this is a dedicated secret rather than
    ADMIN_KEY. Uses the service-role client since this iterates every connected user's row, not
    just one caller's own (mirrors the account-deletion and exchange-rate-cache use of the
    service client). Excluded from the OpenAPI schema -- this isn't a user-facing endpoint.
    """
    service_client = get_service_db_client()
    return dict(sync_all_connections(service_client))
