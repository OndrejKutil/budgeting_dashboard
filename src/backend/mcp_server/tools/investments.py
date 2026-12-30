"""
Investment tools: the Investments page. Holdings synced from Trading 212 and holdings the user
typed in by hand (any broker), shown together, in one currency.

Reads reuse the code behind the page. The Trading 212 connection itself (its API key) is never
returned: the only thing shown about it is whether it is connected and when it last synced.
Synced holdings are read-only here, as in the app; only typed-in holdings can be changed.
"""

import datetime
from typing import Annotated

from mcp.server.mcpserver import Context, MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from pydantic import BaseModel, Field

from ...data.database import get_db_client
from ...helper import modeling_service, stock_prices
from ...helper.columns import HOLDING_SETTINGS_COLUMNS, HOLDINGS_COLUMNS
from ...helper.features import MARKET_DATA, is_feature_enabled
from ...helper.investments import merge_settings, targets_add_up
from ...helper.modeling import NotEnoughHistory
from ...helper.moves_like import guess_moves_like
from ...schemas.investments import (
    Currency as HoldingCurrency,
)
from ...schemas.investments import (
    HoldingPurchase,
    HoldingSetting,
    IndexKey,
    InvestmentsData,
    PerformanceData,
)
from ...schemas.modeling import ModelData, ModelItem, ModelRequest, StockMatch
from ..auth import get_mcp_user
from ._common import (
    DEFAULT_CURRENCY,
    DESTRUCTIVE,
    EDIT,
    READ_ONLY,
    WRITE,
    Currency,
    check_currency,
    db_errors,
    http_errors,
)

# The page's own loaders; analytics.py reuses the calculation modules the same way.
from ...routers.investments import (  # isort: skip
    HOLDINGS_TABLE,
    SETTINGS_TABLE,
    _check_dates,
    _connection,
    _insert_purchases,
    _load_holding,
    _load_overview,
    _load_performance,
    _save_price,
    _save_settings,
    _settings_by_key,
)
from ...helper.market_data import DEFAULT_BENCHMARK  # isort: skip

Span = Annotated[
    str,
    Field(description="7d | 1m | 3m | ytd | 1y | all, or a calendar year such as 2025", pattern=r"^(7d|1m|3m|ytd|1y|all|20\d\d)$"),
]
HoldingId = Annotated[str, Field(description="Typed-in holding id: the part after 'manual:' in a holding's key")]


# ================================================================================================
#                                           Models
# ================================================================================================

class HoldingDetails(BaseModel):
    id: str
    name: str
    ticker: str | None
    currency: str = Field(description="The currency its prices are in; can't change")
    current_price: float = Field(description="Price of one piece today, as last entered")
    moves_like: IndexKey
    purchases: list[HoldingPurchase]


class HoldingAdded(BaseModel):
    holding_id: str
    name: str


# ================================================================================================
#                                           Tools
# ================================================================================================

def _require_market_data(access_token: str) -> None:
    if not is_feature_enabled(access_token, MARKET_DATA):
        raise ToolError("Market data isn't enabled for this account.")


def _details(db, user_id: str, holding_id: str) -> HoldingDetails:
    holding = _load_holding(db, user_id, holding_id)
    setting = _settings_by_key(db, user_id).get(f"manual:{holding.id}", {})
    return HoldingDetails(
        id=holding.id,
        name=holding.name,
        ticker=holding.ticker,
        currency=holding.currency,
        current_price=holding.price_on(datetime.date.max),
        moves_like=setting.get(HOLDING_SETTINGS_COLUMNS.MOVES_LIKE.value) or guess_moves_like(holding.name, holding.ticker),
        purchases=[
            HoldingPurchase(bought_on=bought_on, quantity=quantity, price=price)
            for bought_on, quantity, price in holding.purchases
        ],
    )


