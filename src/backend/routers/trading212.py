# fastapi
import datetime
import logging
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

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
from ..helper.exchange_rates import get_rate
from ..helper.features import is_feature_enabled
from ..helper.manual_holdings import ManualPortfolio, build_holdings
from ..helper.market_data import DEFAULT_BENCHMARK, get_benchmark, load_benchmark_prices, load_fx_history
from ..helper.rate_limiter import RATE_LIMITS, limiter
from ..helper.trading212_cash_flows import (
    CASH_FLOWS_TABLE,
    load_cash_flows,
    net_deposits_at,
    net_deposits_by_time,
)
from ..helper.trading212_crypto import encrypt_credentials
from ..helper.trading212_metrics import compute_metrics, is_valid_span, span_start, span_year
from ..helper.trading212_orders import ORDERS_TABLE
from ..helper.trading212_positions import convert_positions
from ..helper.trading212_sync import sync_all_connections, sync_one_connection
from ..helper.transaction_filters import fetch_all_pages

# schemas
from ..schemas.base import (
    T212ConnectionData,
    T212HistoryData,
    T212MetricsData,
    T212PositionsData,
    T212SyncStatus,
    T212ValueHistoryPoint,
)
from ..schemas.requests import T212ConnectionRequest
from ..schemas.responses import (
    T212ConnectionResponse,
    T212ConnectionSuccessResponse,
    T212HistoryResponse,
    T212MetricsResponse,
    T212PositionsResponse,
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

SPAN_DAYS: dict[str, int | None] = {
    "7d": 7,
    "1m": 30,
    "3m": 90,
    "1y": 365,
    "all": None,
    # "ytd" handled separately -- start of the current calendar year, not a fixed day count.
}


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
#                                   Read Endpoints
# ================================================================================================

@router.get("/positions", response_model=T212PositionsResponse)
@limiter.limit(RATE_LIMITS["read_only"])
async def get_positions(
    request: Request,
    base_currency: str = Query("CZK", description="Currency to convert position values into"),
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> T212PositionsResponse:
    """
    Latest synced positions snapshot. Converting at read time (rather than at sync time) means
    a stored figure never has to be rewritten when FX rates refresh.

    Mixed denominations in the response, by design:
      * market_value, unrealised_pnl -> base_currency (reported as data.currency)
      * average_price, current_price -> the instrument's own quote currency, reported per
        position as instrument_currency (null when it couldn't be resolved)
    """
    try:
        _require_feature(user["access_token"])
        db = get_db_client(user["access_token"])

        connection = _get_connection_row(db, user["user_id"])
        if connection is None:
            return T212PositionsResponse(
                data=T212PositionsData(positions=[], synced_at=None, currency=None),
                success=True,
                message="No Trading212 connection found.",
            )

        response = (
            db.table(POSITIONS_TABLE)
            .select("*")
            .eq(T212_POSITIONS_COLUMNS.USER_ID_FK.value, user["user_id"])
            .order(T212_POSITIONS_COLUMNS.MARKET_VALUE.value, desc=True)
            .execute()
        )

        rows = response.data or []
        positions = convert_positions(rows, base_currency)

        synced_at = rows[0][T212_POSITIONS_COLUMNS.SYNCED_AT.value] if rows else None

        return T212PositionsResponse(
            data=T212PositionsData(
                positions=positions,
                synced_at=synced_at,
                currency=base_currency,
            ),
            success=True,
            message="Trading212 positions retrieved successfully.",
        )

    except fastapi.HTTPException:
        raise
    except Exception as e:
        logger.error("Failed to fetch Trading212 positions")
        logger.info(f"Error: {str(e)}")
        raise fastapi.HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to fetch Trading212 positions.",
        )


def last_snapshot_per_day(rows: list[dict], zone: datetime.tzinfo) -> list[dict]:
    """
    Collapse value-history rows (ascending by snapshot_at) to each calendar day's last row,
    in chronological order. The day is taken in `zone`, the user's timezone: keyed on the UTC
    date, a sync shortly before UTC midnight belongs to the next local day, so that day would
    plot twice and every other day would show its earliest snapshot instead of its newest.
    """
    rows_by_day: dict[datetime.date, dict] = {}
    for row in rows:
        snapshot = datetime.datetime.fromisoformat(row[T212_VALUE_HISTORY_COLUMNS.SNAPSHOT_AT.value])
        if snapshot.tzinfo is None:
            snapshot = snapshot.replace(tzinfo=datetime.UTC)
        # Overwriting keeps each day's latest row; dicts keep the first insertion's position.
        rows_by_day[snapshot.astimezone(zone).date()] = row
    return list(rows_by_day.values())


@router.get("/history", response_model=T212HistoryResponse)
@limiter.limit(RATE_LIMITS["read_only"])
async def get_history(
    request: Request,
    span: str = Query("3m", description="7d | 1m | 3m | ytd | 1y | all | a year (2025)"),
    base_currency: str = Query("CZK", description="Currency to convert value-history figures into"),
    tz: str = Query("UTC", description="IANA timezone whose calendar days the series is collapsed to"),
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> T212HistoryResponse:
    """
    Portfolio value-history series for the requested span, converted to base_currency at read
    time rather than at sync time, so a historical point doesn't drift when FX rates are
    refreshed later.
    """
    try:
        _require_feature(user["access_token"])
        if not is_valid_span(span, datetime.date.today(), SPAN_DAYS):
            raise fastapi.HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid span. Use one of: 7d, 1m, 3m, ytd, 1y, all, or a year such as 2025.",
            )
        try:
            zone = ZoneInfo(tz)
        except (ZoneInfoNotFoundError, ValueError):
            raise fastapi.HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid timezone.",
            )

        db = get_db_client(user["access_token"])

        query = (
            db.table(VALUE_HISTORY_TABLE)
            .select(
                f"{T212_VALUE_HISTORY_COLUMNS.SNAPSHOT_AT.value},"
                f"{T212_VALUE_HISTORY_COLUMNS.TOTAL_VALUE.value},"
                f"{T212_VALUE_HISTORY_COLUMNS.CASH_VALUE.value},"
                f"{T212_VALUE_HISTORY_COLUMNS.CURRENCY.value}"
            )
            .eq(T212_VALUE_HISTORY_COLUMNS.USER_ID_FK.value, user["user_id"])
        )

        if (year := span_year(span)) is not None:
            # A day of slack on both sides: the series is cut to local days below, in `tz`.
            start = datetime.datetime(year, 1, 1, tzinfo=datetime.UTC) - datetime.timedelta(days=1)
            end = datetime.datetime(year + 1, 1, 1, tzinfo=datetime.UTC) + datetime.timedelta(days=1)
            query = query.gte(T212_VALUE_HISTORY_COLUMNS.SNAPSHOT_AT.value, start.isoformat())
            query = query.lt(T212_VALUE_HISTORY_COLUMNS.SNAPSHOT_AT.value, end.isoformat())
        elif span == "ytd":
            start = datetime.datetime(datetime.date.today().year, 1, 1, tzinfo=datetime.UTC)
            query = query.gte(T212_VALUE_HISTORY_COLUMNS.SNAPSHOT_AT.value, start.isoformat())
        else:
            span_days = SPAN_DAYS.get(span)
            if span_days is not None:
                start = datetime.datetime.now(datetime.UTC) - datetime.timedelta(days=span_days)
                query = query.gte(T212_VALUE_HISTORY_COLUMNS.SNAPSHOT_AT.value, start.isoformat())

        # Paged: several syncs a day pass PostgREST's 1000-row cap within a year, and "all" would
        # then silently stop at the oldest 1000 snapshots.
        history_rows = fetch_all_pages(
            query.order(T212_VALUE_HISTORY_COLUMNS.SNAPSHOT_AT.value).order(T212_VALUE_HISTORY_COLUMNS.ID_PK.value)
        )

        # Syncs run several times a day (cron plus manual runs): one point per local day.
        daily_rows = last_snapshot_per_day(history_rows, zone)
        if (year := span_year(span)) is not None:
            daily_rows = [
                row for row in daily_rows
                if datetime.datetime.fromisoformat(
                    str(row[T212_VALUE_HISTORY_COLUMNS.SNAPSHOT_AT.value]).replace("Z", "+00:00")
                ).astimezone(zone).year == year
            ]

        # Deposits only once the whole list has been read: a half-read history would put the
        # line too low and the gain too high, which is worse than not showing it yet.
        # Each day at its own FX rate (dim_exchange_rates_history), so switching the display
        # currency shows that currency's experience. Falls back to the current rate for any day
        # the history doesn't cover yet -- which is exactly the old behaviour.
        fx = load_fx_history(
            db,
            {base_currency} | {r.get(T212_VALUE_HISTORY_COLUMNS.CURRENCY.value) for r in daily_rows},
            get_rate,
        )

        deposits = None
        connection = _get_connection_row(db, user["user_id"])
        if connection and connection.get(T212_CONNECTION_COLUMNS.CASH_FLOWS_BACKFILLED_AT.value):
            deposits = net_deposits_by_time(
                load_cash_flows(db, user["user_id"]), base_currency, get_rate, rate_on=fx.rate
            )

        points = []
        for row in daily_rows:
            local_day = datetime.datetime.fromisoformat(
                str(row[T212_VALUE_HISTORY_COLUMNS.SNAPSHOT_AT.value]).replace("Z", "+00:00")
            ).astimezone(zone).date()
            rate = fx.rate(row.get(T212_VALUE_HISTORY_COLUMNS.CURRENCY.value), base_currency, local_day)
            cash = row.get(T212_VALUE_HISTORY_COLUMNS.CASH_VALUE.value)
            snapshot_at = row[T212_VALUE_HISTORY_COLUMNS.SNAPSHOT_AT.value]
            points.append(T212ValueHistoryPoint(
                snapshot_at=snapshot_at,
                total_value=float(row[T212_VALUE_HISTORY_COLUMNS.TOTAL_VALUE.value]) * rate,
                cash_value=float(cash) * rate if cash is not None else None,
                net_deposits=net_deposits_at(deposits, snapshot_at) if deposits is not None else None,
            ))

        net_deposits_total = None
        if deposits is not None:
            net_deposits_total = deposits[-1][1] if deposits else 0.0

        return T212HistoryResponse(
            data=T212HistoryData(points=points, currency=base_currency, net_deposits_total=net_deposits_total),
            success=True,
            message="Trading212 value history retrieved successfully.",
        )

    except fastapi.HTTPException:
        raise
    except Exception as e:
        logger.error("Failed to fetch Trading212 value history")
        logger.info(f"Error: {str(e)}")
        raise fastapi.HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to fetch Trading212 value history.",
        )


