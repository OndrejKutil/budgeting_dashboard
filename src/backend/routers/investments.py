import datetime
import logging
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import fastapi
from fastapi import APIRouter, Depends, Query, Request, status

# auth
from ..auth.auth import api_key_auth, get_current_user

# database
from ..data.database import get_db_client

# helpers
from ..helper.columns import (
    HOLDING_PRICES_COLUMNS,
    HOLDING_PURCHASES_COLUMNS,
    HOLDING_SETTINGS_COLUMNS,
    HOLDINGS_COLUMNS,
    T212_CASH_FLOWS_COLUMNS,
    T212_CONNECTION_COLUMNS,
    T212_POSITIONS_COLUMNS,
    T212_VALUE_HISTORY_COLUMNS,
)
from ..helper.exchange_rates import get_rate
from ..helper.features import MARKET_DATA, is_feature_enabled
from ..helper.investments import build_overview, merge_settings, targets_add_up
from ..helper.manual_holdings import ManualHolding, ManualPortfolio, build_holdings
from ..helper.market_data import DEFAULT_BENCHMARK, get_benchmark, load_benchmark_prices, load_fx_history
from ..helper.moves_like import guess_moves_like
from ..helper.rate_limiter import RATE_LIMITS, limiter
from ..helper.trading212_cash_flows import load_cash_flows
from ..helper.trading212_metrics import compute_metrics, is_valid_span, span_start
from ..helper.trading212_positions import convert_positions
from ..helper.transaction_filters import fetch_all_pages

# schemas
from ..schemas.investments import (
    Currency,
    HoldingCreateRequest,
    HoldingDetail,
    HoldingDetailResponse,
    HoldingPurchase,
    HoldingSettingsRequest,
    HoldingUpdateRequest,
    InvestmentsData,
    InvestmentsResponse,
    InvestmentsSuccessResponse,
    InvestmentsT212,
    MovesLikeData,
    MovesLikeResponse,
    PerformanceData,
    PerformanceResponse,
)
from .trading212 import (
    CONNECTION_TABLE,
    FEATURE_KEY,
    POSITIONS_TABLE,
    VALUE_HISTORY_TABLE,
)

logger = logging.getLogger(__name__)

router = APIRouter()

#? prefix - /investments

HOLDINGS_TABLE = "dim_holdings"
PURCHASES_TABLE = "fct_holding_purchases"
PRICES_TABLE = "fct_holding_prices"
SETTINGS_TABLE = "dim_holding_settings"

SPAN_DAYS: dict[str, int | None] = {
    "7d": 7,
    "1m": 30,
    "3m": 90,
    "1y": 365,
    "all": None,
    # "ytd" handled separately -- start of the current calendar year, not a fixed day count.
}


# ================================================================================================
#                                   Database helpers
# ================================================================================================

def _failed(action: str, error: Exception) -> fastapi.HTTPException:
    logger.error(f"Failed to {action}")
    logger.info(f"Error: {error}")
    return fastapi.HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=f"Failed to {action}.")


def _manual_rows(db, user_id: str) -> tuple[list[dict], list[dict], list[dict]]:
    """Every row of the user's typed-in holdings, their purchases and their prices."""
    holdings = fetch_all_pages(
        db.table(HOLDINGS_TABLE)
        .select("*")
        .eq(HOLDINGS_COLUMNS.USER_ID.value, user_id)
        .order(HOLDINGS_COLUMNS.CREATED_AT.value)
        .order(HOLDINGS_COLUMNS.ID.value)
    )
    if not holdings:
        return [], [], []
    purchases = fetch_all_pages(
        db.table(PURCHASES_TABLE)
        .select("*")
        .eq(HOLDING_PURCHASES_COLUMNS.USER_ID.value, user_id)
        .order(HOLDING_PURCHASES_COLUMNS.ID.value)
    )
    prices = fetch_all_pages(
        db.table(PRICES_TABLE)
        .select("*")
        .eq(HOLDING_PRICES_COLUMNS.USER_ID.value, user_id)
        .order(HOLDING_PRICES_COLUMNS.HOLDING_ID.value)
        .order(HOLDING_PRICES_COLUMNS.DATE.value)
    )
    return holdings, purchases, prices


def _settings_by_key(db, user_id: str) -> dict[str, dict]:
    rows = fetch_all_pages(
        db.table(SETTINGS_TABLE)
        .select("*")
        .eq(HOLDING_SETTINGS_COLUMNS.USER_ID.value, user_id)
        .order(HOLDING_SETTINGS_COLUMNS.HOLDING_KEY.value)
    )
    return {row[HOLDING_SETTINGS_COLUMNS.HOLDING_KEY.value]: row for row in rows}


