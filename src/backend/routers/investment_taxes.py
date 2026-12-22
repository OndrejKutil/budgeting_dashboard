"""The tax tab of the Investments page: Czech rules for selling securities, see helper/investment_tax.py."""

import datetime
import logging
from collections import defaultdict
from decimal import Decimal
from zoneinfo import ZoneInfo

import fastapi
from fastapi import APIRouter, Depends, File, Request, UploadFile, status

from ..auth.auth import api_key_auth, get_current_user
from ..data.database import get_db_client
from ..helper import trading212_client as t212
from ..helper.columns import (
    HOLDING_PRICES_COLUMNS,
    HOLDING_PURCHASES_COLUMNS,
    HOLDINGS_COLUMNS,
    T212_CONNECTION_COLUMNS,
    T212_ORDERS_COLUMNS,
    T212_POSITIONS_COLUMNS,
)
from ..helper.exchange_rates import get_rate
from ..helper.features import is_feature_enabled
from ..helper.investment_tax import Holding, Order, build_overview, market_of
from ..helper.market_data import FxHistory, load_fx_history
from ..helper.rate_limiter import RATE_LIMITS, limiter
from ..helper.trading212_crypto import encrypt_credentials
from ..helper.trading212_orders import (
    OrdersFileError,
    load_orders,
    parse_csv,
    parse_time,
    store_csv_rows,
)
from ..helper.trading212_positions import convert_positions, display_ticker
from ..helper.trading212_sync import sync_one_connection
from ..helper.transaction_filters import fetch_all_pages
from ..schemas.base import TaxOverviewData, TaxT212Data, TaxUploadData
from ..schemas.requests import T212ConnectionRequest
from ..schemas.responses import MessageResponse, TaxOverviewResponse, TaxUploadResponse
from .trading212 import (
    CONNECTION_TABLE,
    FEATURE_KEY,
    POSITIONS_TABLE,
    _get_connection_row,
    _require_feature,
    _validate_key,
)

logger = logging.getLogger(__name__)

router = APIRouter()

#? This router prefix is /investments/tax

CURRENCY = "CZK"
CZECH_TIME = ZoneInfo("Europe/Prague")

MAX_FILES = 20
MAX_FILE_BYTES = 5 * 1024 * 1024


# ================================================================================================
#                                           Helpers
# ================================================================================================

def _t212_orders(rows: list[dict], fx: FxHistory) -> list[Order]:
    orders = []
    for row in rows:
        traded_at = parse_time(row[T212_ORDERS_COLUMNS.FILLED_AT.value])
        isin = row[T212_ORDERS_COLUMNS.ISIN.value]
        rate = fx.rate(row[T212_ORDERS_COLUMNS.CURRENCY.value], CURRENCY, traded_at.date())
        orders.append(Order(
            security=isin,
            ticker=display_ticker(row[T212_ORDERS_COLUMNS.TICKER.value]),
            side=row[T212_ORDERS_COLUMNS.SIDE.value],
            quantity=Decimal(str(row[T212_ORDERS_COLUMNS.QUANTITY.value])),
            total_czk=float(row[T212_ORDERS_COLUMNS.TOTAL.value]) * rate,
            traded_at=traded_at,
            market=market_of(isin, row[T212_ORDERS_COLUMNS.PRICE_CURRENCY.value]),
        ))
    return orders


def _t212_holdings(position_rows: list[dict], order_rows: list[dict]) -> list[Holding]:
    """
    Positions as holdings. The same security bought on two exchanges is two positions but one
    holding, because the oldest-first rule doesn't care where a piece was bought.
    """
    isin_by_ticker = {
        display_ticker(row[T212_ORDERS_COLUMNS.TICKER.value]): row[T212_ORDERS_COLUMNS.ISIN.value]
        for row in order_rows
    }
    groups: dict[str, list] = defaultdict(list)
    for row, position in zip(position_rows, convert_positions(position_rows, CURRENCY), strict=True):
        security = (
            row.get(T212_POSITIONS_COLUMNS.ISIN.value)
            or isin_by_ticker.get(display_ticker(position.ticker))
            or position.ticker
        )
        groups[security].append(position)

    holdings = []
    for security, positions in groups.items():
        largest = max(positions, key=lambda p: p.market_value)
        holdings.append(Holding(
            key=f"t212:{largest.ticker}",
            security=security,
            ticker=largest.display_ticker,
            name=largest.instrument_name or largest.display_ticker,
            quantity=sum((Decimal(str(p.quantity)) for p in positions), Decimal(0)),
            value_czk=sum(p.market_value for p in positions),
        ))
    return holdings