def load_portfolio_metrics(
    db,
    user_id: str,
    *,
    span: str,
    base_currency: str,
    tz: str,
    benchmark: str,
    risk_free_rate: float | None,
    include_t212: bool = True,
    manual_rows: tuple[list[dict], list[dict], list[dict]] | None = None,
) -> dict:
    """
    Loads what compute_metrics needs and runs it; 400 for a bad span, timezone or benchmark.

    `manual_rows` are the rows of dim_holdings, fct_holding_purchases and fct_holding_prices to
    count in. With include_t212=False they are all there is.
    """
    if not is_valid_span(span, datetime.date.today(), SPAN_DAYS):
        raise fastapi.HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid span. Use one of: 7d, 1m, 3m, ytd, 1y, all, or a year such as 2025.",
        )
    try:
        zone = ZoneInfo(tz)
    except (ZoneInfoNotFoundError, ValueError):
        raise fastapi.HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid timezone.")
    chosen = get_benchmark(benchmark)
    if chosen is None:
        raise fastapi.HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Unknown benchmark.")

    history_rows: list[dict] = []
    cash_flow_rows: list[dict] = []
    position_rows: list[dict] = []
    cash_flows_complete = True
    if include_t212:
        connection = _get_connection_row(db, user_id)
        cash_flows_complete = bool(
            connection and connection.get(T212_CONNECTION_COLUMNS.CASH_FLOWS_BACKFILLED_AT.value)
        )
        # All of the value history: the span is cut in compute_metrics, which also needs the
        # newest snapshot whatever the span. A few thousand narrow rows a year.
        history_rows = fetch_all_pages(
            db.table(VALUE_HISTORY_TABLE)
            .select(
                f"{T212_VALUE_HISTORY_COLUMNS.ID_PK.value},"
                f"{T212_VALUE_HISTORY_COLUMNS.SNAPSHOT_AT.value},"
                f"{T212_VALUE_HISTORY_COLUMNS.TOTAL_VALUE.value},"
                f"{T212_VALUE_HISTORY_COLUMNS.CASH_VALUE.value},"
                f"{T212_VALUE_HISTORY_COLUMNS.REALIZED_PNL.value},"
                f"{T212_VALUE_HISTORY_COLUMNS.CURRENCY.value}"
            )
            .eq(T212_VALUE_HISTORY_COLUMNS.USER_ID_FK.value, user_id)
            .order(T212_VALUE_HISTORY_COLUMNS.SNAPSHOT_AT.value)
            .order(T212_VALUE_HISTORY_COLUMNS.ID_PK.value)
        )
        cash_flow_rows = load_cash_flows(db, user_id) if connection else []
        position_rows = (
            db.table(POSITIONS_TABLE).select("*").eq(T212_POSITIONS_COLUMNS.USER_ID_FK.value, user_id).execute().data
            or []
        )
    holdings = build_holdings(*manual_rows, zone=zone) if manual_rows else []

    currencies = {base_currency, chosen.currency}
    currencies |= {r.get(T212_VALUE_HISTORY_COLUMNS.CURRENCY.value) for r in history_rows}
    currencies |= {r.get(T212_CASH_FLOWS_COLUMNS.CURRENCY.value) for r in cash_flow_rows}
    currencies |= {r.get(T212_POSITIONS_COLUMNS.CURRENCY.value) for r in position_rows}
    currencies |= {holding.currency for holding in holdings}
    fx = load_fx_history(db, {c for c in currencies if c}, get_rate)
    manual = ManualPortfolio(holdings, fx, base_currency) if holdings else None

    today = datetime.datetime.now(zone).date()
    start = span_start(span, today, SPAN_DAYS)
    if start is None:
        first_days = [holding.added_on for holding in holdings]
        if history_rows:
            first = datetime.datetime.fromisoformat(
                str(history_rows[0][T212_VALUE_HISTORY_COLUMNS.SNAPSHOT_AT.value]).replace("Z", "+00:00")
            )
            first_days.append(first.date())
        start = min(first_days, default=None)
    try:
        prices = load_benchmark_prices(db, chosen.symbol, start or today)
    except Exception as e:
        # A missing table (migration not pushed yet) or a read error hides the benchmark only.
        logger.warning(f"Trading212 metrics: benchmark prices unavailable: {e}")
        prices = []

    data: dict = compute_metrics(
        history_rows=history_rows,
        cash_flow_rows=cash_flow_rows,
        cash_flows_complete=cash_flows_complete,
        position_rows=position_rows,
        fx=fx,
        currency=base_currency,
        span=span,
        span_days=SPAN_DAYS,
        tz=tz,
        risk_free=risk_free_rate,
        benchmark=chosen,
        benchmark_prices=prices,
        today=today,
        manual=manual,
    )
    return data


