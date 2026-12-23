"""
Shared-cost tools: who owes the user money for a part of an expense, and whom the user owes.

Same rules and helpers as the app's Shared costs page. Two things to keep in mind:
- A part of an expense stays on the user's own transaction (negative, full amount). Balances use
  the full amount; budgets and analytics count only the user's own part (`counted_amount`).
- Paying back never creates income by itself: a payment is linked to a transaction, or only
  marked as paid (cash).
"""

import datetime
from decimal import Decimal
from typing import Annotated, Literal

from mcp.server.mcpserver import Context, MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from pydantic import BaseModel, Field

from ...data.database import get_db_client
from ...helper.columns import PAYBACKS_COLUMNS, SHARED_COSTS_COLUMNS, TRANSACTIONS_COLUMNS
from ...helper.shared_costs import I_OWE, open_balances
from ...helper.shared_costs_payback import not_found, record_payback
from ...helper.shared_costs_store import (
    create_person,
    find_person,
    is_uuid,
    load_cost_rows,
    load_people,
    plan_shared_parts,
    save_shared_parts,
    to_cost,
)
from ...helper.transaction_filters import fetch_all_pages
from ...schemas.requests import SharedPartRequest
from ...schemas.shared_costs import PaybackExpense, PaybackRequest
from ..auth import get_mcp_user
from ._common import DESTRUCTIVE, EDIT, READ_ONLY, WRITE, db_errors, http_errors

TX = TRANSACTIONS_COLUMNS
MAX_HISTORY = 20

Currency3 = Annotated[str, Field(pattern="^[A-Za-z]{3}$", description="ISO currency code, e.g. CZK")]


# ================================================================================================
#                                           Models
# ================================================================================================

class OpenCost(BaseModel):
    shared_cost_id: str
    date: datetime.date
    label: str = Field(description="What it was for: the merchant, the note or the category")
    amount: float
    open_amount: float = Field(description="What is still not paid")


class PersonBalance(BaseModel):
    person_id: str
    person: str
    currency: str
    direction: Literal["owed_to_me", "i_owe"] = Field(
        description="owed_to_me: the person owes the user. i_owe: the user owes the person"
    )
    open_amount: float
    costs: list[OpenCost] = Field(description="Oldest first; this is the order a payment settles them in")


class CurrencyTotals(BaseModel):
    currency: str = Field(description="Never converted: each currency stands alone")
    owed_to_me: float
    i_owe: float


class RecentPayment(BaseModel):
    payback_id: str
    person: str
    direction: Literal["received", "paid"] = Field(description="received: they paid the user. paid: the user paid them")
    amount: float
    currency: str
    paid_on: datetime.date
    transaction_id: str | None = Field(description="The transaction it is linked to; null when only marked as paid")


class SharedCostsOverview(BaseModel):
    people: list[str]
    totals: list[CurrencyTotals]
    balances: list[PersonBalance] = Field(description="Only what is still open")
    recent_payments: list[RecentPayment] = Field(description="Newest first; use payback_id with undo_payment")


class SharedPart(BaseModel):
    person: str = Field(max_length=80, description="Who owes this part; a new name adds the person")
    amount: Decimal = Field(gt=0, decimal_places=2, description="Their part, positive, in the transaction's currency")


class SharedPartsSaved(BaseModel):
    transaction_id: str
    parts: list[SharedPart] = Field(description="The parts the expense has now")


class DebtSaved(BaseModel):
    shared_cost_id: str
    person: str


class PaymentSaved(BaseModel):
    payback_id: str
    amount: float
    currency: str
    transaction_id: str | None


class ExpenseForPayment(BaseModel):
    account_id: str = Field(description="Account the money left from (list_accounts), in the payment's currency")
    category_id: int = Field(description="An expense category (list_categories)")
    notes: str | None = Field(default=None, max_length=500, description="A few words, or leave out")


# ================================================================================================
#                                           Tools
# ================================================================================================

def _person_id(client, person: str) -> str:
    """The id of an existing person, by name (any case) or id."""
    people = load_people(client)
    person_id, _ = find_person(people, person if is_uuid(person) else None, None if is_uuid(person) else person)
    if person_id is None:
        raise ToolError(f"There is no person called '{person}'. Known: {', '.join(sorted(people.values())) or 'nobody yet'}.")
    return str(person_id)


