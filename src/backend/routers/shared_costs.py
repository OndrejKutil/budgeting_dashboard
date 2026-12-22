import logging
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any

import fastapi
from fastapi import APIRouter, Depends, Query, Request, status

from ..auth.auth import api_key_auth, get_current_user
from ..data.database import get_db_client
from ..helper.columns import (
    PAYBACK_ITEMS_COLUMNS,
    PAYBACKS_COLUMNS,
    PAYMENT_DETAILS_COLUMNS,
    PEOPLE_COLUMNS,
    SHARED_COSTS_COLUMNS,
    TRANSACTIONS_COLUMNS,
)
from ..helper.rate_limiter import RATE_LIMITS, limiter
from ..helper.shared_costs import (
    I_OWE,
    OWED_TO_ME,
    QR_CURRENCIES,
    Balance,
    Payback,
    allocate,
    build_spayd,
    currency_totals,
    match_payment,
    money,
    normalize_account,
    open_balances,
    request_message,
)
from ..helper.shared_costs_store import (
    account_currency,
    bad_request,
    create_person,
    find_person,
    is_uuid,
    load_cost_rows,
    load_people,
    require_expense_category,
    to_cost,
)
from ..helper.transaction_filters import fetch_all_pages
from ..schemas.shared_costs import (
    CreatedPaybackData,
    CreatedPaybackResponse,
    OpenCostData,
    OwedCostRequest,
    PaybackData,
    PaybackRequest,
    PaybackSuggestion,
    PaybackSuggestionsResponse,
    PaymentDetailsData,
    PaymentDetailsRequest,
    PaymentDetailsResponse,
    PaymentRequestData,
    PaymentRequestResponse,
    PersonData,
    PersonDetailData,
    PersonDetailResponse,
    PersonRequest,
    PersonResponse,
    SharedBalance,
    SharedCostsMessage,
    SharedCurrencyTotal,
    SharedOverviewData,
    SharedOverviewResponse,
    SuggestedCost,
)

logger = logging.getLogger(__name__)

router = APIRouter()

#? This router prefix is /shared-costs

_PAYBACK_DIRECTION = {"received": OWED_TO_ME, "paid": I_OWE}


@contextmanager
def _failing_as(detail: str) -> Iterator[None]:
    """Unexpected errors become a 500 with this text; a refusal meant for the user passes through."""
    try:
        yield
    except fastapi.HTTPException:
        raise
    except Exception as e:
        logger.error(f"{detail}: {e}")
        raise fastapi.HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=detail) from e


def _not_found(detail: str) -> fastapi.HTTPException:
    return fastapi.HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=detail)


def _balance_data(balance: Balance, person_name: str) -> SharedBalance:
    return SharedBalance(
        person_id=balance.person_id,
        person_name=person_name,
        direction=balance.direction,  # type: ignore[arg-type]
        currency=balance.currency,
        open_amount=float(balance.open_amount),
        cost_count=len(balance.costs),
        oldest_date=balance.costs[0].date,
        label=balance.costs[0].label if len(balance.costs) == 1 else "",
    )


def _people_by_name(people: dict[str, str]) -> list[PersonData]:
    return [
        PersonData(person_id=person_id, person_name=name)
        for person_id, name in sorted(people.items(), key=lambda item: item[1].lower())
    ]


def _payment_details(client) -> PaymentDetailsData | None:
    rows = (
        client.table("dim_payment_details")
        .select(f"{PAYMENT_DETAILS_COLUMNS.IBAN.value},{PAYMENT_DETAILS_COLUMNS.PAYEE_NAME.value}")
        .execute()
    ).data
    return PaymentDetailsData(**rows[0]) if rows else None


# ================================================================================================
#                                   Overview and people
# ================================================================================================

