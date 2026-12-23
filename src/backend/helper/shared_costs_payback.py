"""
Recording that a shared cost was paid, for the shared-costs router and the MCP tools. Rejected
input raises an HTTPException with a text for the user.
"""

from __future__ import annotations

from datetime import date
from decimal import Decimal

import fastapi
from fastapi import status

from ..schemas.shared_costs import CreatedPaybackData, PaybackRequest
from .columns import PAYBACK_ITEMS_COLUMNS, PAYBACKS_COLUMNS, TRANSACTIONS_COLUMNS
from .shared_costs import I_OWE, OWED_TO_ME, allocate, money
from .shared_costs_store import (
    account_currency,
    bad_request,
    find_person,
    is_uuid,
    load_cost_rows,
    load_people,
    require_expense_category,
    to_cost,
)

PAYBACK_DIRECTION = {"received": OWED_TO_ME, "paid": I_OWE}


def not_found(detail: str) -> fastapi.HTTPException:
    return fastapi.HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=detail)


def linkable_amount(client, transaction_id: str, direction: str, currency: str) -> tuple[Decimal, date]:
    """How much of a transaction can still settle costs, and its date."""
    rows = (
        client.table("fct_transactions")
        .select("amount,date,dim_accounts(currency)")
        .eq(TRANSACTIONS_COLUMNS.ID.value, transaction_id)
        .execute()
    ).data if is_uuid(transaction_id) else None
    if not rows:
        raise not_found("This transaction no longer exists.")
    amount = money(rows[0][TRANSACTIONS_COLUMNS.AMOUNT.value])
    if direction == "paid":
        amount = -amount
    if amount <= 0:
        raise bad_request("Choose money that came in." if direction == "received" else "Choose money that went out.")
    if rows[0]["dim_accounts"]["currency"] != currency:
        raise bad_request(f"This transaction isn't in {currency}.")
    linked = (
        client.table("fct_paybacks")
        .select(PAYBACKS_COLUMNS.AMOUNT.value)
        .eq(PAYBACKS_COLUMNS.TRANSACTION_ID.value, transaction_id)
        .execute()
    ).data or []
    free = amount - sum((money(row[PAYBACKS_COLUMNS.AMOUNT.value]) for row in linked), Decimal(0))
    if free <= 0:
        raise bad_request("This transaction is already linked to a payment.")
    return free, date.fromisoformat(rows[0][TRANSACTIONS_COLUMNS.DATE.value][:10])


def record_payback(client, user_id: str, payload: PaybackRequest) -> CreatedPaybackData:
    """
    Record that a debt was paid, in full or in part. When a linked transaction is larger than the
    debt, only the debt is taken out of it.
    """
    if payload.expense and (payload.direction != "paid" or payload.transaction_id):
        raise bad_request("A new expense is only for money you paid back.")

    _, name = find_person(load_people(client), payload.person_id, None)
    open_costs = {
        cost.id: cost for row in load_cost_rows(client, payload.person_id)
        if (cost := to_cost(row)).open_amount > 0
        and cost.direction == PAYBACK_DIRECTION[payload.direction]
        and cost.currency == payload.currency
    }
    if payload.shared_cost_ids is not None:
        if any(cost_id not in open_costs for cost_id in payload.shared_cost_ids):
            raise bad_request("One of these costs is already paid. Reload the page.")
        open_costs = {cost_id: open_costs[cost_id] for cost_id in payload.shared_cost_ids}
    if not open_costs:
        raise bad_request(f"There is nothing open with {name} in {payload.currency}.")
    open_total = sum((cost.open_amount for cost in open_costs.values()), Decimal(0))

    amount = payload.amount or open_total
    paid_on = payload.paid_on
    if payload.transaction_id:
        free, paid_on = linkable_amount(client, payload.transaction_id, payload.direction, payload.currency)
        if payload.amount and payload.amount > free:
            raise bad_request(f"Only {free:.2f} {payload.currency} of this transaction is left to link.")
        amount = min(amount, free)
    if amount > open_total:
        raise bad_request(f"That is more than what's open ({open_total:.2f} {payload.currency}).")
    if paid_on is None:
        raise bad_request("Choose the date it was paid.")

    transaction_id = payload.transaction_id
    if payload.expense:
        if account_currency(client, payload.expense.account_id_fk) != payload.currency:
            raise bad_request(f"Choose an account in {payload.currency}.")
        require_expense_category(client, payload.expense.category_id_fk)
        transaction_id = client.table("fct_transactions").insert({
            TRANSACTIONS_COLUMNS.USER_ID.value: user_id,
            TRANSACTIONS_COLUMNS.ACCOUNT_ID.value: payload.expense.account_id_fk,
            TRANSACTIONS_COLUMNS.CATEGORY_ID.value: payload.expense.category_id_fk,
            TRANSACTIONS_COLUMNS.AMOUNT.value: -float(amount),
            TRANSACTIONS_COLUMNS.DATE.value: paid_on.isoformat(),
            TRANSACTIONS_COLUMNS.NOTES.value: payload.expense.notes or None,
        }).execute().data[0][TRANSACTIONS_COLUMNS.ID.value]

    payback_id: str | None = None
    try:
        payback_id = client.table("fct_paybacks").insert({
            PAYBACKS_COLUMNS.USER_ID.value: user_id,
            PAYBACKS_COLUMNS.PERSON_ID.value: payload.person_id,
            PAYBACKS_COLUMNS.DIRECTION.value: payload.direction,
            PAYBACKS_COLUMNS.AMOUNT.value: float(amount),
            PAYBACKS_COLUMNS.CURRENCY.value: payload.currency,
            PAYBACKS_COLUMNS.PAID_ON.value: paid_on.isoformat(),
            PAYBACKS_COLUMNS.TRANSACTION_ID.value: transaction_id,
        }).execute().data[0][PAYBACKS_COLUMNS.ID.value]
        client.table("fct_payback_items").insert([
            {
                PAYBACK_ITEMS_COLUMNS.PAYBACK_ID.value: payback_id,
                PAYBACK_ITEMS_COLUMNS.SHARED_COST_ID.value: cost_id,
                PAYBACK_ITEMS_COLUMNS.USER_ID.value: user_id,
                PAYBACK_ITEMS_COLUMNS.AMOUNT.value: float(part),
            }
            for cost_id, part in allocate(open_costs.values(), amount)
        ]).execute()
    except Exception:
        # Half a payment would hide money from income without settling anything.
        if payback_id:
            client.table("fct_paybacks").delete().eq(PAYBACKS_COLUMNS.ID.value, payback_id).execute()
        if payload.expense and transaction_id:
            client.table("fct_transactions").delete().eq(TRANSACTIONS_COLUMNS.ID.value, transaction_id).execute()
        raise

    return CreatedPaybackData(
        payback_id=payback_id, amount=float(amount), currency=payload.currency, transaction_id=transaction_id
    )
