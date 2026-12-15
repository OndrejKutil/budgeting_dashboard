"""Lookup tools: the user's accounts, savings funds and tags (categories live in categories.py)."""

from typing import Any, cast

import polars as pl
from mcp.server.mcpserver import Context, MCPServer
from pydantic import BaseModel, Field

from ...data.database import get_db_client
from ...helper.calculations import accounts_calc, savings_funds_calc
from ...helper.columns import (
    ACCOUNT_GROUPS_COLUMNS,
    ACCOUNTS_COLUMNS,
    SAVINGS_FUNDS_COLUMNS,
    TAGS_COLUMNS,
    TRANSACTIONS_COLUMNS,
)
from ...helper.exchange_rates import get_rate
from ...helper.transaction_filters import fetch_all_pages
from ..auth import get_mcp_user
from ._common import DEFAULT_CURRENCY, READ_ONLY, Currency, check_currency, db_errors

TX = TRANSACTIONS_COLUMNS


def _rows(data: Any) -> list[dict[str, Any]]:
    """postgrest types `data` as generic JSON; a select always returns a list of flat dicts."""
    return cast(list[dict[str, Any]], data or [])


# ================================================================================================
#                                           Models
# ================================================================================================

class Account(BaseModel):
    id: str = Field(description="Account ID; use it to filter transactions by account")
    name: str
    type: str = Field(description="Account type, e.g. checking, savings, cash, investment")
    currency: str | None = Field(description="Currency the account holds")
    group: str | None = Field(description="Account group name, if the user grouped it")
    is_active: bool = Field(description="False = closed/retired account")
    balance: float = Field(description="Current balance in the account's own currency")
    balance_converted: float = Field(description="Current balance converted into the requested currency")


class AccountList(BaseModel):
    currency: str = Field(description="Currency of balance_converted and total_balance")
    total_balance: float = Field(description="Sum of all account balances, converted")
    accounts: list[Account]


class SavingsFund(BaseModel):
    id: str = Field(description="Savings fund ID; use it to filter transactions by fund")
    name: str
    target_amount: float | None = Field(description="Goal amount, if the user set one")
    current_amount: float = Field(description="Money currently allocated to the fund")
    progress_pct: float | None = Field(description="current_amount / target_amount in percent")
    is_active: bool = Field(description="False = retired fund, kept because transactions use it")


class Tag(BaseModel):
    id: int = Field(description="Tag ID; use it to filter transactions by tag")
    name: str


# ================================================================================================
#                                           Tools
# ================================================================================================