def _typed_in(
    holding_rows: list[dict], purchase_rows: list[dict], price_rows: list[dict], fx: FxHistory
) -> tuple[list[Holding], list[Order]]:
    """Holdings typed in by hand. price_rows oldest first; without any, the last paid price is used."""
    purchases: dict[str, list[dict]] = defaultdict(list)
    for row in purchase_rows:
        purchases[row[HOLDING_PURCHASES_COLUMNS.HOLDING_ID.value]].append(row)
    prices = {row[HOLDING_PRICES_COLUMNS.HOLDING_ID.value]: row[HOLDING_PRICES_COLUMNS.PRICE.value] for row in price_rows}

    holdings, orders = [], []
    for row in holding_rows:
        holding_id = row[HOLDINGS_COLUMNS.ID.value]
        bought = sorted(purchases[holding_id], key=lambda p: p[HOLDING_PURCHASES_COLUMNS.BOUGHT_ON.value])
        if not bought:
            continue
        currency = row[HOLDINGS_COLUMNS.CURRENCY.value]
        name = row[HOLDINGS_COLUMNS.NAME.value]
        ticker = row[HOLDINGS_COLUMNS.TICKER.value] or name
        key = f"manual:{holding_id}"
        total = Decimal(0)
        for purchase in bought:
            quantity = Decimal(str(purchase[HOLDING_PURCHASES_COLUMNS.QUANTITY.value]))
            day = datetime.date.fromisoformat(purchase[HOLDING_PURCHASES_COLUMNS.BOUGHT_ON.value])
            paid = float(quantity) * float(purchase[HOLDING_PURCHASES_COLUMNS.PRICE.value])
            total += quantity
            orders.append(Order(
                security=key, ticker=ticker, side="buy", quantity=quantity,
                total_czk=paid * fx.rate(currency, CURRENCY, day),
                traded_at=datetime.datetime.combine(day, datetime.time(), datetime.UTC),
                market=market_of(None, currency),
            ))
        price = prices.get(holding_id, bought[-1][HOLDING_PURCHASES_COLUMNS.PRICE.value])
        holdings.append(Holding(
            key=key, security=key, ticker=ticker, name=name, quantity=total,
            value_czk=float(total) * float(price) * get_rate(currency, CURRENCY),
        ))
    return holdings, orders


def _load_typed_in(db, user_id: str) -> tuple[list[dict], list[dict], list[dict]]:
    holdings = fetch_all_pages(
        db.table("dim_holdings").select("*")
        .eq(HOLDINGS_COLUMNS.USER_ID.value, user_id).order(HOLDINGS_COLUMNS.ID.value)
    )
    if not holdings:
        return [], [], []
    purchases = fetch_all_pages(
        db.table("fct_holding_purchases").select("*")
        .eq(HOLDING_PURCHASES_COLUMNS.USER_ID.value, user_id).order(HOLDING_PURCHASES_COLUMNS.ID.value)
    )
    prices = fetch_all_pages(
        db.table("fct_holding_prices").select("*")
        .eq(HOLDING_PRICES_COLUMNS.USER_ID.value, user_id)
        .order(HOLDING_PRICES_COLUMNS.DATE.value).order(HOLDING_PRICES_COLUMNS.HOLDING_ID.value)
    )
    return holdings, purchases, prices


# ================================================================================================
#                                           Endpoints
# ================================================================================================

@router.get("/overview", response_model=TaxOverviewResponse)
@limiter.limit(RATE_LIMITS["read_only"])
def get_tax_overview(
    request: Request,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> TaxOverviewResponse:
    """
    What was sold this year against the 100 000 Kč limit, which purchases become tax-free next, and
    what is left of every purchase. Always in CZK, because the rules are Czech.
    """
    try:
        db = get_db_client(user["access_token"])
        user_id = user["user_id"]
        available = is_feature_enabled(user["access_token"], FEATURE_KEY)
        connection = _get_connection_row(db, user_id) if available else None
        order_rows = load_orders(db, user_id) if available else []
        position_rows = (
            db.table(POSITIONS_TABLE).select("*")
            .eq(T212_POSITIONS_COLUMNS.USER_ID_FK.value, user_id).execute().data or []
            if connection else []
        )
        holding_rows, purchase_rows, price_rows = _load_typed_in(db, user_id)

        currencies = {row[T212_ORDERS_COLUMNS.CURRENCY.value] for row in order_rows}
        currencies |= {row[HOLDINGS_COLUMNS.CURRENCY.value] for row in holding_rows}
        fx = load_fx_history(db, currencies | {CURRENCY}, get_rate)
        typed_in, typed_in_orders = _typed_in(holding_rows, purchase_rows, price_rows, fx)

        overview = build_overview(
            _t212_holdings(position_rows, order_rows) + typed_in,
            _t212_orders(order_rows, fx) + typed_in_orders,
            datetime.datetime.now(CZECH_TIME).date(),
            check_closed=bool(connection and connection.get(T212_CONNECTION_COLUMNS.LAST_SYNCED_AT.value)),
        )
        orders_error = connection.get(T212_CONNECTION_COLUMNS.ORDERS_ERROR.value) if connection else None
        return TaxOverviewResponse(
            data=TaxOverviewData(**overview, t212=TaxT212Data(
                available=available,
                connected=connection is not None,
                orders_error=orders_error,
                reading=connection is not None and orders_error is None and bool(
                    connection.get(T212_CONNECTION_COLUMNS.ORDERS_CURSOR.value)
                    or not connection.get(T212_CONNECTION_COLUMNS.ORDERS_BACKFILLED_AT.value)
                ),
            )),
            success=True,
            message="Tax overview retrieved successfully.",
        )

    except fastapi.HTTPException:
        raise
    except Exception as e:
        logger.error("Failed to compute the tax overview")
        logger.info(f"Error: {str(e)}")
        raise fastapi.HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to load the tax overview.",
        )