def _connection(db, access_token: str, user_id: str) -> tuple[bool, dict | None]:
    """(Trading 212 is offered to this user, their connection if there is one)."""
    if not is_feature_enabled(access_token, FEATURE_KEY):
        return False, None
    rows = (
        db.table(CONNECTION_TABLE).select("*").eq(T212_CONNECTION_COLUMNS.USER_ID_FK.value, user_id).limit(1).execute().data
    )
    return True, rows[0] if rows else None


def _t212_cash(db, user_id: str, currency: str) -> float:
    rows = (
        db.table(VALUE_HISTORY_TABLE)
        .select(f"{T212_VALUE_HISTORY_COLUMNS.CASH_VALUE.value},{T212_VALUE_HISTORY_COLUMNS.CURRENCY.value}")
        .eq(T212_VALUE_HISTORY_COLUMNS.USER_ID_FK.value, user_id)
        .order(T212_VALUE_HISTORY_COLUMNS.SNAPSHOT_AT.value, desc=True)
        .limit(1)
        .execute()
        .data
    )
    if not rows:
        return 0.0
    cash = float(rows[0][T212_VALUE_HISTORY_COLUMNS.CASH_VALUE.value] or 0.0)
    rate: float = get_rate(rows[0].get(T212_VALUE_HISTORY_COLUMNS.CURRENCY.value), currency)
    return cash * rate


def _load_overview(db, access_token: str, user_id: str, currency: str) -> InvestmentsData:
    available, connection = _connection(db, access_token, user_id)
    position_rows: list[dict] = []
    cash = 0.0
    if connection:
        position_rows = (
            db.table(POSITIONS_TABLE).select("*").eq(T212_POSITIONS_COLUMNS.USER_ID_FK.value, user_id).execute().data or []
        )
        cash = _t212_cash(db, user_id, currency)

    holdings = build_holdings(*_manual_rows(db, user_id), zone=datetime.UTC)
    fx = load_fx_history(db, {currency} | {holding.currency for holding in holdings}, get_rate)
    return build_overview(
        currency=currency,
        positions=convert_positions(position_rows, currency),
        isins={
            row[T212_POSITIONS_COLUMNS.TICKER.value]: row.get(T212_POSITIONS_COLUMNS.ISIN.value) for row in position_rows
        },
        manual=ManualPortfolio(holdings, fx, currency),
        settings=_settings_by_key(db, user_id),
        cash=cash,
        t212=InvestmentsT212(
            available=available,
            connected=connection is not None,
            last_synced_at=connection.get(T212_CONNECTION_COLUMNS.LAST_SYNCED_AT.value) if connection else None,
            status=connection.get(T212_CONNECTION_COLUMNS.LAST_SYNC_STATUS.value) if connection else None,
        ),
        today=datetime.datetime.now(datetime.UTC).date(),
    )


def _load_performance(
    db,
    user_id: str,
    *,
    span: str,
    base_currency: str,
    tz: str,
    benchmark: str,
    risk_free_rate: float | None,
    connection: dict | None,
    show_benchmark: bool,
) -> dict:
    """Loads what compute_metrics needs and runs it; 400 for a bad span, timezone or benchmark."""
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
    if connection:
        cash_flows_complete = bool(connection.get(T212_CONNECTION_COLUMNS.CASH_FLOWS_BACKFILLED_AT.value))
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
        cash_flow_rows = load_cash_flows(db, user_id)
        position_rows = (
            db.table(POSITIONS_TABLE).select("*").eq(T212_POSITIONS_COLUMNS.USER_ID_FK.value, user_id).execute().data
            or []
        )
    holdings = build_holdings(*_manual_rows(db, user_id), zone=zone)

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
        prices = load_benchmark_prices(db, chosen.symbol, start or today) if show_benchmark else []
    except Exception as e:
        # A read error hides the benchmark only.
        logger.warning(f"Investments: benchmark prices unavailable: {e}")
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