@router.get("/", response_model=SharedOverviewResponse)
@limiter.limit(RATE_LIMITS["read_only"])
async def get_overview(
    request: Request,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> SharedOverviewResponse:
    """Who owes the user and whom the user owes, per person and per currency."""
    with _failing_as("Failed to load shared costs"):
        client = get_db_client(user["access_token"])
        people = load_people(client)
        balances = open_balances(to_cost(row) for row in load_cost_rows(client))
        payback_rows = fetch_all_pages(
            client.table("fct_paybacks")
            .select(",".join(c.value for c in (
                PAYBACKS_COLUMNS.PERSON_ID, PAYBACKS_COLUMNS.DIRECTION, PAYBACKS_COLUMNS.AMOUNT,
                PAYBACKS_COLUMNS.CURRENCY, PAYBACKS_COLUMNS.PAID_ON,
            )))
            .order(PAYBACKS_COLUMNS.ID.value)
        )
        paybacks = [
            Payback(
                amount=money(row[PAYBACKS_COLUMNS.AMOUNT.value]),
                currency=row[PAYBACKS_COLUMNS.CURRENCY.value],
                direction=row[PAYBACKS_COLUMNS.DIRECTION.value],
                paid_on=date.fromisoformat(row[PAYBACKS_COLUMNS.PAID_ON.value]),
            )
            for row in payback_rows
        ]
        still_open = {balance.person_id for balance in balances}
        settled_on = [
            row[PAYBACKS_COLUMNS.PAID_ON.value] for row in payback_rows
            if row[PAYBACKS_COLUMNS.PERSON_ID.value] not in still_open
        ]
        return SharedOverviewResponse(
            success=True,
            message="Shared costs retrieved successfully",
            data=SharedOverviewData(
                people=_people_by_name(people),
                totals=[
                    SharedCurrencyTotal(
                        currency=total.currency,
                        owed_to_me=float(total.owed_to_me),
                        people_owing=total.people_owing,
                        i_owe=float(total.i_owe),
                        people_owed=total.people_owed,
                        paid_back_recently=float(total.paid_back_recently),
                    )
                    for total in currency_totals(balances, paybacks, date.today())
                ],
                balances=[_balance_data(balance, people[balance.person_id]) for balance in balances],
                settled=_people_by_name({k: v for k, v in people.items() if k not in still_open}),
                last_settled_on=date.fromisoformat(max(settled_on)) if settled_on else None,
            ),
        )


@router.post("/people", response_model=PersonResponse)
@limiter.limit(RATE_LIMITS["write"])
async def add_person(
    request: Request,
    person: PersonRequest,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> PersonResponse:
    """Add someone to share costs with. A name that is already there returns that person."""
    with _failing_as("Failed to add the person"):
        client = get_db_client(user["access_token"])
        person_id, name = find_person(load_people(client), None, person.person_name)
        person_id = person_id or create_person(client, name, user["user_id"])
        return PersonResponse(success=True, message="Person added", data=PersonData(person_id=person_id, person_name=name))


@router.get("/people/{person_id}", response_model=PersonDetailResponse)
@limiter.limit(RATE_LIMITS["read_only"])
async def get_person(
    request: Request,
    person_id: str,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> PersonDetailResponse:
    """One person: what is open and every payment so far."""
    with _failing_as("Failed to load this person"):
        client = get_db_client(user["access_token"])
        _, name = find_person(load_people(client), person_id, None)

        rows = {row[SHARED_COSTS_COLUMNS.ID.value]: row for row in load_cost_rows(client, person_id)}
        costs = {cost_id: to_cost(row) for cost_id, row in rows.items()}
        payback_rows = fetch_all_pages(
            client.table("fct_paybacks")
            .select(
                "payback_id_pk,direction,amount,currency,paid_on,transaction_id_fk,created_at,"
                "fct_transactions(dim_accounts(account_name)),fct_payback_items(shared_cost_id_fk)"
            )
            .eq(PAYBACKS_COLUMNS.PERSON_ID.value, person_id)
            .order(PAYBACKS_COLUMNS.ID.value)
        )
        payback_rows.sort(
            key=lambda row: (row[PAYBACKS_COLUMNS.PAID_ON.value], row[PAYBACKS_COLUMNS.CREATED_AT.value]), reverse=True
        )

        def open_cost(cost_id: str) -> OpenCostData:
            cost = costs[cost_id]
            tx: dict[str, Any] = rows[cost_id].get("fct_transactions") or {}
            notes = tx.get(TRANSACTIONS_COLUMNS.NOTES.value)
            return OpenCostData(
                shared_cost_id=cost.id,
                direction=cost.direction,  # type: ignore[arg-type]
                currency=cost.currency,
                amount=float(cost.amount),
                open_amount=float(cost.open_amount),
                cost_date=cost.date,
                label=cost.label,
                notes=notes if notes != cost.label else None,
                category_id=tx.get(TRANSACTIONS_COLUMNS.CATEGORY_ID.value),
                transaction_id=tx.get(TRANSACTIONS_COLUMNS.ID.value),
                transaction_amount=abs(tx[TRANSACTIONS_COLUMNS.AMOUNT.value]) if tx else None,
            )

        def payback(row: dict[str, Any]) -> PaybackData:
            settled = [costs[item[PAYBACK_ITEMS_COLUMNS.SHARED_COST_ID.value]] for item in row["fct_payback_items"]]
            tx = row["fct_transactions"] or {}
            return PaybackData(
                payback_id=row[PAYBACKS_COLUMNS.ID.value],
                direction=row[PAYBACKS_COLUMNS.DIRECTION.value],
                currency=row[PAYBACKS_COLUMNS.CURRENCY.value],
                amount=row[PAYBACKS_COLUMNS.AMOUNT.value],
                paid_on=row[PAYBACKS_COLUMNS.PAID_ON.value],
                transaction_id=row[PAYBACKS_COLUMNS.TRANSACTION_ID.value],
                account_name=(tx.get("dim_accounts") or {}).get("account_name"),
                labels=[cost.label for cost in sorted(settled, key=lambda c: c.date) if cost.label],
            )

        newest_first = sorted(costs.values(), key=lambda c: (c.date, c.id), reverse=True)
        return PersonDetailResponse(
            success=True,
            message="Person retrieved successfully",
            data=PersonDetailData(
                person_id=person_id,
                person_name=name,
                balances=[_balance_data(balance, name) for balance in open_balances(costs.values())],
                open_costs=[open_cost(cost.id) for cost in newest_first if cost.open_amount > 0],
                history=[payback(row) for row in payback_rows],
            ),
        )


@router.put("/people/{person_id}", response_model=PersonResponse)
@limiter.limit(RATE_LIMITS["write"])
async def rename_person(
    request: Request,
    person_id: str,
    person: PersonRequest,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> PersonResponse:
    """Rename a person."""
    with _failing_as("Failed to rename the person"):
        client = get_db_client(user["access_token"])
        people = load_people(client)
        find_person(people, person_id, None)
        others = {known_id: name for known_id, name in people.items() if known_id != person_id}
        taken_by, name = find_person(others, None, person.person_name)
        if taken_by:
            raise bad_request("Someone with this name is already on your list.")
        (
            client.table("dim_people")
            .update({PEOPLE_COLUMNS.NAME.value: name})
            .eq(PEOPLE_COLUMNS.ID.value, person_id)
            .execute()
        )
        return PersonResponse(success=True, message="Person renamed", data=PersonData(person_id=person_id, person_name=name))


@router.delete("/people/{person_id}", response_model=SharedCostsMessage)
@limiter.limit(RATE_LIMITS["write"])
async def delete_person(
    request: Request,
    person_id: str,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> SharedCostsMessage:
    """
    Delete a person with their shared costs and payments. Transactions stay; the database counts
    them in full again.
    """
    with _failing_as("Failed to delete the person"):
        client = get_db_client(user["access_token"])
        find_person(load_people(client), person_id, None)
        client.table("dim_people").delete().eq(PEOPLE_COLUMNS.ID.value, person_id).execute()
        return SharedCostsMessage(success=True, message="Person deleted")


# ================================================================================================
#                                   What the user owes
# ================================================================================================

@router.post("/owed", response_model=PersonResponse)
@limiter.limit(RATE_LIMITS["write"])
async def add_owed_cost(
    request: Request,
    cost: OwedCostRequest,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> PersonResponse:
    """Note something another person paid for the user. It becomes an expense when it is paid back."""
    with _failing_as("Failed to save what you owe"):
        client = get_db_client(user["access_token"])
        person_id, name = find_person(load_people(client), cost.person_id, cost.person_name)
        person_id = person_id or create_person(client, name, user["user_id"])
        client.table("fct_shared_costs").insert({
            SHARED_COSTS_COLUMNS.USER_ID.value: user["user_id"],
            SHARED_COSTS_COLUMNS.PERSON_ID.value: person_id,
            SHARED_COSTS_COLUMNS.DIRECTION.value: I_OWE,
            SHARED_COSTS_COLUMNS.AMOUNT.value: float(cost.amount),
            SHARED_COSTS_COLUMNS.CURRENCY.value: cost.currency,
            SHARED_COSTS_COLUMNS.DATE.value: cost.cost_date.isoformat(),
            SHARED_COSTS_COLUMNS.DESCRIPTION.value: (cost.description or "").strip() or None,
        }).execute()
        return PersonResponse(success=True, message="Saved", data=PersonData(person_id=person_id, person_name=name))


@router.delete("/owed/{shared_cost_id}", response_model=SharedCostsMessage)
@limiter.limit(RATE_LIMITS["write"])
async def delete_owed_cost(
    request: Request,
    shared_cost_id: str,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> SharedCostsMessage:
    """Remove a debt that was entered by mistake. One that was partly paid is refused."""
    with _failing_as("Failed to remove it"):
        client = get_db_client(user["access_token"])
        rows = (
            client.table("fct_shared_costs")
            .select("shared_cost_id_pk,fct_payback_items(amount)")
            .eq(SHARED_COSTS_COLUMNS.ID.value, shared_cost_id)
            .eq(SHARED_COSTS_COLUMNS.DIRECTION.value, I_OWE)
            .execute()
        ).data if is_uuid(shared_cost_id) else None
        if not rows:
            raise _not_found("This cost no longer exists.")
        if rows[0]["fct_payback_items"]:
            raise bad_request("A part of this is already paid. Undo that payment first.")
        client.table("fct_shared_costs").delete().eq(SHARED_COSTS_COLUMNS.ID.value, shared_cost_id).execute()
        return SharedCostsMessage(success=True, message="Removed")


# ================================================================================================
#                                   Payment requests
# ================================================================================================

@router.get("/payment-details", response_model=PaymentDetailsResponse)
@limiter.limit(RATE_LIMITS["read_only"])
async def get_payment_details(
    request: Request,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> PaymentDetailsResponse:
    """The account people pay the user back to; null until it is filled in."""
    with _failing_as("Failed to load your account number"):
        client = get_db_client(user["access_token"])
        return PaymentDetailsResponse(success=True, message="Payment details retrieved", data=_payment_details(client))


@router.put("/payment-details", response_model=PaymentDetailsResponse)
@limiter.limit(RATE_LIMITS["write"])
async def save_payment_details(
    request: Request,
    details: PaymentDetailsRequest,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> PaymentDetailsResponse:
    """Save the account for payment requests. Czech account numbers are stored as an IBAN."""
    try:
        iban = normalize_account(details.account)
    except ValueError as e:
        raise bad_request(str(e)) from e
    with _failing_as("Failed to save your account number"):
        client = get_db_client(user["access_token"])
        payee_name = " ".join((details.payee_name or "").split()) or None
        client.table("dim_payment_details").upsert({
            PAYMENT_DETAILS_COLUMNS.USER_ID.value: user["user_id"],
            PAYMENT_DETAILS_COLUMNS.IBAN.value: iban,
            PAYMENT_DETAILS_COLUMNS.PAYEE_NAME.value: payee_name,
            PAYMENT_DETAILS_COLUMNS.UPDATED_AT.value: datetime.now(UTC).isoformat(),
        }).execute()
        return PaymentDetailsResponse(
            success=True, message="Payment details saved", data=PaymentDetailsData(iban=iban, payee_name=payee_name)
        )


@router.get("/people/{person_id}/request", response_model=PaymentRequestResponse)
@limiter.limit(RATE_LIMITS["read_only"])
async def get_payment_request(
    request: Request,
    person_id: str,
    currency: str = Query(..., pattern=r"^[A-Z]{3}$", description="Currency of the debt"),
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> PaymentRequestResponse:
    """What to ask this person for: the open total, a message and the text of the QR code."""
    with _failing_as("Failed to prepare the payment request"):
        client = get_db_client(user["access_token"])
        _, name = find_person(load_people(client), person_id, None)
        balance = next(
            (
                b for b in open_balances(to_cost(row) for row in load_cost_rows(client, person_id))
                if b.direction == OWED_TO_ME and b.currency == currency
            ),
            None,
        )
        if balance is None:
            raise bad_request(f"{name} doesn't owe you anything in {currency}.")
        details = _payment_details(client)
        message = request_message(cost.label for cost in reversed(balance.costs))
        return PaymentRequestResponse(
            success=True,
            message="Payment request prepared",
            data=PaymentRequestData(
                person_id=person_id,
                person_name=name,
                amount=float(balance.open_amount),
                currency=currency,
                payment_message=message,
                payment_details=details,
                spayd=build_spayd(details.iban, balance.open_amount, currency, message, details.payee_name)
                if details and currency in QR_CURRENCIES else None,
            ),
        )


# ================================================================================================
#                                   Paybacks
# ================================================================================================

@router.get("/payback-suggestions", response_model=PaybackSuggestionsResponse)
@limiter.limit(RATE_LIMITS["read_only"])
async def get_payback_suggestions(
    request: Request,
    amount: Decimal = Query(..., gt=0, description="Incoming amount"),
    currency: str = Query(..., pattern=r"^[A-Z]{3}$", description="Currency of the account it arrived on"),
    paid_on: date = Query(..., alias="date", description="When it arrived"),
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> PaybackSuggestionsResponse:
    """People whose open costs this incoming amount pays exactly. Costs after `date` don't count."""
    with _failing_as("Failed to look for paybacks"):
        client = get_db_client(user["access_token"])
        costs = [
            cost for row in load_cost_rows(client)
            if (cost := to_cost(row)).direction == OWED_TO_ME and cost.date <= paid_on and cost.currency == currency
        ]
        suggestions: list[PaybackSuggestion] = []
        if costs:
            people = load_people(client)
            for balance in open_balances(costs):
                matched = match_payment(balance.costs, amount)
                if matched:
                    suggestions.append(PaybackSuggestion(
                        person_id=balance.person_id,
                        person_name=people[balance.person_id],
                        currency=currency,
                        amount=float(amount),
                        costs=[
                            SuggestedCost(
                                shared_cost_id=cost.id, label=cost.label, cost_date=cost.date,
                                open_amount=float(cost.open_amount),
                            )
                            for cost in reversed(matched)
                        ],
                    ))
        return PaybackSuggestionsResponse(success=True, message="Suggestions retrieved", data=suggestions)


def _linkable_amount(client, transaction_id: str, direction: str, currency: str) -> tuple[Decimal, date]:
    """How much of a transaction can still settle costs, and its date."""
    rows = (
        client.table("fct_transactions")
        .select("amount,date,dim_accounts(currency)")
        .eq(TRANSACTIONS_COLUMNS.ID.value, transaction_id)
        .execute()
    ).data if is_uuid(transaction_id) else None
    if not rows:
        raise _not_found("This transaction no longer exists.")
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


@router.post("/paybacks", response_model=CreatedPaybackResponse)
@limiter.limit(RATE_LIMITS["write"])
async def record_payback(
    request: Request,
    payload: PaybackRequest,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> CreatedPaybackResponse:
    """
    Record that a debt was paid, in full or in part. When a linked transaction is larger than the
    debt, only the debt is taken out of it.
    """
    with _failing_as("Failed to record the payment"):
        if payload.expense and (payload.direction != "paid" or payload.transaction_id):
            raise bad_request("A new expense is only for money you paid back.")

        client = get_db_client(user["access_token"])
        _, name = find_person(load_people(client), payload.person_id, None)
        open_costs = {
            cost.id: cost for row in load_cost_rows(client, payload.person_id)
            if (cost := to_cost(row)).open_amount > 0
            and cost.direction == _PAYBACK_DIRECTION[payload.direction]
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
            free, paid_on = _linkable_amount(client, payload.transaction_id, payload.direction, payload.currency)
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
                TRANSACTIONS_COLUMNS.USER_ID.value: user["user_id"],
                TRANSACTIONS_COLUMNS.ACCOUNT_ID.value: payload.expense.account_id_fk,
                TRANSACTIONS_COLUMNS.CATEGORY_ID.value: payload.expense.category_id_fk,
                TRANSACTIONS_COLUMNS.AMOUNT.value: -float(amount),
                TRANSACTIONS_COLUMNS.DATE.value: paid_on.isoformat(),
                TRANSACTIONS_COLUMNS.NOTES.value: payload.expense.notes or None,
            }).execute().data[0][TRANSACTIONS_COLUMNS.ID.value]

        payback_id: str | None = None
        try:
            payback_id = client.table("fct_paybacks").insert({
                PAYBACKS_COLUMNS.USER_ID.value: user["user_id"],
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
                    PAYBACK_ITEMS_COLUMNS.USER_ID.value: user["user_id"],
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

        return CreatedPaybackResponse(
            success=True,
            message="Payment recorded",
            data=CreatedPaybackData(
                payback_id=payback_id, amount=float(amount), currency=payload.currency, transaction_id=transaction_id
            ),
        )


@router.delete("/paybacks/{payback_id}", response_model=SharedCostsMessage)
@limiter.limit(RATE_LIMITS["write"])
async def undo_payback(
    request: Request,
    payback_id: str,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> SharedCostsMessage:
    """Undo a payment: its costs are open again. A linked transaction stays and counts in full."""
    with _failing_as("Failed to undo the payment"):
        client = get_db_client(user["access_token"])
        deleted = (
            client.table("fct_paybacks").delete().eq(PAYBACKS_COLUMNS.ID.value, payback_id).execute()
        ).data if is_uuid(payback_id) else None
        if not deleted:
            raise _not_found("This payment no longer exists.")
        return SharedCostsMessage(success=True, message="Payment undone")