@router.get("/metrics", response_model=T212MetricsResponse)
@limiter.limit(RATE_LIMITS["read_only"])
async def get_metrics(
    request: Request,
    span: str = Query("1y", description="7d | 1m | 3m | ytd | 1y | all"),
    base_currency: str = Query("CZK", description="Display currency"),
    tz: str = Query("UTC", description="IANA timezone whose calendar days the series uses"),
    benchmark: str = Query(DEFAULT_BENCHMARK, description="Benchmark key"),
    risk_free_rate: float | None = Query(
        None, ge=-0.05, le=0.5, description="Yearly risk-free rate as a fraction; default depends on the currency"
    ),
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> T212MetricsResponse:
    """
    Return and risk metrics: all-time XIRR and gain split, plus the span's time-weighted return,
    max drawdown, volatility, Sharpe ratio and a benchmark comparison, with the daily series
    behind them. The arithmetic lives in helper/trading212_metrics.py and helper/portfolio_metrics.py.
    """
    try:
        _require_feature(user["access_token"])
        data = load_portfolio_metrics(
            get_db_client(user["access_token"]),
            user["user_id"],
            span=span,
            base_currency=base_currency,
            tz=tz,
            benchmark=benchmark,
            risk_free_rate=risk_free_rate,
        )
        return T212MetricsResponse(
            data=T212MetricsData(**data),
            success=True,
            message="Trading212 metrics retrieved successfully.",
        )

    except fastapi.HTTPException:
        raise
    except Exception as e:
        logger.error("Failed to compute Trading212 metrics")
        logger.info(f"Error: {str(e)}")
        raise fastapi.HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to compute Trading212 metrics.",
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