def _load_holding(db, user_id: str, holding_id: str) -> ManualHolding:
    """One typed-in holding with everything on it, or 404."""
    rows = (
        db.table(HOLDINGS_TABLE)
        .select("*")
        .eq(HOLDINGS_COLUMNS.USER_ID.value, user_id)
        .eq(HOLDINGS_COLUMNS.ID.value, holding_id)
        .execute()
        .data
    )
    if not rows:
        raise fastapi.HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Holding not found.")
    purchases = fetch_all_pages(
        db.table(PURCHASES_TABLE)
        .select("*")
        .eq(HOLDING_PURCHASES_COLUMNS.HOLDING_ID.value, holding_id)
        .order(HOLDING_PURCHASES_COLUMNS.ID.value)
    )
    prices = fetch_all_pages(
        db.table(PRICES_TABLE)
        .select("*")
        .eq(HOLDING_PRICES_COLUMNS.HOLDING_ID.value, holding_id)
        .order(HOLDING_PRICES_COLUMNS.DATE.value)
    )
    return build_holdings(rows, purchases, prices, zone=datetime.UTC)[0]


def _check_dates(purchases: list[HoldingPurchase]) -> None:
    # A day of slack: the user's today can be ahead of the server's.
    latest = datetime.datetime.now(datetime.UTC).date() + datetime.timedelta(days=1)
    if any(purchase.bought_on > latest for purchase in purchases):
        raise fastapi.HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="A purchase can't be in the future."
        )


def _insert_purchases(db, user_id: str, holding_id: str, purchases: list[HoldingPurchase]) -> None:
    db.table(PURCHASES_TABLE).insert([
        {
            HOLDING_PURCHASES_COLUMNS.HOLDING_ID.value: holding_id,
            HOLDING_PURCHASES_COLUMNS.USER_ID.value: user_id,
            HOLDING_PURCHASES_COLUMNS.QUANTITY.value: purchase.quantity,
            HOLDING_PURCHASES_COLUMNS.PRICE.value: purchase.price,
            HOLDING_PURCHASES_COLUMNS.BOUGHT_ON.value: purchase.bought_on.isoformat(),
        }
        for purchase in purchases
    ]).execute()


def _save_price(db, user_id: str, holding_id: str, price: float) -> None:
    """Today's price; saving twice in a day keeps the last one."""
    db.table(PRICES_TABLE).upsert(
        {
            HOLDING_PRICES_COLUMNS.HOLDING_ID.value: holding_id,
            HOLDING_PRICES_COLUMNS.DATE.value: datetime.datetime.now(datetime.UTC).date().isoformat(),
            HOLDING_PRICES_COLUMNS.USER_ID.value: user_id,
            HOLDING_PRICES_COLUMNS.PRICE.value: price,
        },
        on_conflict=f"{HOLDING_PRICES_COLUMNS.HOLDING_ID.value},{HOLDING_PRICES_COLUMNS.DATE.value}",
    ).execute()


def _save_settings(db, user_id: str, settings: list[dict]) -> None:
    now = datetime.datetime.now(datetime.UTC).isoformat()
    db.table(SETTINGS_TABLE).upsert(
        [
            {**setting, HOLDING_SETTINGS_COLUMNS.USER_ID.value: user_id, HOLDING_SETTINGS_COLUMNS.UPDATED_AT.value: now}
            for setting in settings
        ],
        on_conflict=f"{HOLDING_SETTINGS_COLUMNS.USER_ID.value},{HOLDING_SETTINGS_COLUMNS.HOLDING_KEY.value}",
    ).execute()


# ================================================================================================
#                                   Read Endpoints
# ================================================================================================

