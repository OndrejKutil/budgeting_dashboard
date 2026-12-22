"""
Czech tax on selling securities, for a private person: which purchases a sale uses up, when each
purchase becomes tax-free, and how much was sold this year against the yearly limit.

The rules, their sources and how sure we are of each are in docs/specs/tax-helper.md. In short:

  * Sales of up to 100 000 Kč a year (the full amount received, not the profit) are exempt. Every
    sale counts, also of pieces held over three years. Over the limit the whole gain is taxed, not
    only the part above it.
  * Pieces held for more than three years are exempt whatever the amount.
  * The oldest pieces are sold first (FIFO).
  * Buying and selling happen on the settlement day, not on the day of the order. That decides both
    the three years and the year a sale belongs to.

Everything here is a pure function over plain values, tested in tests/test_investment_tax.py.
"""

import datetime
from collections import defaultdict
from dataclasses import dataclass, field, replace
from decimal import Decimal

YEARLY_LIMIT_CZK = 100_000.0
TAX_RATE = 0.15
HOLDING_YEARS = 3

# Trading 212 rounds pieces to ten decimals, so summing many small orders can leave a remainder
# that is not a real holding.
DUST = Decimal("0.000001")

_US_T1_FROM = datetime.date(2024, 5, 28)
_EUROPE_T1_FROM = datetime.date(2027, 10, 11)


# ================================================================================================
#                                   Settlement and the three years
# ================================================================================================

def _easter(year: int) -> datetime.date:
    """Easter Sunday (the anonymous Gregorian algorithm)."""
    a, b, c = year % 19, year // 100, year % 100
    d, e = divmod(b, 4)
    g = (8 * b + 13) // 25
    h = (19 * a + b - d - g + 15) % 30
    i, k = divmod(c, 4)
    m = (32 + 2 * e + 2 * i - h - k) % 7
    n = (a + 11 * h + 22 * m) // 451
    month, day = divmod(h + m - 7 * n + 114, 31)
    return datetime.date(year, month, day + 1)


def _nth_weekday(year: int, month: int, weekday: int, n: int) -> datetime.date:
    """The n-th given weekday (0 = Monday) of a month; n = -1 is the last one."""
    if n > 0:
        first = datetime.date(year, month, 1)
        return first + datetime.timedelta(days=(weekday - first.weekday()) % 7 + 7 * (n - 1))
    last = (datetime.date(year, month, 28) + datetime.timedelta(days=4)).replace(day=1) - datetime.timedelta(days=1)
    return last - datetime.timedelta(days=(last.weekday() - weekday) % 7)


def _closures(year: int, market: str) -> set[datetime.date]:
    """Weekdays on which nothing settles, apart from one-off closures."""
    date = datetime.date
    if market == "US":
        fixed = [date(year, 1, 1), date(year, 6, 19), date(year, 7, 4), date(year, 11, 11), date(year, 12, 25)]
        # A holiday on Sunday is kept on Monday.
        observed = {d + datetime.timedelta(days=1) if d.weekday() == 6 else d for d in fixed}
        return observed | {
            _nth_weekday(year, 1, 0, 3), _nth_weekday(year, 2, 0, 3), _nth_weekday(year, 5, 0, -1),
            _nth_weekday(year, 9, 0, 1), _nth_weekday(year, 10, 0, 2), _nth_weekday(year, 11, 3, 4),
        }
    easter = _easter(year)
    closed = {
        date(year, 1, 1), easter - datetime.timedelta(days=2), easter + datetime.timedelta(days=1),
        date(year, 5, 1), date(year, 12, 25), date(year, 12, 26),
    }
    if market == "UK":
        closed |= {_nth_weekday(year, 5, 0, 1), _nth_weekday(year, 5, 0, -1), _nth_weekday(year, 8, 0, -1)}
    return closed


def market_of(isin: str | None, price_currency: str | None) -> str:
    """
    "US", "UK" or "EU". Only a US security priced in dollars certainly traded in the US; anything
    unclear counts as European, whose longer settlement gives the later, safer tax-free date.
    """
    currency = (price_currency or "").upper()
    if currency == "USD" and (isin or "").upper().startswith("US"):
        return "US"
    return "UK" if currency in ("GBP", "GBX") else "EU"


def settlement_date(traded_on: datetime.date, market: str = "EU") -> datetime.date:
    """The day the pieces and the money change hands: one or two working days after the trade."""
    faster_from = _US_T1_FROM if market == "US" else _EUROPE_T1_FROM
    remaining = 1 if traded_on >= faster_from else 2
    day = traded_on
    while remaining > 0:
        day += datetime.timedelta(days=1)
        if day.weekday() < 5 and day not in _closures(day.year, market):
            remaining -= 1
    return day


