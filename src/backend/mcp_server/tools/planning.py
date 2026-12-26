"""
Write tools for plans: recurring payments (create, edit, delete) and monthly budgets (set, delete).

Validation reuses the app's own request schemas (RecurringRequest, BudgetPlan), so a template or a
budget the AI writes is exactly one the app could have saved. Referenced IDs are checked as the
user's own first: foreign-key checks bypass RLS.
"""

import datetime
from datetime import UTC
from decimal import Decimal
from typing import Annotated, Any, Literal, cast

from mcp.server.mcpserver import Context, MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from pydantic import BaseModel, Field, ValidationError

from ...data.database import get_db_client
from ...helper.calculations.budgets_calc import keep_fixed_overrides
from ...helper.columns import (
    ACCOUNTS_COLUMNS,
    BUDGET_COLUMNS,
    CATEGORIES_COLUMNS,
    RECURRING_COLUMNS,
    TAGS_COLUMNS,
)
from ...helper.imports import fetch_active_fund_ids
from ...schemas.base import BudgetPlan, BudgetPlanRow, FixedOverride
from ...schemas.requests import RecurringRequest
from ..auth import get_mcp_user
from ._common import DESTRUCTIVE, EDIT, WRITE, db_errors
from .imports import owned_ids

REC = RECURRING_COLUMNS
Cadence = Literal["weekly", "biweekly", "monthly", "quarterly", "yearly"]


def _rows(data: Any) -> list[dict[str, Any]]:
    return cast(list[dict[str, Any]], data or [])


def _validation_message(error: ValidationError) -> str:
    return "; ".join(f"{'.'.join(str(p) for p in e['loc']) or 'template'}: {e['msg']}" for e in error.errors())


class SavedRecurring(BaseModel):
    id: str
    account_id: str
    category_id: int
    amount: float
    cadence: str
    next_date: datetime.date
    notes: str | None
    is_active: bool
    auto_post: bool


def _saved(row: dict[str, Any]) -> SavedRecurring:
    return SavedRecurring(
        id=str(row[REC.ID.value]),
        account_id=str(row[REC.ACCOUNT_ID.value]),
        category_id=int(row[REC.CATEGORY_ID.value]),
        amount=float(row[REC.AMOUNT.value]),
        cadence=str(row[REC.CADENCE.value]),
        next_date=row[REC.NEXT_DATE.value],
        notes=row.get(REC.NOTES.value),
        is_active=bool(row.get(REC.IS_ACTIVE.value, True)),
        auto_post=bool(row.get(REC.AUTO_POST.value, False)),
    )


def _check_template(client: Any, template: RecurringRequest) -> None:
    problems = []
    if template.account_id_fk not in owned_ids(client, "dim_accounts", ACCOUNTS_COLUMNS.ID.value, ACCOUNTS_COLUMNS.IS_ACTIVE.value):
        problems.append(f"account {template.account_id_fk} is not one of the user's active accounts")
    if str(template.category_id_fk) not in owned_ids(client, "dim_categories_users", CATEGORIES_COLUMNS.ID.value, CATEGORIES_COLUMNS.IS_ACTIVE.value):
        problems.append(f"category {template.category_id_fk} is not one of the user's active categories")
    if template.savings_fund_id_fk and template.savings_fund_id_fk not in fetch_active_fund_ids(client):
        problems.append(f"savings fund {template.savings_fund_id_fk} is not one of the user's active funds")
    if template.amount == 0:
        problems.append("amount is 0")
    if problems:
        raise ToolError("Nothing was saved: " + "; ".join(problems) + ".")


def _template_row(template: RecurringRequest, user_id: str) -> dict[str, Any]:
    data: dict[str, Any] = template.model_dump()
    data[REC.USER_ID.value] = user_id
    data[REC.AMOUNT.value] = float(data[REC.AMOUNT.value])
    data[REC.NEXT_DATE.value] = data[REC.NEXT_DATE.value].isoformat()
    return data


