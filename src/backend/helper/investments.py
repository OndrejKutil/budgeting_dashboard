"""
The Investments page's list of holdings, from Trading 212 positions and typed-in holdings, and the
rules for their settings. No database here; the router loads the rows.
"""

import datetime
from collections.abc import Iterable, Mapping

from ..schemas.base import T212PositionData
from ..schemas.investments import HoldingSetting, InvestmentHolding, InvestmentsData, InvestmentsT212
from .columns import HOLDING_SETTINGS_COLUMNS
from .manual_holdings import ManualPortfolio
from .moves_like import guess_moves_like

TARGET_TOLERANCE = 0.01


def build_overview(
    *,
    currency: str,
    positions: list[T212PositionData],
    isins: Mapping[str, str | None],
    manual: ManualPortfolio,
    settings: Mapping[str, dict],
    cash: float,
    t212: InvestmentsT212,
    today: datetime.date,
) -> InvestmentsData:
    """Both sources as one list, largest value first."""
    holdings: list[InvestmentHolding] = []

    def add(key: str, guess: str, **fields) -> None:
        setting = settings.get(key, {})
        target = setting.get(HOLDING_SETTINGS_COLUMNS.TARGET_PCT.value)
        holdings.append(InvestmentHolding(
            key=key,
            moves_like=setting.get(HOLDING_SETTINGS_COLUMNS.MOVES_LIKE.value) or guess,
            target_pct=float(target) if target is not None else None,
            **fields,
        ))

    for position in positions:
        isin = isins.get(position.ticker)
        add(
            f"t212:{position.ticker}",
            guess_moves_like(position.instrument_name, position.ticker, isin),
            source="t212",
            name=position.instrument_name or position.display_ticker,
            ticker=position.display_ticker,
            isin=isin,
            quantity=position.quantity,
            price=position.market_value / position.quantity if position.quantity else 0.0,
            value=position.market_value,
            cost=position.market_value - position.unrealised_pnl if position.cost_basis is None else position.cost_basis,
            # Trading 212's own figure, so it matches what the broker shows.
            gain=position.unrealised_pnl,
            gain_pct=position.unrealised_pnl_pct,
        )
    for holding in manual.holdings:
        current = manual.now(holding, today)
        add(
            f"manual:{holding.id}",
            guess_moves_like(holding.name, holding.ticker),
            source="manual",
            name=holding.name,
            ticker=holding.ticker or holding.name,
            isin=None,
            quantity=current.quantity,
            price=current.price,
            value=current.value,
            cost=current.cost,
            gain=current.value - current.cost,
            gain_pct=(current.value - current.cost) / current.cost * 100 if current.cost > 0 else None,
        )

    holdings.sort(key=lambda holding: holding.value, reverse=True)
    return InvestmentsData(
        currency=currency,
        total_value=sum(holding.value for holding in holdings),
        cash=cash,
        total_cost=sum(holding.cost for holding in holdings),
        holdings=holdings,
        t212=t212,
    )


def merge_settings(stored: Mapping[str, dict], items: Iterable[HoldingSetting]) -> dict[str, dict]:
    """The full settings row of every item, with only the fields that were sent changed."""
    merged: dict[str, dict] = {}
    for item in items:
        current = merged.get(item.key) or stored.get(item.key, {})
        merged[item.key] = {
            HOLDING_SETTINGS_COLUMNS.HOLDING_KEY.value: item.key,
            HOLDING_SETTINGS_COLUMNS.TARGET_PCT.value: item.target_pct
            if "target_pct" in item.model_fields_set
            else current.get(HOLDING_SETTINGS_COLUMNS.TARGET_PCT.value),
            HOLDING_SETTINGS_COLUMNS.MOVES_LIKE.value: item.moves_like
            if "moves_like" in item.model_fields_set
            else current.get(HOLDING_SETTINGS_COLUMNS.MOVES_LIKE.value),
        }
    return merged


def targets_add_up(targets: Iterable[float | None]) -> bool:
    """All empty, or together 100. An empty one next to filled ones counts as 0."""
    given = [float(target) for target in targets if target is not None]
    return not given or abs(sum(given) - 100) <= TARGET_TOLERANCE
