"""
Calculations behind shared costs: what is still open, how a payment is spread over it, which
person an incoming amount fits, account numbers and the text of a payment QR code.

Nothing here reads the database, so all of it is testable with plain values. Money is Decimal.
"""

from __future__ import annotations

import re
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import date, timedelta
from decimal import Decimal

OWED_TO_ME = "owed_to_me"
I_OWE = "i_owe"

RECENT_DAYS = 30
MESSAGE_MAX_LENGTH = 60
PAYEE_NAME_MAX_LENGTH = 35
QR_CURRENCIES = ("CZK", "EUR")


@dataclass(frozen=True)
class Cost:
    """One person's part of one cost, with what was already paid back."""
    id: str
    person_id: str
    direction: str
    amount: Decimal
    currency: str
    date: date
    label: str = ""
    paid: Decimal = Decimal(0)

    @property
    def open_amount(self) -> Decimal:
        return max(self.amount - self.paid, Decimal(0))


@dataclass(frozen=True)
class Payback:
    amount: Decimal
    currency: str
    direction: str
    paid_on: date


@dataclass
class Balance:
    """What is open with one person, in one direction and one currency."""
    person_id: str
    direction: str
    currency: str
    open_amount: Decimal = Decimal(0)
    costs: list[Cost] = field(default_factory=list)


@dataclass
class CurrencyTotal:
    currency: str
    owed_to_me: Decimal = Decimal(0)
    people_owing: int = 0
    i_owe: Decimal = Decimal(0)
    people_owed: int = 0
    paid_back_recently: Decimal = Decimal(0)


def money(value: object) -> Decimal:
    """A Decimal from what PostgREST returns (a float for numeric), without binary noise."""
    return Decimal(str(value))


def oldest_first(costs: Iterable[Cost]) -> list[Cost]:
    return sorted(costs, key=lambda c: (c.date, c.id))


# ------------------------------------------------------------------------------------------------
#                                   Totals
# ------------------------------------------------------------------------------------------------

def open_balances(costs: Iterable[Cost]) -> list[Balance]:
    """
    Open amounts per person, direction and currency, the one with the latest cost first.
    Currencies are never converted into each other: a debt in euros is paid back in euros.
    """
    balances: dict[tuple[str, str, str], Balance] = {}
    for cost in oldest_first(costs):
        if cost.open_amount <= 0:
            continue
        key = (cost.person_id, cost.direction, cost.currency)
        balance = balances.setdefault(key, Balance(*key))
        balance.open_amount += cost.open_amount
        balance.costs.append(cost)
    return sorted(balances.values(), key=lambda b: b.costs[-1].date, reverse=True)


def currency_totals(balances: Iterable[Balance], paybacks: Iterable[Payback], today: date) -> list[CurrencyTotal]:
    """The figures on top of the page, one set per currency, the busiest currency first."""
    totals: dict[str, CurrencyTotal] = {}
    weight: dict[str, int] = {}
    for balance in balances:
        total = totals.setdefault(balance.currency, CurrencyTotal(balance.currency))
        weight[balance.currency] = weight.get(balance.currency, 0) + len(balance.costs)
        if balance.direction == OWED_TO_ME:
            total.owed_to_me += balance.open_amount
            total.people_owing += 1
        else:
            total.i_owe += balance.open_amount
            total.people_owed += 1

    since = today - timedelta(days=RECENT_DAYS)
    for payback in paybacks:
        if payback.direction == "received" and since <= payback.paid_on <= today:
            total = totals.setdefault(payback.currency, CurrencyTotal(payback.currency))
            total.paid_back_recently += payback.amount
    return sorted(totals.values(), key=lambda t: (-weight.get(t.currency, 0), t.currency))


# ------------------------------------------------------------------------------------------------
#                                   Payments
# ------------------------------------------------------------------------------------------------

def allocate(costs: Iterable[Cost], amount: Decimal) -> list[tuple[str, Decimal]]:
    """
    Spread a payment over open costs, oldest first: (cost id, amount) for each cost it reaches.
    Anything above the open total is left out, so the sum can be less than `amount`.
    """
    left = amount
    items: list[tuple[str, Decimal]] = []
    for cost in oldest_first(costs):
        if left <= 0:
            break
        part = min(cost.open_amount, left)
        if part > 0:
            items.append((cost.id, part))
            left -= part
    return items


