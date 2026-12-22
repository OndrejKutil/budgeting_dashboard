"""
Reading and writing shared costs, for the shared-costs router and for the transaction endpoints
(an expense carries its parts). Rejected input raises an HTTPException with a text for the user.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal

import fastapi
from fastapi import status

from ..schemas.requests import SharedPartRequest
from .columns import (
    ACCOUNTS_COLUMNS,
    CATEGORIES_COLUMNS,
    PAYBACK_ITEMS_COLUMNS,
    PAYBACKS_COLUMNS,
    PEOPLE_COLUMNS,
    SHARED_COSTS_COLUMNS,
    TRANSACTIONS_COLUMNS,
)
from .shared_costs import OWED_TO_ME, Cost, money
from .transaction_filters import fetch_all_pages

_ITEMS_EMBED = f"fct_payback_items({PAYBACK_ITEMS_COLUMNS.AMOUNT.value})"

COST_FIELDS = ",".join([
    SHARED_COSTS_COLUMNS.ID.value,
    SHARED_COSTS_COLUMNS.PERSON_ID.value,
    SHARED_COSTS_COLUMNS.DIRECTION.value,
    SHARED_COSTS_COLUMNS.AMOUNT.value,
    SHARED_COSTS_COLUMNS.CURRENCY.value,
    SHARED_COSTS_COLUMNS.DATE.value,
    SHARED_COSTS_COLUMNS.DESCRIPTION.value,
    _ITEMS_EMBED,
    "fct_transactions(id_pk,amount,date,merchant,notes,category_id_fk,dim_categories_users(category_name))",
])

# What GET /transactions embeds to fill TransactionData.shared_parts.
SHARED_PARTS_EMBED = (
    f"fct_shared_costs({SHARED_COSTS_COLUMNS.PERSON_ID.value},{SHARED_COSTS_COLUMNS.DIRECTION.value},"
    f"{SHARED_COSTS_COLUMNS.AMOUNT.value},dim_people({PEOPLE_COLUMNS.NAME.value}),{_ITEMS_EMBED})"
)


def bad_request(detail: str) -> fastapi.HTTPException:
    return fastapi.HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=detail)


def is_uuid(value: str) -> bool:
    try:
        uuid.UUID(value)
    except ValueError:
        return False
    return True


def paid_of(row: dict) -> Decimal:
    items = row.get("fct_payback_items") or []
    return sum((money(item[PAYBACK_ITEMS_COLUMNS.AMOUNT.value]) for item in items), Decimal(0))


# ------------------------------------------------------------------------------------------------
#                                   Reading
# ------------------------------------------------------------------------------------------------

def to_cost(row: dict) -> Cost:
    """
    A Cost from a COST_FIELDS row. A part of an expense takes its name and date from the
    transaction, so they stay right when the transaction is edited anywhere.
    """
    tx = row.get("fct_transactions") or {}
    label = (
        row.get(SHARED_COSTS_COLUMNS.DESCRIPTION.value)
        or tx.get(TRANSACTIONS_COLUMNS.MERCHANT.value)
        or tx.get(TRANSACTIONS_COLUMNS.NOTES.value)
        or (tx.get("dim_categories_users") or {}).get(CATEGORIES_COLUMNS.NAME.value)
        or ""
    )
    return Cost(
        id=row[SHARED_COSTS_COLUMNS.ID.value],
        person_id=row[SHARED_COSTS_COLUMNS.PERSON_ID.value],
        direction=row[SHARED_COSTS_COLUMNS.DIRECTION.value],
        amount=money(row[SHARED_COSTS_COLUMNS.AMOUNT.value]),
        currency=row[SHARED_COSTS_COLUMNS.CURRENCY.value],
        date=date.fromisoformat((tx.get("date") or row[SHARED_COSTS_COLUMNS.DATE.value])[:10]),
        label=label,
        paid=paid_of(row),
    )


def load_cost_rows(client, person_id: str | None = None) -> list[dict]:
    query = client.table("fct_shared_costs").select(COST_FIELDS)
    if person_id:
        query = query.eq(SHARED_COSTS_COLUMNS.PERSON_ID.value, person_id)
    return fetch_all_pages(query.order(SHARED_COSTS_COLUMNS.ID.value))


def load_people(client) -> dict[str, str]:
    """Names by person id."""
    query = client.table("dim_people").select(f"{PEOPLE_COLUMNS.ID.value},{PEOPLE_COLUMNS.NAME.value}")
    rows = fetch_all_pages(query.order(PEOPLE_COLUMNS.ID.value))
    return {row[PEOPLE_COLUMNS.ID.value]: row[PEOPLE_COLUMNS.NAME.value] for row in rows}


def find_person(people: dict[str, str], person_id: str | None, person_name: str | None) -> tuple[str | None, str]:
    """(id, name) of a known person. An unknown name comes back with no id; an unknown id is refused."""
    if person_id:
        if person_id not in people:
            raise fastapi.HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="This person no longer exists.")
        return person_id, people[person_id]
    name = " ".join((person_name or "").split())
    if not name:
        raise bad_request("Enter a name.")
    for known_id, known_name in people.items():
        if known_name.lower() == name.lower():
            return known_id, known_name
    return None, name


def create_person(client, name: str, user_id: str) -> str:
    row = {PEOPLE_COLUMNS.NAME.value: name, PEOPLE_COLUMNS.USER_ID.value: user_id}
    return str(client.table("dim_people").insert(row).execute().data[0][PEOPLE_COLUMNS.ID.value])


def account_currency(client, account_id: str) -> str:
    rows = (
        client.table("dim_accounts")
        .select(ACCOUNTS_COLUMNS.CURRENCY.value)
        .eq(ACCOUNTS_COLUMNS.ID.value, account_id)
        .execute()
    ).data if is_uuid(account_id) else None
    if not rows:
        raise bad_request("Choose an account.")
    return str(rows[0][ACCOUNTS_COLUMNS.CURRENCY.value])


def require_expense_category(client, category_id: int) -> None:
    rows = (
        client.table("dim_categories_users")
        .select(CATEGORIES_COLUMNS.TYPE.value)
        .eq(CATEGORIES_COLUMNS.ID.value, category_id)
        .execute()
    ).data
    if not rows or rows[0][CATEGORIES_COLUMNS.TYPE.value] != "expense":
        raise bad_request("Choose an expense category.")


def to_shared_parts(rows: Iterable[dict] | None) -> list[dict] | None:
    """TransactionData.shared_parts from the rows of SHARED_PARTS_EMBED."""
    parts = [
        {
            "person_id": row[SHARED_COSTS_COLUMNS.PERSON_ID.value],
            "person_name": (row.get("dim_people") or {}).get(PEOPLE_COLUMNS.NAME.value, ""),
            "amount": money(row[SHARED_COSTS_COLUMNS.AMOUNT.value]),
            "open_amount": money(row[SHARED_COSTS_COLUMNS.AMOUNT.value]) - paid_of(row),
        }
        for row in rows or []
        if row[SHARED_COSTS_COLUMNS.DIRECTION.value] == OWED_TO_ME
    ]
    return sorted(parts, key=lambda part: part["person_name"].lower()) or None


# ------------------------------------------------------------------------------------------------
#                                   Parts of an expense
# ------------------------------------------------------------------------------------------------

@dataclass
class SharedPartsPlan:
    """What saving a transaction changes in its parts. Made (and refused) before anything is written."""
    currency: str
    date: date
    # (existing cost id, person id, person name, amount); an id is None when it doesn't exist yet.
    keep: list[tuple[str | None, str | None, str, Decimal]] = field(default_factory=list)
    delete: list[str] = field(default_factory=list)


def _money_text(amount: Decimal, currency: str) -> str:
    return f"{amount:.2f} {currency}"


def _check_linked_payments(client, transaction_id: str, amount: Decimal, currency: str) -> None:
    """A payment that settled shared costs can't be edited into less than what it settled."""
    rows = (
        client.table("fct_paybacks")
        .select(",".join(c.value for c in (PAYBACKS_COLUMNS.DIRECTION, PAYBACKS_COLUMNS.AMOUNT, PAYBACKS_COLUMNS.CURRENCY)))
        .eq(PAYBACKS_COLUMNS.TRANSACTION_ID.value, transaction_id)
        .execute()
    ).data or []
    for direction, signed in (("received", amount), ("paid", -amount)):
        linked = [row for row in rows if row[PAYBACKS_COLUMNS.DIRECTION.value] == direction]
        settled = sum((money(row[PAYBACKS_COLUMNS.AMOUNT.value]) for row in linked), Decimal(0))
        if linked and (signed < settled or any(row[PAYBACKS_COLUMNS.CURRENCY.value] != currency for row in linked)):
            raise bad_request(
                f"This payment settled {_money_text(settled, linked[0][PAYBACKS_COLUMNS.CURRENCY.value])} of shared "
                "costs. Undo it on the Shared costs page before changing it."
            )