def register(mcp: MCPServer) -> None:

    @mcp.tool(annotations=READ_ONLY)
    def get_shared_costs(ctx: Context) -> SharedCostsOverview:
        """
        Who owes the user money and whom the user owes, per person and currency, with the open
        costs behind each balance and the latest payments. Costs are parts of expenses that
        someone else should pay (a dinner split in two) or things another person paid for the
        user. See get_guide('shared_costs').
        """
        user = get_mcp_user(ctx)
        with db_errors("load shared costs", user):
            client = get_db_client(user.access_token)
            people = load_people(client)
            balances = open_balances(to_cost(row) for row in load_cost_rows(client))
            payments = fetch_all_pages(
                client.table("fct_paybacks")
                .select(",".join(c.value for c in (
                    PAYBACKS_COLUMNS.ID, PAYBACKS_COLUMNS.PERSON_ID, PAYBACKS_COLUMNS.DIRECTION, PAYBACKS_COLUMNS.AMOUNT,
                    PAYBACKS_COLUMNS.CURRENCY, PAYBACKS_COLUMNS.PAID_ON, PAYBACKS_COLUMNS.TRANSACTION_ID,
                )))
                .order(PAYBACKS_COLUMNS.ID.value)
            )

        totals: dict[str, CurrencyTotals] = {}
        for balance in balances:
            total = totals.setdefault(balance.currency, CurrencyTotals(currency=balance.currency, owed_to_me=0, i_owe=0))
            if balance.direction == I_OWE:
                total.i_owe += float(balance.open_amount)
            else:
                total.owed_to_me += float(balance.open_amount)
        recent = sorted(payments, key=lambda p: str(p[PAYBACKS_COLUMNS.PAID_ON.value]), reverse=True)[:MAX_HISTORY]
        return SharedCostsOverview(
            people=sorted(people.values(), key=str.lower),
            totals=sorted(totals.values(), key=lambda t: t.currency),
            balances=[
                PersonBalance(
                    person_id=balance.person_id,
                    person=people.get(balance.person_id, "?"),
                    currency=balance.currency,
                    direction=balance.direction,  # type: ignore[arg-type]
                    open_amount=float(balance.open_amount),
                    costs=[
                        OpenCost(
                            shared_cost_id=cost.id, date=cost.date, label=cost.label,
                            amount=float(cost.amount), open_amount=float(cost.open_amount),
                        )
                        for cost in balance.costs
                    ],
                )
                for balance in balances
            ],
            recent_payments=[
                RecentPayment(
                    payback_id=p[PAYBACKS_COLUMNS.ID.value],
                    person=people.get(p[PAYBACKS_COLUMNS.PERSON_ID.value], "?"),
                    direction=p[PAYBACKS_COLUMNS.DIRECTION.value],
                    amount=float(p[PAYBACKS_COLUMNS.AMOUNT.value]),
                    currency=p[PAYBACKS_COLUMNS.CURRENCY.value],
                    paid_on=p[PAYBACKS_COLUMNS.PAID_ON.value],
                    transaction_id=p.get(PAYBACKS_COLUMNS.TRANSACTION_ID.value),
                )
                for p in recent
            ],
        )

    @mcp.tool(annotations=EDIT)
    def set_shared_parts(
        ctx: Context,
        transaction_id: Annotated[str, Field(description="An EXPENSE transaction (negative amount, expense category)")],
        parts: Annotated[list[SharedPart], Field(max_length=50, description="[] removes all parts")],
    ) -> SharedPartsSaved:
        """
        Say who owes a part of an expense the user paid: e.g. a 900 dinner where a friend owes
        450. REPLACES the transaction's parts, so list everyone who owes something. Afterwards the
        user's own cost is the rest (450), and the friend owes 450 until they pay it back
        (record_payment). The parts can't add up to more than the expense, and a part that was
        already paid back can't shrink below what was paid. Show the user the split and get a yes first.
        """
        user = get_mcp_user(ctx)
        with db_errors("save the shared parts", user), http_errors():
            client = get_db_client(user.access_token)
            current = (client.table("fct_transactions").select("*").eq(TX.ID.value, transaction_id).limit(1).execute().data or [])
            if not current:
                raise ToolError(f"No transaction with id {transaction_id}.")
            row = current[0]
            plan = plan_shared_parts(
                client,
                [SharedPartRequest(person_name=p.person, amount=p.amount) for p in parts],
                amount=Decimal(str(row[TX.AMOUNT.value])),
                account_id=str(row[TX.ACCOUNT_ID.value]),
                category_id=int(row[TX.CATEGORY_ID.value]),
                tx_date=datetime.date.fromisoformat(str(row[TX.DATE.value])[:10]),
                transaction_id=transaction_id,
            )
            if plan:
                save_shared_parts(client, plan, transaction_id, user.user_id)
        return SharedPartsSaved(transaction_id=transaction_id, parts=parts)

    @mcp.tool(annotations=WRITE)
    def add_debt(
        ctx: Context,
        person: Annotated[str, Field(max_length=80, description="Who paid for the user; a new name adds the person")],
        amount: Annotated[Decimal, Field(gt=0, decimal_places=2, description="What the user owes, positive")],
        currency: Currency3,
        cost_date: Annotated[datetime.date, Field(description="When the other person paid (YYYY-MM-DD)")],
        description: Annotated[str | None, Field(max_length=200, description="What it was for, a few words")] = None,
    ) -> DebtSaved:
        """
        Note that someone else paid something for the user (they paid the whole bill, the user
        owes their part). No transaction is created: it becomes an expense when the user pays it
        back (record_payment with direction 'paid' and create_expense).
        """
        user = get_mcp_user(ctx)
        with db_errors("save the debt", user), http_errors():
            client = get_db_client(user.access_token)
            person_id, name = find_person(load_people(client), None, person)
            person_id = person_id or create_person(client, name, user.user_id)
            created = client.table("fct_shared_costs").insert({
                SHARED_COSTS_COLUMNS.USER_ID.value: user.user_id,
                SHARED_COSTS_COLUMNS.PERSON_ID.value: person_id,
                SHARED_COSTS_COLUMNS.DIRECTION.value: I_OWE,
                SHARED_COSTS_COLUMNS.AMOUNT.value: float(amount),
                SHARED_COSTS_COLUMNS.CURRENCY.value: currency.upper(),
                SHARED_COSTS_COLUMNS.DATE.value: cost_date.isoformat(),
                SHARED_COSTS_COLUMNS.DESCRIPTION.value: (description or "").strip() or None,
            }).execute().data[0]
        return DebtSaved(shared_cost_id=str(created[SHARED_COSTS_COLUMNS.ID.value]), person=name)

    @mcp.tool(annotations=DESTRUCTIVE)
    def delete_debt(
        ctx: Context,
        shared_cost_id: Annotated[str, Field(description="ID of an 'i_owe' cost from get_shared_costs")],
    ) -> str:
        """Remove a debt (something another person paid for the user) that was entered by mistake. A partly paid one is refused."""
        user = get_mcp_user(ctx)
        with db_errors("remove the debt", user), http_errors():
            client = get_db_client(user.access_token)
            rows = (
                client.table("fct_shared_costs")
                .select("shared_cost_id_pk,fct_payback_items(amount)")
                .eq(SHARED_COSTS_COLUMNS.ID.value, shared_cost_id)
                .eq(SHARED_COSTS_COLUMNS.DIRECTION.value, I_OWE)
                .execute()
            ).data if is_uuid(shared_cost_id) else None
            if not rows:
                raise not_found("This debt doesn't exist.")
            if rows[0]["fct_payback_items"]:
                raise ToolError("A part of this is already paid. Undo that payment first (undo_payment).")
            client.table("fct_shared_costs").delete().eq(SHARED_COSTS_COLUMNS.ID.value, shared_cost_id).execute()
        return "Removed."

    @mcp.tool(annotations=WRITE)
    def record_payment(
        ctx: Context,
        person: Annotated[str, Field(description="An existing person, by name or id (get_shared_costs)")],
        direction: Annotated[
            Literal["received", "paid"],
            Field(description="received: the person paid the user back. paid: the user paid the person"),
        ],
        currency: Currency3,
        amount: Annotated[Decimal | None, Field(gt=0, decimal_places=2, description="Leave out to settle everything open")] = None,
        paid_on: Annotated[datetime.date | None, Field(description="When it was paid; not needed with transaction_id")] = None,
        transaction_id: Annotated[
            str | None,
            Field(description="The existing transaction the money moved in (incoming for 'received', outgoing for 'paid'). "
                              "Leave out when it was cash or isn't in the app."),
        ] = None,
        create_expense: Annotated[
            ExpenseForPayment | None,
            Field(description="Only for 'paid': also add the user's expense for what they paid back"),
        ] = None,
    ) -> PaymentSaved:
        """
        Record that shared costs were settled with one person, oldest costs first. Money that came
        in for a part the user had covered is not income: link the incoming transaction
        (transaction_id) so it isn't counted as earned. A payment without a transaction is only
        marked as paid. Say what will be settled and get a yes first.
        """
        user = get_mcp_user(ctx)
        with db_errors("record the payment", user), http_errors():
            client = get_db_client(user.access_token)
            payload = PaybackRequest(
                person_id=_person_id(client, person),
                direction=direction,
                currency=currency.upper(),
                amount=amount,
                paid_on=paid_on,
                transaction_id=transaction_id,
                expense=PaybackExpense(
                    account_id_fk=create_expense.account_id, category_id_fk=create_expense.category_id,
                    notes=create_expense.notes,
                ) if create_expense else None,
            )
            created = record_payback(client, user.user_id, payload)
        return PaymentSaved(
            payback_id=created.payback_id, amount=created.amount, currency=created.currency,
            transaction_id=created.transaction_id,
        )

    @mcp.tool(annotations=DESTRUCTIVE)
    def undo_payment(
        ctx: Context,
        payback_id: Annotated[str, Field(description="payback_id from get_shared_costs' recent_payments")],
    ) -> str:
        """Undo a recorded payment: its costs are open again. A transaction linked to it stays and counts in full."""
        user = get_mcp_user(ctx)
        with db_errors("undo the payment", user), http_errors():
            client = get_db_client(user.access_token)
            deleted = (
                client.table("fct_paybacks").delete().eq(PAYBACKS_COLUMNS.ID.value, payback_id).execute()
            ).data if is_uuid(payback_id) else None
            if not deleted:
                raise not_found("This payment doesn't exist.")
        return "Payment undone."