def tax_free_from(settled_on: datetime.date) -> datetime.date:
    """
    First day on which more than three years have passed. Three years from 29 February end on
    28 February, the last day of that month.
    """
    try:
        third_anniversary = settled_on.replace(year=settled_on.year + HOLDING_YEARS)
    except ValueError:
        third_anniversary = datetime.date(settled_on.year + HOLDING_YEARS, 2, 28)
    return third_anniversary + datetime.timedelta(days=1)


# ================================================================================================
#                                   Matching sales to purchases
# ================================================================================================

@dataclass(frozen=True)
class Order:
    """
    One filled order. side is "buy", "sell", or for a share split "split_out" (the old pieces) and
    "split_in" (the new ones, or only the extra ones when there is no split_out).
    """
    security: str  # what FIFO runs over: the ISIN, or the key of a typed-in holding
    ticker: str
    side: str
    quantity: Decimal
    total_czk: float
    traded_at: datetime.datetime
    market: str = "EU"


@dataclass(frozen=True)
class Lot:
    """What is left of one purchase."""
    bought_on: datetime.date
    tax_free_from: datetime.date
    quantity: Decimal
    unit_cost_czk: float


@dataclass(frozen=True)
class Sale:
    security: str
    settled_on: datetime.date
    proceeds: float
    # Gain (or loss) on pieces held for three years or less; only these can be taxed.
    taxable_gain: float
    # Pieces sold without a known purchase. Their gain is unknown and in no figure above.
    unknown_quantity: Decimal


@dataclass
class Ledger:
    lots: dict[str, list[Lot]] = field(default_factory=lambda: defaultdict(list))
    sales: list[Sale] = field(default_factory=list)

    def quantity(self, security: str) -> Decimal:
        return sum((lot.quantity for lot in self.lots.get(security, [])), Decimal(0))


_SIDE_ORDER = {"split_out": 0, "split_in": 1, "buy": 2, "sell": 3}


def match_orders(orders: list[Order]) -> Ledger:
    """Replay the orders oldest first: purchases add lots, sales use up the oldest ones."""
    ledger = Ledger()
    ordered = sorted(orders, key=lambda o: (o.traded_at, _SIDE_ORDER[o.side]))
    splits: dict[tuple[str, datetime.date], list[Order]] = defaultdict(list)
    for order in ordered:
        if order.side.startswith("split"):
            splits[(order.ticker, order.traded_at.date())].append(order)

    for order in ordered:
        if order.quantity <= 0:
            continue
        if order.side == "buy":
            _buy(ledger, order)
        elif order.side == "sell":
            _sell(ledger, order)
        elif legs := splits.pop((order.ticker, order.traded_at.date()), None):
            _split(ledger, legs)
    return ledger


def _buy(ledger: Ledger, order: Order) -> None:
    traded_on = order.traded_at.date()
    ledger.lots[order.security].append(Lot(
        bought_on=traded_on,
        tax_free_from=tax_free_from(settlement_date(traded_on, order.market)),
        quantity=order.quantity,
        unit_cost_czk=order.total_czk / float(order.quantity),
    ))


def _sell(ledger: Ledger, order: Order) -> None:
    traded_on = order.traded_at.date()
    unit_price = order.total_czk / float(order.quantity)
    remaining = order.quantity
    gain = 0.0
    kept: list[Lot] = []
    for lot in ledger.lots[order.security]:
        used = min(lot.quantity, remaining)
        remaining -= used
        if used > 0 and traded_on < lot.tax_free_from:
            gain += float(used) * (unit_price - lot.unit_cost_czk)
        if lot.quantity - used > DUST:
            kept.append(replace(lot, quantity=lot.quantity - used))
    ledger.lots[order.security] = kept
    ledger.sales.append(Sale(
        security=order.security,
        settled_on=settlement_date(traded_on, order.market),
        proceeds=order.total_czk,
        taxable_gain=gain,
        unknown_quantity=remaining if remaining > DUST else Decimal(0),
    ))


