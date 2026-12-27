"""
Transaction tools: `search_transactions` (individual rows) and `summarize_transactions` (totals).

Both take the same filters and build their query with `apply_common_filters`, the code behind
the app's transactions page, so "which rows match" is decided in exactly one place.
"""

from collections import defaultdict
from datetime import date
from typing import Annotated, Any, Literal, cast
from urllib.parse import quote

from mcp.server.mcpserver import Context, MCPServer
from postgrest.types import CountMethod
from pydantic import BaseModel, Field

from ...data.database import get_db_client
from ...helper.columns import TRANSACTIONS_COLUMNS as TX
from ...helper.exchange_rates import get_rate
from ...helper.transaction_filters import apply_common_filters, fetch_all_pages
from ...schemas.base import CategoryType
from ..auth import get_mcp_user
from ._common import DEFAULT_CURRENCY, READ_ONLY, Currency, check_currency, db_errors

# ================================================================================================
#                                     Shared filter parameters
# ================================================================================================

StartDate = Annotated[date | None, Field(description="Only transactions on or after this date (YYYY-MM-DD)")]
EndDate = Annotated[date | None, Field(description="Only transactions on or before this date (YYYY-MM-DD)")]
CategoryIds = Annotated[
    list[int] | None, Field(description="Only these categories (IDs from list_categories)")
]
CategoryTypes = Annotated[
    list[CategoryType] | None,
    Field(description="Only categories of these types, e.g. ['expense'] for spending, ['income'] for income"),
]
AccountIds = Annotated[list[str] | None, Field(description="Only these accounts (IDs from list_accounts)")]
FundIds = Annotated[
    list[str] | None, Field(description="Only these savings funds (IDs from list_savings_funds)")
]
TagIds = Annotated[list[int] | None, Field(description="Only transactions with any of these tags (IDs from list_tags)")]
Text = Annotated[
    str | None,
    Field(description="Case-insensitive substring to look for in the merchant or the notes"),
]
Merchants = Annotated[
    list[str] | None,
    Field(description="Only these merchants, exact names as list_merchants shows them (e.g. ['Billa'])"),
]
OneOff = Annotated[
    bool | None,
    Field(description="true = only transactions marked as one-offs, false = only the others. See get_guide('one_offs')"),
]
MinAmount = Annotated[
    float | None,
    Field(description="Minimum signed amount in the account's currency (expenses are negative)"),
]
MaxAmount = Annotated[
    float | None,
    Field(description="Maximum signed amount in the account's currency (expenses are negative)"),
]


def _build_query(
    user_token: str,
    fields: list[str],
    *,
    count: bool,
    start_date: date | None,
    end_date: date | None,
    category_ids: list[int] | None,
    category_types: list[CategoryType] | None,
    account_ids: list[str] | None,
    savings_fund_ids: list[str] | None,
    tag_ids: list[int] | None,
    text: str | None,
    min_amount: float | None,
    max_amount: float | None,
    merchants: list[str] | None = None,
    one_off: bool | None = None,
):
    """A filtered fct_transactions query with category, account, fund and tag names embedded."""
    # `!inner` turns an embed into an inner join, which is what lets apply_common_filters
    # filter on the embedded table (category type, tag); without a filter, a plain left join
    # keeps transactions that have no tags.
    category_join = "!inner" if category_types else ""
    tag_join = "!inner" if tag_ids else ""
    select = ",".join([
        *fields,
        f"dim_categories_users{category_join}(category_name,type,spending_type)",
        "dim_accounts(account_name,currency)",
        "dim_savings_funds(fund_name)",
        f"fct_transaction_tags{tag_join}(tag_id_fk,dim_tags(tag_name))",
    ])

    db = get_db_client(user_token)
    query = db.table("fct_transactions").select(select, count=CountMethod.exact if count else None)

    def csv(values: list[Any] | None) -> str | None:
        return ",".join(str(getattr(v, "value", v)) for v in values) if values else None

    # Names may contain a comma, so each one is percent-encoded before joining (the filter decodes them).
    merchant_csv = ",".join(quote(name, safe="") for name in merchants) if merchants else None

    return apply_common_filters(
        query,
        start_date=start_date,
        end_date=end_date,
        category_id=csv(category_ids),
        account_id=csv(account_ids),
        savings_fund_id=csv(savings_fund_ids),
        category_type=csv(category_types),
        min_amount=min_amount,
        max_amount=max_amount,
        search=text,
        tag_id=csv(tag_ids),
        merchant=merchant_csv,
        one_off=one_off,
    )


def _embedded(row: dict[str, Any], table: str) -> dict[str, Any]:
    return row.get(table) or {}


def _counted(row: dict[str, Any]) -> float:
    """The user's own part of a transaction (amount less what others owe); the amount if not shared."""
    counted = row.get(TX.COUNTED_AMOUNT.value)
    return float(counted if counted is not None else row[TX.AMOUNT.value])


