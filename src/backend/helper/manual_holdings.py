"""
Holdings typed in by hand: what they cost, what they are worth now and what they were worth on
past days. Pure calculations over plain rows, no database.

What is known is a list of purchases (pieces, price, day) and the prices the user entered. So:
  * the value on a day is pieces x the last price known by then;
  * history starts on the day the holding was added, since no earlier prices are known. Everything
    bought before that day is there from the first day on;
  * money moves in at the value of that day. Adding a holding with a gain already on it therefore
    changes the portfolio's value, but not its return;
  * "paid" and "gain" are about the real purchases: what was paid, converted at the rate of the day
    it was bought, against what it is worth now.
"""

import datetime
from bisect import bisect_right
from collections.abc import Iterable
from dataclasses import dataclass, field

from .columns import HOLDING_PRICES_COLUMNS, HOLDING_PURCHASES_COLUMNS, HOLDINGS_COLUMNS
from .market_data import FxHistory


def _date(value: str) -> datetime.date:
    return datetime.date.fromisoformat(str(value)[:10])


@dataclass
class ManualHolding:
    id: str
    name: str
    ticker: str | None
    currency: str
    added_on: datetime.date
    # (day bought, pieces, price of one), oldest first
    purchases: list[tuple[datetime.date, float, float]] = field(default_factory=list)
    # (day entered, price of one), oldest first
    prices: list[tuple[datetime.date, float]] = field(default_factory=list)

    def quantity_on(self, day: datetime.date) -> float:
        if day < self.added_on:
            return 0.0
        return sum(quantity for bought_on, quantity, _ in self.purchases if bought_on <= day)

    def price_on(self, day: datetime.date) -> float:
        if not self.prices:
            return self.purchases[-1][2] if self.purchases else 0.0
        i = bisect_right(self.prices, day, key=lambda item: item[0]) - 1
        # The server's date can be a day ahead of the user's on the day of adding.
        return self.prices[max(i, 0)][1]


def build_holdings(
    holding_rows: list[dict], purchase_rows: list[dict], price_rows: list[dict], zone: datetime.tzinfo
) -> list[ManualHolding]:
    """The three tables joined, in the order of `holding_rows`. `zone` decides which day one was added."""
    holdings: dict[str, ManualHolding] = {}
    for row in holding_rows:
        created_at = datetime.datetime.fromisoformat(str(row[HOLDINGS_COLUMNS.CREATED_AT.value]).replace("Z", "+00:00"))
        if created_at.tzinfo is None:
            created_at = created_at.replace(tzinfo=datetime.UTC)
        holding_id = str(row[HOLDINGS_COLUMNS.ID.value])
        holdings[holding_id] = ManualHolding(
            id=holding_id,
            name=row[HOLDINGS_COLUMNS.NAME.value],
            ticker=row.get(HOLDINGS_COLUMNS.TICKER.value),
            currency=row[HOLDINGS_COLUMNS.CURRENCY.value],
            added_on=created_at.astimezone(zone).date(),
        )
    for row in purchase_rows:
        holding = holdings.get(str(row[HOLDING_PURCHASES_COLUMNS.HOLDING_ID.value]))
        if holding:
            holding.purchases.append((
                _date(row[HOLDING_PURCHASES_COLUMNS.BOUGHT_ON.value]),
                float(row[HOLDING_PURCHASES_COLUMNS.QUANTITY.value]),
                float(row[HOLDING_PURCHASES_COLUMNS.PRICE.value]),
            ))
    for row in price_rows:
        holding = holdings.get(str(row[HOLDING_PRICES_COLUMNS.HOLDING_ID.value]))
        if holding:
            holding.prices.append((_date(row[HOLDING_PRICES_COLUMNS.DATE.value]), float(row[HOLDING_PRICES_COLUMNS.PRICE.value])))
    for holding in holdings.values():
        holding.purchases.sort(key=lambda item: item[0])
        holding.prices.sort(key=lambda item: item[0])
    return list(holdings.values())


@dataclass(frozen=True)
class HoldingNow:
    """One holding today, in the display currency."""
    quantity: float
    price: float
    value: float
    cost: float
    # The part of value - cost that comes from exchange rates.
    fx_gain: float


class ManualPortfolio:
    """All typed-in holdings together, in one display currency."""

    def __init__(self, holdings: Iterable[ManualHolding], fx: FxHistory, currency: str):
        self.holdings = list(holdings)
        self._fx = fx
        self._currency = currency

    @property
    def first_day(self) -> datetime.date | None:
        return min((holding.added_on for holding in self.holdings), default=None)

    def _price(self, holding: ManualHolding, day: datetime.date) -> float:
        return holding.price_on(day) * self._fx.rate(holding.currency, self._currency, day)

    def now(self, holding: ManualHolding, today: datetime.date) -> HoldingNow:
        rate = self._fx.rate(holding.currency, self._currency, today)
        price = holding.price_on(today)
        quantity = sum(pieces for _, pieces, _ in holding.purchases)
        paid = sum(pieces * paid_each for _, pieces, paid_each in holding.purchases)
        cost = sum(amount for _, amount in self._payments(holding))
        return HoldingNow(
            quantity=quantity,
            price=price * rate,
            value=quantity * price * rate,
            cost=cost,
            fx_gain=paid * rate - cost,
        )

    def _payments(self, holding: ManualHolding) -> list[tuple[datetime.date, float]]:
        return [
            (bought_on, pieces * paid_each * self._fx.rate(holding.currency, self._currency, bought_on))
            for bought_on, pieces, paid_each in holding.purchases
        ]

    def payments(self) -> list[tuple[datetime.date, float]]:
        """[(day bought, money paid)] over all holdings, for the money-weighted return."""
        return [payment for holding in self.holdings for payment in self._payments(holding)]

    def value_on(self, day: datetime.date) -> float:
        return sum(holding.quantity_on(day) * self._price(holding, day) for holding in self.holdings)

    def paid_by(self, day: datetime.date) -> float:
        """What was paid for the pieces counted in value_on(day)."""
        return sum(
            amount
            for holding in self.holdings
            if day >= holding.added_on
            for bought_on, amount in self._payments(holding)
            if bought_on <= day
        )

    def moved_in(self, after: datetime.date, day: datetime.date) -> float:
        """Pieces that appeared after `after` up to and including `day`, at that day's value."""
        return sum(
            (holding.quantity_on(day) - holding.quantity_on(after)) * self._price(holding, day)
            for holding in self.holdings
        )