def plan_shared_parts(
    client,
    parts: list[SharedPartRequest] | None,
    *,
    amount: Decimal,
    account_id: str,
    category_id: int,
    tx_date: date,
    transaction_id: str | None = None,
) -> SharedPartsPlan | None:
    """
    Check the parts of a transaction about to be saved, against each other and against what was
    already paid back. `parts` None keeps the current ones, which still have to fit the new
    amount. Returns None when there is nothing to write.
    """
    existing: list[dict] = []
    if transaction_id:
        existing = (
            client.table("fct_shared_costs")
            .select(",".join([
                SHARED_COSTS_COLUMNS.ID.value, SHARED_COSTS_COLUMNS.PERSON_ID.value,
                SHARED_COSTS_COLUMNS.AMOUNT.value, SHARED_COSTS_COLUMNS.CURRENCY.value, _ITEMS_EMBED,
            ]))
            .eq(SHARED_COSTS_COLUMNS.TRANSACTION_ID.value, transaction_id)
            .eq(SHARED_COSTS_COLUMNS.DIRECTION.value, OWED_TO_ME)
            .execute()
        ).data or []
    currency = account_currency(client, account_id) if transaction_id or parts else ""
    if transaction_id:
        _check_linked_payments(client, transaction_id, amount, currency)
    if not parts and not existing:
        return None

    people = load_people(client)
    plan = SharedPartsPlan(currency=currency, date=tx_date)

    if parts is None:
        wanted = [
            (row[SHARED_COSTS_COLUMNS.PERSON_ID.value], people[row[SHARED_COSTS_COLUMNS.PERSON_ID.value]],
             money(row[SHARED_COSTS_COLUMNS.AMOUNT.value]))
            for row in existing
        ]
    else:
        wanted = [(*find_person(people, part.person_id, part.person_name), part.amount) for part in parts]

    names = [name.lower() for _, name, _ in wanted]
    if len(set(names)) != len(names):
        raise bad_request("Each person can only be listed once.")
    if wanted and amount >= 0:
        raise bad_request("Only an expense can be shared.")
    if sum((part for _, _, part in wanted), Decimal(0)) > -amount:
        raise bad_request("The parts add up to more than the expense.")
    if parts:
        require_expense_category(client, category_id)

    wanted_by_person = {person_id: part for person_id, _, part in wanted if person_id}
    cost_ids: dict[str, str] = {}
    for row in existing:
        person_id = row[SHARED_COSTS_COLUMNS.PERSON_ID.value]
        paid = paid_of(row)
        left = wanted_by_person.get(person_id, Decimal(0))
        if left < paid:
            raise bad_request(
                f"{people[person_id]} already paid back {_money_text(paid, row[SHARED_COSTS_COLUMNS.CURRENCY.value])} "
                "of this. Undo that payment on the Shared costs page first."
            )
        if paid and row[SHARED_COSTS_COLUMNS.CURRENCY.value] != currency:
            raise bad_request(
                f"{people[person_id]} already paid back a part of this in another currency. "
                "Undo that payment on the Shared costs page first."
            )
        if left:
            cost_ids[person_id] = row[SHARED_COSTS_COLUMNS.ID.value]
        else:
            plan.delete.append(row[SHARED_COSTS_COLUMNS.ID.value])

    plan.keep = [
        (cost_ids.get(person_id) if person_id else None, person_id, name, part)
        for person_id, name, part in wanted
    ]
    return plan


def save_shared_parts(client, plan: SharedPartsPlan, transaction_id: str, user_id: str) -> None:
    """Write a plan. New and changed parts go in one statement, so they are saved together or not at all."""
    rows = [
        {
            SHARED_COSTS_COLUMNS.ID.value: cost_id or str(uuid.uuid4()),
            SHARED_COSTS_COLUMNS.USER_ID.value: user_id,
            SHARED_COSTS_COLUMNS.PERSON_ID.value: person_id or create_person(client, name, user_id),
            SHARED_COSTS_COLUMNS.DIRECTION.value: OWED_TO_ME,
            SHARED_COSTS_COLUMNS.AMOUNT.value: float(amount),
            SHARED_COSTS_COLUMNS.CURRENCY.value: plan.currency,
            SHARED_COSTS_COLUMNS.DATE.value: plan.date.isoformat(),
            SHARED_COSTS_COLUMNS.TRANSACTION_ID.value: transaction_id,
        }
        for cost_id, person_id, name, amount in plan.keep
    ]
    if rows:
        client.table("fct_shared_costs").upsert(rows).execute()
    if plan.delete:
        client.table("fct_shared_costs").delete().in_(SHARED_COSTS_COLUMNS.ID.value, plan.delete).execute()