def register(mcp: MCPServer) -> None:

    @mcp.tool(annotations=READ_ONLY)
    def get_investments(ctx: Context, currency: Currency = DEFAULT_CURRENCY) -> InvestmentsData:
        """
        The user's investments now: every holding (Trading 212 and typed-in) with quantity, price,
        value, cost, gain, the index it moves like and its target share, plus total value and cost.
        Amounts are converted into `currency`. Uninvested Trading 212 cash is shown apart and is not
        in total_value. Use the holding `key` with set_holding_targets; for a typed-in holding
        (key 'manual:<id>') use the id with get_holding. See get_guide('investments').
        """
        user = get_mcp_user(ctx)
        currency = check_currency(currency)
        with db_errors("load investments", user), http_errors():
            return _load_overview(get_db_client(user.access_token), user.access_token, user.user_id, currency)

    @mcp.tool(annotations=READ_ONLY)
    def get_investment_performance(
        ctx: Context,
        span: Span = "1y",
        currency: Currency = DEFAULT_CURRENCY,
        benchmark: Annotated[str, Field(description="Index to compare with; the default is fine")] = DEFAULT_BENCHMARK,
    ) -> PerformanceData:
        """
        How the investments did over a span: value, money paid in, total gain, time-weighted and
        money-weighted return, drawdown, volatility, dividends and interest by month, fees, and the
        benchmark's return. Returns are fractions (0.05 = 5 %). The daily series is left out; ask
        for a shorter span to compare periods. Trading 212 and typed-in holdings together.
        """
        user = get_mcp_user(ctx)
        currency = check_currency(currency)
        with db_errors("load investment performance", user), http_errors():
            db = get_db_client(user.access_token)
            _, connection = _connection(db, user.access_token, user.user_id)
            data = _load_performance(
                db, user.user_id, span=span, base_currency=currency, tz="UTC", benchmark=benchmark,
                risk_free_rate=None, connection=connection,
                show_benchmark=is_feature_enabled(user.access_token, MARKET_DATA),
            )
            return PerformanceData(**data).model_copy(update={"series": [], "benchmarks": []})

    @mcp.tool(annotations=READ_ONLY)
    def search_stocks(
        ctx: Context, query: Annotated[str, Field(min_length=1, max_length=40, description="Part of a name or ticker")]
    ) -> list[StockMatch]:
        """Find the ticker of a stock or ETF, for model_investment."""
        _require_market_data(get_mcp_user(ctx).access_token)
        try:
            found = stock_prices.search(query)
        except (stock_prices.PricesUnavailable, stock_prices.UnknownSymbol) as e:
            raise ToolError("Stock prices didn't load. Try again in a moment.") from e
        return [StockMatch.model_validate(result, from_attributes=True) for result in found]

    @mcp.tool(annotations=READ_ONLY)
    def model_investment(
        ctx: Context,
        items: Annotated[list[ModelItem], Field(min_length=1, max_length=15, description="The stocks and the money in each")],
        years: Annotated[int, Field(ge=1, le=10, description="How long ago they were bought")] = 5,
        monthly: Annotated[bool, Field(description="Buy in equal parts every month")] = False,
        currency: Currency = DEFAULT_CURRENCY,
        savings_rate: Annotated[float | None, Field(ge=0, le=0.3, description="Savings interest, 0.04 = 4 %")] = None,
    ) -> ModelData:
        """
        What a basket of stocks or ETFs would be worth today had it been bought `years` ago, next to
        the same money split like the user's portfolio, in an all-world index, and in a savings
        account. The past only, before tax and fees. Stores nothing.
        """
        user = get_mcp_user(ctx)
        _require_market_data(user.access_token)
        request = ModelRequest.model_validate({
            "items": items, "years": years, "monthly": monthly,
            "currency": check_currency(currency), "savings_rate": savings_rate,
        })
        try:
            db = get_db_client(user.access_token)
            owned = _load_overview(db, user.access_token, user.user_id, request.currency).holdings
            return modeling_service.build_model(db, request, owned)
        except stock_prices.UnknownSymbol as e:
            raise ToolError("No prices for one of the symbols. Find it with search_stocks.") from e
        except stock_prices.PricesUnavailable as e:
            raise ToolError("Stock prices didn't load. Try again in a moment.") from e
        except modeling_service.UnsupportedCurrency as e:
            raise ToolError(str(e)) from e
        except NotEnoughHistory as e:
            raise ToolError("Not enough past prices to compare these.") from e

    @mcp.tool(annotations=READ_ONLY)
    def get_holding(ctx: Context, holding_id: HoldingId) -> HoldingDetails:
        """A typed-in holding as entered: its purchases (date, pieces, price paid per piece) and today's price, in its own currency."""
        user = get_mcp_user(ctx)
        with db_errors("load the holding", user), http_errors():
            return _details(get_db_client(user.access_token), user.user_id, holding_id)

    @mcp.tool(annotations=WRITE)
    def add_holding(
        ctx: Context,
        name: Annotated[str, Field(min_length=1, max_length=120)],
        currency: Annotated[HoldingCurrency, Field(description="Currency of its prices; can't be changed later")],
        current_price: Annotated[float, Field(ge=0, le=1e12, description="Price of one piece today")],
        purchases: Annotated[list[HoldingPurchase], Field(min_length=1, max_length=500)],
        ticker: Annotated[str | None, Field(max_length=20)] = None,
        moves_like: Annotated[IndexKey | None, Field(description="Index it follows; leave out for the app's guess")] = None,
    ) -> HoldingAdded:
        """
        Add a holding the user keeps outside Trading 212 (another broker, a pension fund), with its
        purchases and today's price. Prices are per piece, in `currency`. For a holding at Trading 212
        nothing needs adding: it syncs by itself.
        """
        user = get_mcp_user(ctx)
        with db_errors("add the holding", user), http_errors():
            _check_dates(purchases)
            db = get_db_client(user.access_token)
            created = db.table(HOLDINGS_TABLE).insert({
                HOLDINGS_COLUMNS.USER_ID.value: user.user_id,
                HOLDINGS_COLUMNS.NAME.value: name.strip(),
                HOLDINGS_COLUMNS.TICKER.value: (ticker or "").strip() or None,
                HOLDINGS_COLUMNS.CURRENCY.value: currency,
            }).execute()
            holding_id = str(created.data[0][HOLDINGS_COLUMNS.ID.value])
            try:
                _insert_purchases(db, user.user_id, holding_id, purchases)
                _save_price(db, user.user_id, holding_id, current_price)
                if moves_like:
                    _save_settings(db, user.user_id, [{
                        HOLDING_SETTINGS_COLUMNS.HOLDING_KEY.value: f"manual:{holding_id}",
                        HOLDING_SETTINGS_COLUMNS.MOVES_LIKE.value: moves_like,
                    }])
            except Exception:
                # Never leave a holding without purchases behind.
                db.table(HOLDINGS_TABLE).delete().eq(HOLDINGS_COLUMNS.ID.value, holding_id).execute()
                raise
        return HoldingAdded(holding_id=holding_id, name=name.strip())

    @mcp.tool(annotations=WRITE)
    def add_holding_purchases(
        ctx: Context,
        holding_id: HoldingId,
        purchases: Annotated[list[HoldingPurchase], Field(min_length=1, max_length=100, description="Only the NEW purchases")],
    ) -> HoldingDetails:
        """Add purchases to a typed-in holding (existing ones stay). Prices are per piece, in the holding's currency."""
        user = get_mcp_user(ctx)
        with db_errors("add the purchases", user), http_errors():
            _check_dates(purchases)
            db = get_db_client(user.access_token)
            _load_holding(db, user.user_id, holding_id)
            _insert_purchases(db, user.user_id, holding_id, purchases)
            return _details(db, user.user_id, holding_id)

    @mcp.tool(annotations=EDIT)
    def set_holding_price(
        ctx: Context,
        holding_id: HoldingId,
        price: Annotated[float, Field(ge=0, le=1e12, description="Price of one piece today, in the holding's currency")],
    ) -> HoldingDetails:
        """Enter today's price of a typed-in holding (it gets a value history from these entries). Saving twice in a day keeps the last."""
        user = get_mcp_user(ctx)
        with db_errors("save the price", user), http_errors():
            db = get_db_client(user.access_token)
            _load_holding(db, user.user_id, holding_id)
            _save_price(db, user.user_id, holding_id, price)
            return _details(db, user.user_id, holding_id)

    @mcp.tool(annotations=DESTRUCTIVE)
    def delete_holding(ctx: Context, holding_id: HoldingId) -> str:
        """
        Delete a typed-in holding with its purchases, prices and settings. Can't be undone: say
        what goes (name, number of purchases) and get a clear yes first. Trading 212 holdings
        can't be deleted here.
        """
        user = get_mcp_user(ctx)
        with db_errors("delete the holding", user), http_errors():
            db = get_db_client(user.access_token)
            _load_holding(db, user.user_id, holding_id)
            db.table(HOLDINGS_TABLE).delete().eq(HOLDINGS_COLUMNS.ID.value, holding_id).execute()
            db.table(SETTINGS_TABLE).delete().eq(HOLDING_SETTINGS_COLUMNS.USER_ID.value, user.user_id).eq(
                HOLDING_SETTINGS_COLUMNS.HOLDING_KEY.value, f"manual:{holding_id}"
            ).execute()
        return "Deleted."

    @mcp.tool(annotations=EDIT)
    def set_holding_targets(
        ctx: Context,
        holdings: Annotated[
            list[HoldingSetting],
            Field(min_length=1, max_length=500, description=(
                "Per holding: key (from get_investments), and target_pct (0-100) and/or moves_like. "
                "Only the fields you send change; null clears one.")),
        ],
    ) -> str:
        """
        Set target shares (percent of the portfolio) and the index each holding moves like, for
        Trading 212 and typed-in holdings. After the change the targets of everything held must add
        up to 100 %, or none may be set, so send the whole set when changing targets.
        """
        user = get_mcp_user(ctx)
        with db_errors("save the settings", user), http_errors():
            db = get_db_client(user.access_token)
            data = _load_overview(db, user.access_token, user.user_id, DEFAULT_CURRENCY)
            held = {holding.key for holding in data.holdings}
            unknown = [item.key for item in holdings if item.key not in held]
            if unknown:
                raise ToolError(f"No holding with key {', '.join(unknown)}. Keys come from get_investments.")
            stored = _settings_by_key(db, user.user_id)
            changed = merge_settings(stored, holdings)
            if any("target_pct" in item.model_fields_set for item in holdings):
                after = {**stored, **changed}
                targets = [after.get(key, {}).get(HOLDING_SETTINGS_COLUMNS.TARGET_PCT.value) for key in held]
                if not targets_add_up(targets):
                    raise ToolError("Targets must add up to 100%, or all be empty.")
            _save_settings(db, user.user_id, list(changed.values()))
        return "Saved."