def _split(ledger: Ledger, legs: list[Order]) -> None:
    """
    Change the number of pieces and keep dates and total cost: a split is neither a sale nor a new
    purchase. It can also give the security a new ISIN.
    """
    out = [leg for leg in legs if leg.side == "split_out"]
    into = [leg for leg in legs if leg.side == "split_in"]
    source = (out or into)[0].security
    target = (into or out)[0].security
    pieces_out = sum((leg.quantity for leg in out), Decimal(0))
    pieces_in = sum((leg.quantity for leg in into), Decimal(0))
    held = ledger.quantity(source)
    if held <= 0:
        return
    ratio = pieces_in / pieces_out if out and into else (held + pieces_in - pieces_out) / held
    if ratio <= 0:
        return
    moved = [
        replace(lot, quantity=lot.quantity * ratio, unit_cost_czk=lot.unit_cost_czk / float(ratio))
        for lot in ledger.lots.pop(source)
    ]
    ledger.lots[target] = sorted(moved + ledger.lots[target], key=lambda lot: lot.bought_on)


# ================================================================================================
#                                   The year and the overview
# ================================================================================================

def taxed_gain(sold: float, gain: float) -> float:
    """The part of the year's gain that is taxed: nothing within the limit, all of it above."""
    return max(0.0, gain) if sold > YEARLY_LIMIT_CZK else 0.0


def tax_year(today: datetime.date) -> int:
    """The year a sale made today belongs to. In the last days of December it is the next one."""
    return settlement_date(today).year


@dataclass(frozen=True)
class Holding:
    """Something the user owns now. quantity is what the broker reports (or the typed-in total)."""
    key: str
    security: str
    ticker: str
    name: str
    quantity: Decimal
    value_czk: float


def purchases_known(owned: Decimal, matched: Decimal) -> str:
    """"complete" when the known purchases, minus sales, add up to what is owned."""
    if matched <= DUST:
        return "none"
    return "complete" if abs(owned - matched) <= DUST else "incomplete"


def build_overview(
    holdings: list[Holding], orders: list[Order], today: datetime.date, *, check_closed: bool, upcoming: int = 3
) -> dict:
    """
    The tax page's data. check_closed: the holdings list includes everything the broker holds, so
    purchases left over for something not on it mean that a sale is missing.
    """
    ledger = match_orders(orders)
    year = tax_year(today)
    sales = [sale for sale in ledger.sales if sale.settled_on.year == year]
    sold = sum(sale.proceeds for sale in sales)
    gain = sum(sale.taxable_gain for sale in sales)

    rows: list[dict] = []
    for holding in sorted(holdings, key=lambda h: h.value_czk, reverse=True):
        lots = ledger.lots.get(holding.security, [])
        price = holding.value_czk / float(holding.quantity) if holding.quantity else 0.0
        rows.append({
            "key": holding.key,
            "ticker": holding.ticker,
            "name": holding.name,
            "price": price,
            "value": holding.value_czk,
            "purchases": purchases_known(holding.quantity, ledger.quantity(holding.security)),
            "lots": [
                {
                    "bought_on": lot.bought_on,
                    "tax_free_from": lot.tax_free_from,
                    "tax_free": today >= lot.tax_free_from,
                    "quantity": float(lot.quantity),
                    "unit_cost": lot.unit_cost_czk,
                }
                for lot in lots
            ],
        })

    owned = {holding.security for holding in holdings}
    sale_missing = check_closed and any(
        ledger.quantity(security) > DUST for security in ledger.lots if security not in owned
    )
    if not orders:
        purchases = "none"
    elif (
        sale_missing
        or any(row["purchases"] != "complete" for row in rows)
        or any(sale.unknown_quantity > 0 for sale in sales)
    ):
        purchases = "incomplete"
    else:
        purchases = "complete"

    return {
        "year": year,
        "limit": YEARLY_LIMIT_CZK,
        "tax_rate": TAX_RATE,
        "sold": sold,
        "gain": gain,
        "taxed_gain": taxed_gain(sold, gain),
        "purchases": purchases,
        "next_tax_free": _next_tax_free(rows, today)[:upcoming],
        "holdings": rows,
    }


def _next_tax_free(rows: list[dict], today: datetime.date) -> list[dict]:
    """Purchases still waiting for their three years, soonest first; one entry per day and holding."""
    pieces: dict[tuple[datetime.date, str], float] = defaultdict(float)
    by_key = {row["key"]: row for row in rows}
    for row in rows:
        for lot in row["lots"]:
            if lot["tax_free_from"] > today:
                pieces[(lot["tax_free_from"], row["key"])] += lot["quantity"]
    return [
        {
            "date": day,
            "ticker": by_key[key]["ticker"],
            "quantity": quantity,
            "value": quantity * by_key[key]["price"],
        }
        for (day, key), quantity in sorted(pieces.items())
    ]