def register(mcp: MCPServer) -> None:

    # ------------------------------------------------------------------ recurring payments

    @mcp.tool(annotations=WRITE)
    def create_recurring(
        ctx: Context,
        account_id: str,
        category_id: int,
        amount: Annotated[Decimal, Field(description="Signed: negative = a payment, positive = income")],
        cadence: Cadence,
        next_date: Annotated[datetime.date, Field(description="When it is next due")],
        notes: Annotated[str | None, Field(max_length=500, description="e.g. the merchant: Netflix, Rent")] = None,
        savings_fund_id: str | None = None,
        auto_post: Annotated[bool, Field(description="Post each occurrence automatically on its date; needs exact amount and date")] = False,
        amount_mode: Annotated[Literal["exact", "approximate"], Field(description="approximate for bills that vary")] = "exact",
        date_mode: Annotated[Literal["exact", "window", "month"], Field(description="window = within a few days; month = sometime that month")] = "exact",
        date_window_days: Annotated[int | None, Field(ge=1, le=15, description="± days for date_mode window")] = None,
        match_keyword: Annotated[str | None, Field(max_length=100, description="Text in a transaction's notes that marks it as this payment")] = None,
    ) -> SavedRecurring:
        """
        Add a recurring payment or income (rent, salary, subscriptions) the user wants tracked.
        Find candidates with search_transactions; propose them and create only what the user
        agreed to. Check list_recurring first so you don't add one twice.
        """
        user = get_mcp_user(ctx)
        try:
            template = RecurringRequest(
                account_id_fk=account_id, category_id_fk=category_id, savings_fund_id_fk=savings_fund_id,
                amount=amount, cadence=cadence, next_date=next_date, notes=notes, auto_post=auto_post,
                amount_mode=amount_mode, date_mode=date_mode, date_window_days=date_window_days, match_keyword=match_keyword,
            )
        except ValidationError as e:
            raise ToolError(f"Nothing was saved: {_validation_message(e)}") from e
        with db_errors("create the recurring payment", user):
            client = get_db_client(user.access_token)
            _check_template(client, template)
            created = _rows(client.table("dim_recurring").insert(_template_row(template, user.user_id)).execute().data)[0]
        return _saved(created)

    @mcp.tool(annotations=EDIT)
    def update_recurring(
        ctx: Context,
        recurring_id: Annotated[str, Field(description="ID from list_recurring")],
        account_id: str | None = None,
        category_id: int | None = None,
        amount: Decimal | None = None,
        cadence: Cadence | None = None,
        next_date: datetime.date | None = None,
        notes: Annotated[str | None, Field(max_length=500)] = None,
        is_active: Annotated[bool | None, Field(description="False pauses it")] = None,
        auto_post: bool | None = None,
        amount_mode: Literal["exact", "approximate"] | None = None,
        date_mode: Literal["exact", "window", "month"] | None = None,
        date_window_days: Annotated[int | None, Field(ge=1, le=15)] = None,
        match_keyword: Annotated[str | None, Field(max_length=100)] = None,
    ) -> SavedRecurring:
        """Change a recurring payment (new price, new date, pause it). Only the fields you pass change. Only after the user agreed."""
        user = get_mcp_user(ctx)
        given = {
            REC.ACCOUNT_ID.value: account_id, REC.CATEGORY_ID.value: category_id, REC.AMOUNT.value: amount,
            REC.CADENCE.value: cadence, REC.NEXT_DATE.value: next_date, REC.NOTES.value: notes,
            REC.IS_ACTIVE.value: is_active, REC.AUTO_POST.value: auto_post, REC.AMOUNT_MODE.value: amount_mode,
            REC.DATE_MODE.value: date_mode, REC.DATE_WINDOW_DAYS.value: date_window_days, REC.MATCH_KEYWORD.value: match_keyword,
        }
        given = {k: v for k, v in given.items() if v is not None}
        if not given:
            raise ToolError("Nothing to change: pass at least one field.")
        with db_errors("update the recurring payment", user):
            client = get_db_client(user.access_token)
            current = _rows(client.table("dim_recurring").select("*").eq(REC.ID.value, recurring_id).limit(1).execute().data)
            if not current:
                raise ToolError(f"No recurring payment with id {recurring_id}.")
            merged = {k: v for k, v in current[0].items() if k in RecurringRequest.model_fields} | given
            try:
                template = RecurringRequest(**merged)
            except ValidationError as e:
                raise ToolError(f"Nothing was saved: {_validation_message(e)}") from e
            _check_template(client, template)
            row = _template_row(template, user.user_id)
            row[REC.UPDATED_AT.value] = datetime.datetime.now(UTC).isoformat()
            updated = _rows(client.table("dim_recurring").update(row).eq(REC.ID.value, recurring_id).execute().data)[0]
        return _saved(updated)

    @mcp.tool(annotations=DESTRUCTIVE)
    def delete_recurring(ctx: Context, recurring_id: Annotated[str, Field(description="ID from list_recurring")]) -> str:
        """
        Delete a recurring payment. Transactions it already posted stay. To stop it for a while,
        pause it instead (update_recurring with is_active false). Only after the user agreed.
        """
        user = get_mcp_user(ctx)
        with db_errors("delete the recurring payment", user):
            client = get_db_client(user.access_token)
            deleted = _rows(client.table("dim_recurring").delete().eq(REC.ID.value, recurring_id).execute().data)
            if not deleted:
                raise ToolError(f"No recurring payment with id {recurring_id}.")
        return "Recurring payment deleted."

    # ------------------------------------------------------------------ budgets

    @mcp.tool(annotations=EDIT)
    def set_budget(
        ctx: Context,
        year: Annotated[int, Field(ge=2000, le=2100)],
        month: Annotated[int, Field(ge=1, le=12)],
        rows: Annotated[list[BudgetPlanRow], Field(min_length=1, max_length=200)],
        fixed_overrides: Annotated[list[FixedOverride] | None, Field(
            max_length=200,
            description="One-off amounts for recurring payments, this month only. Omit to keep the saved ones; "
                        "a list replaces them all",
        )] = None,
    ) -> str:
        """
        Create or replace the budget for one month. Each row: group (income, expense, saving or
        investment), a name, a planned amount (positive), and the category_ids (optionally
        tags, fund_ids) whose transactions count as its actual. Replaces the whole month's plan:
        read it with get_budget first and keep the rows the user didn't ask to change. Show
        the plan and get a yes first. See get_guide('budgets').
        """
        user = get_mcp_user(ctx)
        plan = BudgetPlan(rows=rows, fixed_overrides=fixed_overrides)
        with db_errors("save the budget", user):
            client = get_db_client(user.access_token)
            categories = owned_ids(client, "dim_categories_users", CATEGORIES_COLUMNS.ID.value)
            tags = owned_ids(client, "dim_tags", TAGS_COLUMNS.ID.value)
            funds = fetch_active_fund_ids(client)
            problems = []
            for row in plan.rows:
                if row.group not in ("income", "expense", "saving", "investment"):
                    problems.append(f"'{row.name}': group must be income, expense, saving or investment")
                problems += [f"'{row.name}': category {c} doesn't exist" for c in row.category_ids or [] if str(c) not in categories]
                problems += [f"'{row.name}': tag {t} doesn't exist" for t in row.tags or [] if str(t) not in tags]
                problems += [f"'{row.name}': savings fund {f} doesn't exist" for f in row.fund_ids or [] if f not in funds]
            if problems:
                raise ToolError("Nothing was saved: " + "; ".join(problems[:10]) + ".")

            existing = _rows(
                client.table("fct_budgets")
                .select(f"{BUDGET_COLUMNS.ID_PK.value},{BUDGET_COLUMNS.PLAN_JSON.value}")
                .eq(BUDGET_COLUMNS.MONTH.value, month).eq(BUDGET_COLUMNS.YEAR.value, year).limit(1).execute().data
            )
            plan_json = plan.model_dump(mode="json")
            keep_fixed_overrides(plan_json, existing[0].get(BUDGET_COLUMNS.PLAN_JSON.value) if existing else None)
            if existing:
                (
                    client.table("fct_budgets")
                    .update({BUDGET_COLUMNS.PLAN_JSON.value: plan_json, BUDGET_COLUMNS.UPDATED_AT.value: datetime.datetime.now(UTC).isoformat()})
                    .eq(BUDGET_COLUMNS.ID_PK.value, existing[0][BUDGET_COLUMNS.ID_PK.value])
                    .execute()
                )
            else:
                client.table("fct_budgets").insert({
                    BUDGET_COLUMNS.USER_ID_FK.value: user.user_id,
                    BUDGET_COLUMNS.MONTH.value: month,
                    BUDGET_COLUMNS.YEAR.value: year,
                    BUDGET_COLUMNS.PLAN_JSON.value: plan_json,
                }).execute()
        return f"{'Replaced' if existing else 'Created'} the budget for {year}-{month:02d} with {len(plan.rows)} row(s)."

    @mcp.tool(annotations=DESTRUCTIVE)
    def delete_budget(ctx: Context, year: Annotated[int, Field(ge=2000, le=2100)], month: Annotated[int, Field(ge=1, le=12)]) -> str:
        """Delete one month's budget plan. Transactions are not affected. Only after the user agreed."""
        user = get_mcp_user(ctx)
        with db_errors("delete the budget", user):
            client = get_db_client(user.access_token)
            deleted = _rows(
                client.table("fct_budgets").delete()
                .eq(BUDGET_COLUMNS.MONTH.value, month).eq(BUDGET_COLUMNS.YEAR.value, year).execute().data
            )
            if not deleted:
                raise ToolError(f"There is no budget for {year}-{month:02d}.")
        return f"Deleted the budget for {year}-{month:02d}."