@router.post("/orders/upload", response_model=TaxUploadResponse)
@limiter.limit(RATE_LIMITS["bulk"])
def upload_orders(
    request: Request,
    files: list[UploadFile] = File(..., description="Trading 212 history exports (CSV)"),
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> TaxUploadResponse:
    """
    Read orders from Trading 212 history exports. Files may overlap each other and what the API
    already gave us. One bad file stops the whole upload before anything is saved.
    """
    try:
        _require_feature(user["access_token"])
        if len(files) > MAX_FILES:
            raise fastapi.HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail=f"Upload at most {MAX_FILES} files at once."
            )
        rows: list[dict] = []
        for file in files:
            name = file.filename or "The file"
            content = file.file.read(MAX_FILE_BYTES + 1)
            if len(content) > MAX_FILE_BYTES:
                raise fastapi.HTTPException(
                    status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                    detail=f"{name} is too large. Maximum size is {MAX_FILE_BYTES // (1024 * 1024)} MB.",
                )
            try:
                rows += parse_csv(content, name, user["user_id"])
            except OrdersFileError as e:
                raise fastapi.HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))
        if not rows:
            raise fastapi.HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="There are no orders in these files. Include Orders when you export the history.",
            )

        added = store_csv_rows(get_db_client(user["access_token"]), rows)
        return TaxUploadResponse(
            data=TaxUploadData(found=len(rows), added=added),
            success=True,
            message="Orders uploaded successfully.",
        )

    except fastapi.HTTPException:
        raise
    except Exception as e:
        logger.error("Failed to store uploaded Trading212 orders")
        logger.info(f"Error: {str(e)}")
        raise fastapi.HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to save the orders.",
        )


@router.put("/t212-key", response_model=MessageResponse)
@limiter.limit(RATE_LIMITS["write"])
def replace_t212_key(
    request: Request,
    payload: T212ConnectionRequest,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> MessageResponse:
    """
    Store a key that may read past orders, in place of the current one or as the first one, and
    sync with it. Recorded history stays.
    """
    try:
        _require_feature(user["access_token"])
        summary = _validate_key(payload)
        try:
            t212.get_orders_page(payload.api_key, payload.api_secret)
        except t212.T212PermissionError:
            raise fastapi.HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="This key can't read your orders. Turn on “History – Orders” for it in Trading 212.",
            )
        except t212.T212ApiError as e:
            # The key itself works; the sync reads the orders later.
            logger.info(f"T212 key replacement: order history not checked: {e}")

        db = get_db_client(user["access_token"])
        values = {
            T212_CONNECTION_COLUMNS.USER_ID_FK.value: user["user_id"],
            T212_CONNECTION_COLUMNS.CREDENTIALS_CIPHERTEXT.value: encrypt_credentials(payload.api_key, payload.api_secret),
            T212_CONNECTION_COLUMNS.ACCOUNT_CURRENCY.value: summary.get("currency"),
            T212_CONNECTION_COLUMNS.LAST_SYNC_STATUS.value: None,
            T212_CONNECTION_COLUMNS.LAST_SYNC_ERROR.value: None,
            T212_CONNECTION_COLUMNS.ORDERS_ERROR.value: None,
        }
        db.table(CONNECTION_TABLE).upsert(
            values, on_conflict=T212_CONNECTION_COLUMNS.USER_ID_FK.value
        ).execute()

        connection = _get_connection_row(db, user["user_id"])
        if connection:
            sync_one_connection(db, connection)
        return MessageResponse(success=True, message="Trading212 key saved successfully.")

    except fastapi.HTTPException:
        raise
    except Exception as e:
        logger.error("Failed to replace the Trading212 key")
        logger.info(f"Error: {str(e)}")
        raise fastapi.HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to save the Trading212 key.",
        )