def register(mcp: MCPServer) -> None:

    @mcp.tool(annotations=READ_ONLY)
    def list_accounts(ctx: Context, currency: Currency = DEFAULT_CURRENCY) -> AccountList:
        """
        List the user's money accounts with their current balances.

        Balances are derived from all transactions on each account. Each account has its own
        currency; `balance_converted` and `total_balance` are converted into `currency` so
        accounts can be compared and summed. Use the IDs to filter transactions by account.
        """
        user = get_mcp_user(ctx)
        currency = check_currency(currency)

        with db_errors("load accounts", user):
            db = get_db_client(user.access_token)
            accounts = _rows(db.table("dim_accounts").select(",".join([
                ACCOUNTS_COLUMNS.ID.value,
                ACCOUNTS_COLUMNS.NAME.value,
                ACCOUNTS_COLUMNS.TYPE.value,
                ACCOUNTS_COLUMNS.CURRENCY.value,
                ACCOUNTS_COLUMNS.IS_ACTIVE.value,
                ACCOUNTS_COLUMNS.GROUP_ID.value,
            ])).order(ACCOUNTS_COLUMNS.NAME.value).execute().data)

            groups = {
                row[ACCOUNT_GROUPS_COLUMNS.ID.value]: row[ACCOUNT_GROUPS_COLUMNS.NAME.value]
                for row in _rows(db.table("dim_account_groups").select(
                    f"{ACCOUNT_GROUPS_COLUMNS.ID.value},{ACCOUNT_GROUPS_COLUMNS.NAME.value}"
                ).execute().data)
            }

            # Every transaction, paged past PostgREST's 1000-row cap (ordered by id so pages
            # never overlap), or balances would silently be sums of the first 1000 rows only.
            transactions = fetch_all_pages(
                db.table("fct_transactions")
                .select(f"{TX.ACCOUNT_ID.value},{TX.AMOUNT.value},{TX.DATE.value}")
                .order(TX.ID.value)
            )

        metrics = accounts_calc.calculate_account_metrics(pl.from_dicts(transactions)) if transactions else {}

        result: list[Account] = []
        for row in accounts:
            account_id = str(row[ACCOUNTS_COLUMNS.ID.value])
            account_currency = row.get(ACCOUNTS_COLUMNS.CURRENCY.value)
            balance = metrics[account_id]["current_balance"] if account_id in metrics else 0.0
            result.append(Account(
                id=account_id,
                name=row[ACCOUNTS_COLUMNS.NAME.value],
                type=row[ACCOUNTS_COLUMNS.TYPE.value],
                currency=account_currency,
                group=groups.get(row.get(ACCOUNTS_COLUMNS.GROUP_ID.value)),
                is_active=row.get(ACCOUNTS_COLUMNS.IS_ACTIVE.value) is not False,
                balance=balance,
                balance_converted=round(balance * get_rate(account_currency, currency), 2),
            ))

        return AccountList(
            currency=currency,
            total_balance=round(sum(account.balance_converted for account in result), 2),
            accounts=result,
        )

    @mcp.tool(annotations=READ_ONLY)
    def list_savings_funds(ctx: Context) -> list[SavingsFund]:
        """
        List the user's savings funds (named savings goals) with current amounts and progress.

        A fund is a label on transactions, not an account: money moved "into" a fund stays in
        some account, and current_amount is the net of all transactions tagged with the fund.
        Amounts are summed as recorded, without currency conversion (as in the app).
        Use the IDs to filter transactions by fund.
        """
        user = get_mcp_user(ctx)

        with db_errors("load savings funds", user):
            db = get_db_client(user.access_token)
            funds = _rows(db.table("dim_savings_funds").select(",".join([
                SAVINGS_FUNDS_COLUMNS.ID.value,
                SAVINGS_FUNDS_COLUMNS.NAME.value,
                SAVINGS_FUNDS_COLUMNS.TARGET_AMOUNT.value,
                SAVINGS_FUNDS_COLUMNS.IS_ACTIVE.value,
            ])).order(SAVINGS_FUNDS_COLUMNS.NAME.value).execute().data)

            transactions = fetch_all_pages(
                db.table("fct_transactions")
                .select(f"{TX.SAVINGS_FUND_ID.value},{TX.AMOUNT.value},{TX.DATE.value}")
                .not_.is_(TX.SAVINGS_FUND_ID.value, "null")
                .order(TX.ID.value)
            )

        metrics = savings_funds_calc.calculate_fund_metrics(pl.from_dicts(transactions)) if transactions else {}

        result: list[SavingsFund] = []
        for row in funds:
            fund_id = str(row[SAVINGS_FUNDS_COLUMNS.ID.value])
            current = metrics[fund_id]["current_amount"] if fund_id in metrics else 0.0
            target = row.get(SAVINGS_FUNDS_COLUMNS.TARGET_AMOUNT.value)
            target = float(target) if target is not None else None
            result.append(SavingsFund(
                id=fund_id,
                name=row[SAVINGS_FUNDS_COLUMNS.NAME.value],
                target_amount=target,
                current_amount=current,
                progress_pct=round(current / target * 100, 1) if target else None,
                is_active=row.get(SAVINGS_FUNDS_COLUMNS.IS_ACTIVE.value) is not False,
            ))
        return result

    @mcp.tool(annotations=READ_ONLY)
    def list_tags(ctx: Context) -> list[Tag]:
        """
        List the user's tags, sorted by name.

        Tags are free-form labels on transactions that cut across categories (e.g. a trip,
        a project, "reimbursable"); a transaction can have several. Use the IDs to filter or
        group transactions by tag.
        """
        user = get_mcp_user(ctx)

        with db_errors("load tags", user):
            rows = _rows(
                get_db_client(user.access_token)
                .table("dim_tags")
                .select(f"{TAGS_COLUMNS.ID.value},{TAGS_COLUMNS.NAME.value}")
                .order(TAGS_COLUMNS.NAME.value)
                .execute()
                .data
            )

        return [Tag(id=row[TAGS_COLUMNS.ID.value], name=row[TAGS_COLUMNS.NAME.value]) for row in rows]