def _tag_names(row: dict[str, Any]) -> list[str]:
    return [
        link["dim_tags"]["tag_name"]
        for link in row.get("fct_transaction_tags") or []
        if link.get("dim_tags")
    ]


# ================================================================================================
#                                           Models
# ================================================================================================

class Transaction(BaseModel):
    id: str
    date: date
    amount: float = Field(description="Signed amount in the account's currency: negative = money out")
    currency: str | None = Field(description="The account's currency")
    merchant: str | None = Field(description="Who was paid (or who paid); null when none was filled in")
    notes: str | None = Field(description="Free text about this one transaction, apart from the merchant")
    counted_amount: float = Field(
        description="The user's own part: amount adjusted for shared costs. Equals amount when nothing is shared"
    )
    category: str | None
    category_type: CategoryType | None
    account: str | None
    savings_fund: str | None
    tags: list[str]
    is_one_off: bool = Field(description="Marked as a one-off: left out of averages, rates and comparisons")


class TransactionSearchResult(BaseModel):
    total_matching: int = Field(description="How many transactions match the filters in total")
    returned: int = Field(description="How many are in this response (fewer than total_matching = cut off by limit)")
    transactions: list[Transaction]


class SummaryGroup(BaseModel):
    key: str = Field(description="The group: a category, month (YYYY-MM), account, ... name")
    total: float = Field(description="Net sum (inflow + outflow)")
    inflow: float = Field(description="Sum of positive amounts")
    outflow: float = Field(description="Sum of negative amounts (zero or negative)")
    count: int = Field(description="Number of transactions")


class TransactionSummary(BaseModel):
    currency: str = Field(description="Currency all amounts were converted into")
    group_by: str
    transaction_count: int
    total: float = Field(description="Net sum of all matching transactions")
    inflow: float = Field(description="Sum of positive amounts")
    outflow: float = Field(description="Sum of negative amounts (zero or negative)")
    groups: list[SummaryGroup] = Field(
        description="Per-group totals; by month in date order, otherwise largest absolute total first"
    )


GroupBy = Literal[
    "none", "category", "category_type", "spending_type", "account", "savings_fund", "tag", "month", "merchant"
]


# ================================================================================================
#                                           Tools
# ================================================================================================

