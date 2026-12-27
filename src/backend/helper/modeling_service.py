"""Loads the prices and rates the Modeling calculations need. Shared by the API and the MCP tool."""

import datetime
import re

from ..schemas.investments import InvestmentHolding
from ..schemas.modeling import ModelData, ModelOutcome, ModelRequest, ModelStock
from . import modeling, stock_prices
from .index_history import convert_series
from .market_data import (
    BENCHMARKS,
    DEFAULT_BENCHMARK,
    FX_CURRENCIES,
    HISTORY_START,
    get_benchmark,
    load_benchmark_prices,
    load_fx_history,
)
from .trading212_metrics import default_risk_free

SUPPORTED_CURRENCIES = {"EUR", *FX_CURRENCIES}
_MARKET_KEY = "__all_world__"
# One price request per holding, so only the biggest ones of a very long list.
_MAX_MIX_HOLDINGS = 20

# Trading 212 marks the exchange with a lowercase letter; Yahoo with a suffix.
_T212_VENUES = {"d": ".DE", "l": ".L", "a": ".AS", "p": ".PA", "m": ".MI", "e": ".MC", "s": ".SW"}
# Tried for a typed-in ticker without a suffix, which Yahoo only knows for US listings.
_LISTINGS = ["", ".DE", ".AS", ".L", ".MI"]


class UnsupportedCurrency(Exception):
    def __init__(self, symbol: str, currency: str):
        super().__init__(f"{symbol} is priced in {currency}, which the app can't convert.")


def _levels(prices: list[tuple[datetime.date, float]], source: str, currency: str, fx) -> modeling.Levels:
    converted = convert_series(prices, lambda day: fx.rate(source, currency, day))
    return {(day.year, day.month): value for day, value in converted}


def price_symbols(holding: InvestmentHolding) -> list[str]:
    """The Yahoo symbols a holding might be listed under, likeliest first."""
    if holding.source == "t212":
        raw = holding.key.removeprefix("t212:")
        base = raw.split("_", 1)[0]
        if "_US_" in raw:
            return [base.replace(".", "-")]
        venue = re.match(r"^(.+?)([a-z])$", base)
        if venue and venue.group(2) in _T212_VENUES:
            return [venue.group(1) + _T212_VENUES[venue.group(2)]]
    ticker = holding.ticker.upper()
    if not re.match(stock_prices.SYMBOL_PATTERN, ticker):
        return []
    return [ticker] if "." in ticker else [ticker + listing for listing in _LISTINGS]


def _holding_history(holding: InvestmentHolding) -> stock_prices.PriceHistory | None:
    for symbol in price_symbols(holding):
        try:
            found = stock_prices.history(symbol)
        except stock_prices.UnknownSymbol:
            continue
        if found.currency in SUPPORTED_CURRENCIES:
            return found
    return None


def _outcome(outcome: modeling.Outcome) -> ModelOutcome:
    return ModelOutcome(
        values=[round(value, 2) for value in outcome.values],
        paid=round(outcome.paid, 2),
        yearly_return=None if outcome.yearly_return is None else round(outcome.yearly_return, 4),
        worst_fall=round(outcome.worst_fall, 4),
    )


def build_model(db, request: ModelRequest, holdings: list[InvestmentHolding]) -> ModelData:
    """`holdings` are what the person owns now, in any currency: only their proportions count."""
    currency = request.currency
    histories = {item.symbol.upper(): stock_prices.history(item.symbol) for item in request.items}
    for symbol, found in histories.items():
        if found.currency not in SUPPORTED_CURRENCIES:
            raise UnsupportedCurrency(symbol, found.currency)

    owned = sorted((h for h in holdings if h.value > 0), key=lambda h: h.value, reverse=True)
    left_out = [h.ticker for h in owned[_MAX_MIX_HOLDINGS:]]
    mix: list[tuple[InvestmentHolding, stock_prices.PriceHistory]] = []
    for holding in owned[:_MAX_MIX_HOLDINGS]:
        history = _holding_history(holding)
        if history is None:
            left_out.append(holding.ticker)
        else:
            mix.append((holding, history))

    market = get_benchmark(DEFAULT_BENCHMARK) or BENCHMARKS[0]
    currencies = {currency, market.currency} | {h.currency for h in histories.values()} | {h.currency for _, h in mix}
    # Days without a stored rate are left out: today's rate would make up a past that wasn't.
    fx = load_fx_history(db, currencies, lambda _from, _to: float("nan"))
    levels = {symbol: _levels(found.prices, found.currency, currency, fx) for symbol, found in histories.items()}
    market_levels = _levels(
        load_benchmark_prices(db, market.symbol, HISTORY_START), market.currency, currency, fx
    )

    # The period follows the idea (and the index). Without benchmark prices (a fresh install) the
    # model still works, just without that line.
    series = {**levels, **({_MARKET_KEY: market_levels} if market_levels else {})}
    period = modeling.common_period(series, request.years)

    idea = modeling.simulate(
        [(item.amount, levels[item.symbol.upper()]) for item in request.items], period.months, request.monthly
    )
    money = idea.paid

    # A holding that didn't exist yet at the start is left out and its share goes to the others.
    old_enough: list[tuple[float, modeling.Levels]] = []
    for holding, history in mix:
        held = _levels(history.prices, history.currency, currency, fx)
        if held and min(held) <= period.months[0]:
            old_enough.append((holding.value, held))
        else:
            left_out.append(holding.ticker)
    weight = sum(value for value, _ in old_enough)
    portfolio = (
        modeling.simulate(
            [(money * value / weight, held) for value, held in old_enough], period.months, request.monthly
        )
        if weight > 0 else None
    )

    rate = default_risk_free(currency) if request.savings_rate is None else request.savings_rate
    savings = modeling.simulate(
        [(money, modeling.savings_levels(period.months, rate))], period.months, request.monthly
    )
    all_world = (
        modeling.simulate([(money, market_levels)], period.months, request.monthly) if market_levels else None
    )
    return ModelData(
        currency=currency,
        months=[f"{year}-{month:02d}" for year, month in period.months],
        monthly=request.monthly,
        limited_by=None if period.limited_by in (None, _MARKET_KEY) else period.limited_by,
        stocks=[ModelStock(symbol=s, name=found.name, currency=found.currency) for s, found in histories.items()],
        idea=_outcome(idea),
        portfolio=None if portfolio is None else _outcome(portfolio),
        left_out=left_out,
        all_world=None if all_world is None else _outcome(all_world),
        savings=_outcome(savings),
        savings_rate=rate,
    )