@router.get("/", response_model=InvestmentsResponse)
@limiter.limit(RATE_LIMITS["read_only"])
async def get_investments(
    request: Request,
    currency: Currency = Query("CZK", description="Display currency"),
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> InvestmentsResponse:
    """Everything the user holds now: Trading 212 positions and typed-in holdings, largest first."""
    try:
        db = get_db_client(user["access_token"])
        return InvestmentsResponse(
            data=_load_overview(db, user["access_token"], user["user_id"], currency),
            success=True,
            message="Investments retrieved successfully.",
        )
    except fastapi.HTTPException:
        raise
    except Exception as e:
        raise _failed("load investments", e)


@router.get("/performance", response_model=PerformanceResponse)
@limiter.limit(RATE_LIMITS["read_only"])
async def get_performance(
    request: Request,
    span: str = Query("1y", description="7d | 1m | 3m | ytd | 1y | all | a year (2025)"),
    currency: Currency = Query("CZK", description="Display currency"),
    tz: str = Query("UTC", description="IANA timezone whose calendar days the series uses"),
    benchmark: str = Query(DEFAULT_BENCHMARK, description="Benchmark key"),
    risk_free_rate: float | None = Query(
        None, ge=-0.05, le=0.5, description="Yearly risk-free rate as a fraction; default depends on the currency"
    ),
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> PerformanceResponse:
    """
    Value, money paid in and return over the span, for Trading 212 and typed-in holdings together.
    """
    try:
        db = get_db_client(user["access_token"])
        _, connection = _connection(db, user["access_token"], user["user_id"])
        data = _load_performance(
            db,
            user["user_id"],
            span=span,
            base_currency=currency,
            tz=tz,
            benchmark=benchmark,
            risk_free_rate=risk_free_rate,
            connection=connection,
            show_benchmark=is_feature_enabled(user["access_token"], MARKET_DATA),
        )
        return PerformanceResponse(
            data=PerformanceData(**data), success=True, message="Performance retrieved successfully."
        )
    except fastapi.HTTPException:
        raise
    except Exception as e:
        raise _failed("load investment performance", e)


@router.get("/moves-like", response_model=MovesLikeResponse)
@limiter.limit(RATE_LIMITS["read_only"])
async def get_moves_like(
    request: Request,
    name: str = Query(..., min_length=1, max_length=120),
    ticker: str | None = Query(None, max_length=20),
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> MovesLikeResponse:
    """The index a holding with this name most likely follows, to fill in the form."""
    return MovesLikeResponse(
        data=MovesLikeData(moves_like=guess_moves_like(name, ticker)),
        success=True,
        message="Index guessed successfully.",
    )


# ================================================================================================
#                                   Typed-in Holdings
# ================================================================================================

@router.get("/holdings/{holding_id}", response_model=HoldingDetailResponse)
@limiter.limit(RATE_LIMITS["read_only"])
async def get_holding(
    request: Request,
    holding_id: UUID,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> HoldingDetailResponse:
    """A typed-in holding as entered: its purchases and price in its own currency."""
    try:
        db = get_db_client(user["access_token"])
        holding = _load_holding(db, user["user_id"], str(holding_id))
        setting = _settings_by_key(db, user["user_id"]).get(f"manual:{holding.id}", {})
        return HoldingDetailResponse(
            data=HoldingDetail(
                id=holding.id,
                name=holding.name,
                ticker=holding.ticker,
                currency=holding.currency,
                current_price=holding.price_on(datetime.date.max),
                moves_like=setting.get(HOLDING_SETTINGS_COLUMNS.MOVES_LIKE.value)
                or guess_moves_like(holding.name, holding.ticker),
                purchases=[
                    HoldingPurchase(bought_on=bought_on, quantity=quantity, price=price)
                    for bought_on, quantity, price in holding.purchases
                ],
            ),
            success=True,
            message="Holding retrieved successfully.",
        )
    except fastapi.HTTPException:
        raise
    except Exception as e:
        raise _failed("load the holding", e)


@router.post("/holdings", response_model=InvestmentsSuccessResponse, status_code=status.HTTP_201_CREATED)
@limiter.limit(RATE_LIMITS["write"])
async def create_holding(
    request: Request,
    payload: HoldingCreateRequest,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> InvestmentsSuccessResponse:
    """Add a holding by hand, with its purchases and today's price."""
    _check_dates(payload.purchases)
    try:
        db = get_db_client(user["access_token"])
        created = db.table(HOLDINGS_TABLE).insert({
            HOLDINGS_COLUMNS.USER_ID.value: user["user_id"],
            HOLDINGS_COLUMNS.NAME.value: payload.name,
            HOLDINGS_COLUMNS.TICKER.value: payload.ticker,
            HOLDINGS_COLUMNS.CURRENCY.value: payload.currency,
        }).execute()
        holding_id = str(created.data[0][HOLDINGS_COLUMNS.ID.value])
        try:
            _insert_purchases(db, user["user_id"], holding_id, payload.purchases)
            _save_price(db, user["user_id"], holding_id, payload.current_price)
            if payload.moves_like:
                _save_settings(db, user["user_id"], [{
                    HOLDING_SETTINGS_COLUMNS.HOLDING_KEY.value: f"manual:{holding_id}",
                    HOLDING_SETTINGS_COLUMNS.MOVES_LIKE.value: payload.moves_like,
                }])
        except Exception:
            # Never leave a holding without purchases behind; they go with it.
            db.table(HOLDINGS_TABLE).delete().eq(HOLDINGS_COLUMNS.ID.value, holding_id).execute()
            raise
        return InvestmentsSuccessResponse(success=True, message="Holding added successfully.")
    except fastapi.HTTPException:
        raise
    except Exception as e:
        raise _failed("add the holding", e)


@router.put("/holdings/{holding_id}", response_model=InvestmentsSuccessResponse)
@limiter.limit(RATE_LIMITS["write"])
async def update_holding(
    request: Request,
    holding_id: UUID,
    payload: HoldingUpdateRequest,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> InvestmentsSuccessResponse:
    """Replace a typed-in holding: name, purchases and today's price."""
    _check_dates(payload.purchases)
    try:
        db = get_db_client(user["access_token"])
        key = str(holding_id)
        _load_holding(db, user["user_id"], key)
        old_ids = [
            row[HOLDING_PURCHASES_COLUMNS.ID.value]
            for row in fetch_all_pages(
                db.table(PURCHASES_TABLE)
                .select(HOLDING_PURCHASES_COLUMNS.ID.value)
                .eq(HOLDING_PURCHASES_COLUMNS.HOLDING_ID.value, key)
                .order(HOLDING_PURCHASES_COLUMNS.ID.value)
            )
        ]
        db.table(HOLDINGS_TABLE).update({
            HOLDINGS_COLUMNS.NAME.value: payload.name,
            HOLDINGS_COLUMNS.TICKER.value: payload.ticker,
        }).eq(HOLDINGS_COLUMNS.ID.value, key).execute()
        # Written before the old ones go, so a failure halfway never loses the purchases.
        _insert_purchases(db, user["user_id"], key, payload.purchases)
        for i in range(0, len(old_ids), 100):
            db.table(PURCHASES_TABLE).delete().in_(HOLDING_PURCHASES_COLUMNS.ID.value, old_ids[i:i + 100]).execute()
        _save_price(db, user["user_id"], key, payload.current_price)
        _save_settings(db, user["user_id"], [{
            HOLDING_SETTINGS_COLUMNS.HOLDING_KEY.value: f"manual:{key}",
            HOLDING_SETTINGS_COLUMNS.MOVES_LIKE.value: payload.moves_like,
        }])
        return InvestmentsSuccessResponse(success=True, message="Holding updated successfully.")
    except fastapi.HTTPException:
        raise
    except Exception as e:
        raise _failed("update the holding", e)


@router.delete("/holdings/{holding_id}", response_model=InvestmentsSuccessResponse)
@limiter.limit(RATE_LIMITS["write"])
async def delete_holding(
    request: Request,
    holding_id: UUID,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> InvestmentsSuccessResponse:
    """Delete a typed-in holding with its purchases, prices and settings."""
    try:
        db = get_db_client(user["access_token"])
        key = str(holding_id)
        _load_holding(db, user["user_id"], key)
        db.table(HOLDINGS_TABLE).delete().eq(HOLDINGS_COLUMNS.ID.value, key).execute()
        db.table(SETTINGS_TABLE).delete().eq(HOLDING_SETTINGS_COLUMNS.USER_ID.value, user["user_id"]).eq(
            HOLDING_SETTINGS_COLUMNS.HOLDING_KEY.value, f"manual:{key}"
        ).execute()
        return InvestmentsSuccessResponse(success=True, message="Holding deleted successfully.")
    except fastapi.HTTPException:
        raise
    except Exception as e:
        raise _failed("delete the holding", e)


# ================================================================================================
#                                   Settings
# ================================================================================================

@router.put("/settings", response_model=InvestmentsSuccessResponse)
@limiter.limit(RATE_LIMITS["write"])
async def update_settings(
    request: Request,
    payload: HoldingSettingsRequest,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> InvestmentsSuccessResponse:
    """
    Target shares and "moves like" of several holdings at once. After the change the targets of
    everything held must add up to 100 %, or none may be set.
    """
    try:
        db = get_db_client(user["access_token"])
        data = _load_overview(db, user["access_token"], user["user_id"], "CZK")
        held = {holding.key for holding in data.holdings}
        if any(item.key not in held for item in payload.holdings):
            raise fastapi.HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Holding not found.")

        stored = _settings_by_key(db, user["user_id"])
        changed = merge_settings(stored, payload.holdings)
        if any("target_pct" in item.model_fields_set for item in payload.holdings):
            after = {**stored, **changed}
            targets = [after.get(key, {}).get(HOLDING_SETTINGS_COLUMNS.TARGET_PCT.value) for key in held]
            if not targets_add_up(targets):
                raise fastapi.HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail="Targets must add up to 100%, or all be empty.",
                )
        _save_settings(db, user["user_id"], list(changed.values()))
        return InvestmentsSuccessResponse(success=True, message="Settings saved successfully.")
    except fastapi.HTTPException:
        raise
    except Exception as e:
        raise _failed("save the settings", e)