def register(mcp: MCPServer) -> None:

    @mcp.tool(annotations=READ_ONLY)
    def search_transactions(
        ctx: Context,
        start_date: StartDate = None,
        end_date: EndDate = None,
        category_ids: CategoryIds = None,
        category_types: CategoryTypes = None,
        account_ids: AccountIds = None,
        savings_fund_ids: FundIds = None,
        tag_ids: TagIds = None,
        text: Text = None,
        merchants: Merchants = None,
        one_off: OneOff = None,
        min_amount: MinAmount = None,
        max_amount: MaxAmount = None,
        sort: Annotated[
            Literal["newest", "oldest", "largest_outflow", "largest_inflow"],
            Field(description="Order of results; largest_* sort by amount in the account's own currency"),
        ] = "newest",
        limit: Annotated[int, Field(ge=1, le=200, description="Maximum transactions to return")] = 50,
    ) -> TransactionSearchResult:
        """
        Find individual transactions matching filters, e.g. "what did I spend at Billa in May",
        "my 10 biggest expenses this year", or "transactions tagged Vacation".

        All filters are optional and combine with AND; list filters match any of their values.
        Amounts are signed (negative = money out) in each account's own currency.

        For totals, averages or breakdowns use summarize_transactions instead: it covers every
        matching transaction, while this returns at most `limit` rows.
        """
        user = get_mcp_user(ctx)

        with db_errors("search transactions", user):
            query = _build_query(
                user.access_token,
                [
                    TX.ID.value, TX.DATE.value, TX.AMOUNT.value, TX.COUNTED_AMOUNT.value, TX.MERCHANT.value,
                    TX.NOTES.value, TX.IS_ONE_OFF.value,
                ],
                count=True,
                start_date=start_date, end_date=end_date, category_ids=category_ids,
                category_types=category_types, account_ids=account_ids,
                savings_fund_ids=savings_fund_ids, tag_ids=tag_ids, text=text,
                min_amount=min_amount, max_amount=max_amount, merchants=merchants, one_off=one_off,
            )
            if sort in ("newest", "oldest"):
                descending = sort == "newest"
                query = query.order(TX.DATE.value, desc=descending).order(TX.ID.value, desc=descending)
            else:
                query = query.order(TX.AMOUNT.value, desc=sort == "largest_inflow")
            # postgrest-py 2.x's range() end is inclusive.
            response = query.range(0, limit - 1).execute()

        rows = cast(list[dict[str, Any]], response.data or [])
        transactions = []
        for row in rows:
            category = _embedded(row, "dim_categories_users")
            account = _embedded(row, "dim_accounts")
            transactions.append(Transaction(
                id=str(row[TX.ID.value]),
                date=row[TX.DATE.value],
                amount=float(row[TX.AMOUNT.value]),
                counted_amount=_counted(row),
                currency=account.get("currency"),
                merchant=row.get(TX.MERCHANT.value),
                notes=row.get(TX.NOTES.value),
                category=category.get("category_name"),
                category_type=category.get("type"),
                account=account.get("account_name"),
                savings_fund=_embedded(row, "dim_savings_funds").get("fund_name"),
                tags=_tag_names(row),
                is_one_off=bool(row.get(TX.IS_ONE_OFF.value)),
            ))

        return TransactionSearchResult(
            total_matching=response.count if response.count is not None else len(transactions),
            returned=len(transactions),
            transactions=transactions,
        )

    @mcp.tool(annotations=READ_ONLY)
    def summarize_transactions(
        ctx: Context,
        group_by: Annotated[
            GroupBy,
            Field(description="How to break the total down. 'tag' counts a transaction once per tag "
                              "(untagged ones under '(no tag)'), so tag groups can sum to more than the total."),
        ] = "category",
        start_date: StartDate = None,
        end_date: EndDate = None,
        category_ids: CategoryIds = None,
        category_types: CategoryTypes = None,
        account_ids: AccountIds = None,
        savings_fund_ids: FundIds = None,
        tag_ids: TagIds = None,
        text: Text = None,
        merchants: Merchants = None,
        one_off: OneOff = None,
        min_amount: MinAmount = None,
        max_amount: MaxAmount = None,
        currency: Currency = DEFAULT_CURRENCY,
    ) -> TransactionSummary:
        """
        Total up ALL transactions matching the filters, converted into one currency, optionally
        broken down by category, category type, spending type, account, savings fund, tag,
        merchant or month. Use this for any "how much" question: spending in a period, income
        by month, what a category costs, what a merchant costs, a trend over time.

        Amounts are the user's OWN part: when a cost was shared with someone, only the user's
        share counts (as in the app's analytics), so a 900 dinner split in two counts 450.

        Amounts are signed: expenses are negative, income positive. Pass category_types=['expense']
        for spending only; without a type filter, transfers between the user's own accounts
        (type 'transfer'/'exclude') are included and net out to roughly zero.
        """
        user = get_mcp_user(ctx)
        currency = check_currency(currency)

        with db_errors("summarize transactions", user):
            query = _build_query(
                user.access_token,
                [TX.ID.value, TX.DATE.value, TX.AMOUNT.value, TX.COUNTED_AMOUNT.value, TX.MERCHANT.value],
                count=False,
                start_date=start_date, end_date=end_date, category_ids=category_ids,
                category_types=category_types, account_ids=account_ids,
                savings_fund_ids=savings_fund_ids, tag_ids=tag_ids, text=text,
                min_amount=min_amount, max_amount=max_amount, merchants=merchants, one_off=one_off,
            )
            # Every matching row, paged past the 1000-row cap; id order keeps pages disjoint.
            rows = fetch_all_pages(query.order(TX.ID.value))

        def keys_for(row: dict[str, Any]) -> list[str]:
            category = _embedded(row, "dim_categories_users")
            match group_by:
                case "none":
                    return ["all"]
                case "category":
                    return [category.get("category_name") or "(uncategorized)"]
                case "category_type":
                    return [category.get("type") or "(none)"]
                case "spending_type":
                    return [category.get("spending_type") or "(none)"]
                case "account":
                    return [_embedded(row, "dim_accounts").get("account_name") or "(unknown account)"]
                case "savings_fund":
                    return [_embedded(row, "dim_savings_funds").get("fund_name") or "(no fund)"]
                case "tag":
                    return _tag_names(row) or ["(no tag)"]
                case "month":
                    return [str(row[TX.DATE.value])[:7]]
                case "merchant":
                    return [row.get(TX.MERCHANT.value) or "(no merchant)"]

        inflow = outflow = 0.0
        groups: dict[str, dict[str, float]] = defaultdict(lambda: {"inflow": 0.0, "outflow": 0.0, "count": 0})
        for row in rows:
            account_currency = _embedded(row, "dim_accounts").get("currency") or currency
            amount = _counted(row) * get_rate(account_currency, currency)
            side = "inflow" if amount > 0 else "outflow"
            if amount > 0:
                inflow += amount
            else:
                outflow += amount
            for key in keys_for(row):
                groups[key][side] += amount
                groups[key]["count"] += 1

        summary_groups = [
            SummaryGroup(
                key=key,
                total=round(g["inflow"] + g["outflow"], 2),
                inflow=round(g["inflow"], 2),
                outflow=round(g["outflow"], 2),
                count=int(g["count"]),
            )
            for key, g in groups.items()
        ]
        if group_by == "month":
            summary_groups.sort(key=lambda g: g.key)
        else:
            summary_groups.sort(key=lambda g: abs(g.total), reverse=True)

        return TransactionSummary(
            currency=currency,
            group_by=group_by,
            transaction_count=len(rows),
            total=round(inflow + outflow, 2),
            inflow=round(inflow, 2),
            outflow=round(outflow, 2),
            groups=summary_groups,
        )