def match_payment(costs: Iterable[Cost], amount: Decimal) -> list[Cost] | None:
    """
    Which of one person's open costs an incoming amount pays exactly: all of them, else a single
    one, else the oldest few together. None when nothing fits.
    """
    open_costs = [cost for cost in oldest_first(costs) if cost.open_amount > 0]
    if not open_costs or amount <= 0:
        return None
    if sum(cost.open_amount for cost in open_costs) == amount:
        return open_costs
    for cost in open_costs:
        if cost.open_amount == amount:
            return [cost]
    running = Decimal(0)
    for index, cost in enumerate(open_costs):
        running += cost.open_amount
        if running == amount:
            return open_costs[:index + 1]
        if running > amount:
            break
    return None


# ------------------------------------------------------------------------------------------------
#                                   Account numbers
# ------------------------------------------------------------------------------------------------

_IBAN = re.compile(r"[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}")
_CZECH_ACCOUNT = re.compile(r"(?:([0-9]{1,6})-)?([0-9]{2,16})/([0-9]{4})")
_CZECH_WEIGHTS = (6, 3, 7, 9, 10, 5, 8, 4, 2, 1)


def _iban_remainder(iban: str) -> int:
    """ISO 7064 mod 97: country and check digits move to the end, letters become 10-35."""
    return int("".join(str(int(char, 36)) for char in iban[4:] + iban[:4])) % 97


def _valid_czech_part(digits: str) -> bool:
    """The check Czech banks build into both parts of an account number: weighted sum mod 11."""
    padded = digits.zfill(10)
    return sum(int(d) * w for d, w in zip(padded, _CZECH_WEIGHTS, strict=True)) % 11 == 0


def _valid_czech_account(prefix: str, number: str) -> bool:
    return (
        sum(d != "0" for d in number) >= 2
        and _valid_czech_part(prefix)
        and _valid_czech_part(number)
    )


def normalize_account(text: str) -> str:
    """
    An IBAN in one block, from an IBAN with spaces or a Czech account number such as
    "19-2000145399/0800". The dash may be missing ("192000145399/0800"): the last ten digits are
    then the number and the rest its prefix. Raises ValueError when it isn't a valid account.
    """
    compact = re.sub(r"\s", "", text).upper()

    if match := _CZECH_ACCOUNT.fullmatch(compact):
        prefix, number, bank = match.groups()
        if prefix is None:
            prefix, number = number[:-10] or "0", number[-10:]
        if len(number) > 10 or not _valid_czech_account(prefix, number):
            raise ValueError("This account number isn't valid. Check the digits.")
        bban = f"{bank}{prefix.zfill(6)}{number.zfill(10)}"
        return f"CZ{98 - _iban_remainder(f'CZ00{bban}'):02d}{bban}"

    if not _IBAN.fullmatch(compact):
        raise ValueError("Enter an account number like 19-2000145399/0800, or an IBAN.")
    if _iban_remainder(compact) != 1:
        raise ValueError("This IBAN isn't valid. Check the digits.")
    if compact.startswith("CZ") and (
        len(compact) != 24 or not compact[2:].isdigit()
        or not _valid_czech_account(compact[8:14], compact[14:])
    ):
        raise ValueError("This IBAN isn't valid. Check the digits.")
    return compact


# ------------------------------------------------------------------------------------------------
#                                   Payment request
# ------------------------------------------------------------------------------------------------

def request_message(labels: Iterable[str]) -> str:
    """What the payer sees as the message: the names of the costs, each once, at most 60 characters."""
    message = ""
    for label in dict.fromkeys(" ".join(label.split()) for label in labels):
        if not label:
            continue
        longer = f"{message}, {label}" if message else label
        if len(longer) > MESSAGE_MAX_LENGTH:
            return message or label[:MESSAGE_MAX_LENGTH].rstrip()
        message = longer
    return message


def _spayd_value(text: str) -> str:
    """`*` separates fields and `%` starts an escape, so both are escaped, as is all but plain ASCII."""
    return "".join(
        char if " " <= char <= "~" and char not in "*%" else "".join(f"%{b:02X}" for b in char.encode())
        for char in text
    )


def build_spayd(iban: str, amount: Decimal, currency: str, message: str, payee_name: str | None) -> str:
    """The text inside a Czech payment QR code (Short Payment Descriptor 1.0)."""
    fields = [f"ACC:{iban}", f"AM:{amount:.2f}", f"CC:{currency}"]
    if message:
        fields.append(f"MSG:{_spayd_value(message[:MESSAGE_MAX_LENGTH])}")
    if payee_name:
        fields.append(f"RN:{_spayd_value(payee_name[:PAYEE_NAME_MAX_LENGTH])}")
    return "*".join(["SPD*1.0", *fields])
