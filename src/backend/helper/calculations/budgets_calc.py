import datetime
import logging
from decimal import Decimal

from ...helper.columns import BUDGET_COLUMNS, TRANSACTION_TAGS_COLUMNS, TRANSACTIONS_COLUMNS
from ...schemas.base import BudgetPlan, BudgetPlanRow, UnplannedRowResponse
from ...schemas.responses import (
    BudgetResponse,
    BudgetSummaryResponse,
    ExpenseRowResponse,
    IncomeRowResponse,
    InvestmentRowResponse,
    SavingsRowResponse,
)

logger = logging.getLogger(__name__)

def get_month_budget_view(
    month: int,
    year: int,
    access_token: str,
    base_currency: str = 'CZK',
) -> BudgetResponse:
    """
    Fetch the budget plan for the given month/year, merge with actuals,
    and return the structured response. Actuals are converted into base_currency,
    since transaction amounts are stored in the currency of their account.

    Every transaction of the month is read (not just the planned categories), so the response
    also carries the month's real totals and the categories no plan row covers ("Not in plan").
    """
    from ...data.database import get_db_client
    from ..exchange_rates import get_rate
    from .summary_calc import _fetch_summary_transactions

    try:
        supabase = get_db_client(access_token)

        # 1. Fetch the plan
        plan_response = (
            supabase.table("fct_budgets")
            .select(BUDGET_COLUMNS.PLAN_JSON.value)
            .eq(BUDGET_COLUMNS.MONTH.value, month)
            .eq(BUDGET_COLUMNS.YEAR.value, year)
            .limit(1)
            .execute()
        )

        plan_rows: list[BudgetPlanRow] = []
        if plan_response.data and len(plan_response.data) > 0:
            raw_plan = plan_response.data[0].get(BUDGET_COLUMNS.PLAN_JSON.value)
            if raw_plan:
                plan_model = BudgetPlan(**raw_plan)
                plan_rows = plan_model.rows

        tag_ids_needed = list({tid for row in plan_rows if row.tags for tid in row.tags})

        # 2. Every transaction of the month (paged; carries category type/name and account currency)
        start_date = datetime.date(year, month, 1)
        next_month = datetime.date(year + 1, 1, 1) if month == 12 else datetime.date(year, month + 1, 1)
        end_date = next_month - datetime.timedelta(days=1)
        tx_data = _fetch_summary_transactions(access_token, start_date, end_date)

        actuals_map: dict[int, Decimal] = {}  # category_id -> total_amount
        for tx in tx_data:
            # Convert in place so the category, tag and unplanned paths all see base_currency.
            account = tx.get("dim_accounts") or {}
            rate = get_rate(account.get("currency") or base_currency, base_currency)
            amt = Decimal(str(tx.get(TRANSACTIONS_COLUMNS.AMOUNT.value) or 0)) * Decimal(str(rate))
            tx[TRANSACTIONS_COLUMNS.AMOUNT.value] = amt

            c_id = tx.get(TRANSACTIONS_COLUMNS.CATEGORY_ID.value)
            if c_id is not None:
                actuals_map[c_id] = actuals_map.get(c_id, Decimal(0)) + amt

        # 3. Transaction-tag mappings, only for the tags the plan uses
        tx_tag_map: dict[str, set[int]] = {}  # transaction_id -> set of tag_ids
        if tag_ids_needed:
            tag_tx_response = (
                supabase.table("fct_transaction_tags")
                .select(
                    f"{TRANSACTION_TAGS_COLUMNS.TRANSACTION_ID.value},"
                    f"{TRANSACTION_TAGS_COLUMNS.TAG_ID.value}"
                )
                .in_(TRANSACTION_TAGS_COLUMNS.TAG_ID.value, tag_ids_needed)
                .execute()
            )
            for item in tag_tx_response.data or []:
                tx_id = item.get(TRANSACTION_TAGS_COLUMNS.TRANSACTION_ID.value)
                tag_id = item.get(TRANSACTION_TAGS_COLUMNS.TAG_ID.value)
                if tx_id is not None and tag_id is not None:
                    tx_tag_map.setdefault(tx_id, set()).add(tag_id)

        view = _calculate_budget_view(
            plan_rows, actuals_map, month, year,
            tx_data=tx_data if tag_ids_needed else None,
            tx_tag_map=tx_tag_map if tag_ids_needed else None,
        )
        _apply_month_actuals(view, plan_rows, tx_data, tx_tag_map)
        return view

    except Exception as e:
        logger.error(f"Error formulating budget view: {str(e)}")
        raise e


# category_type -> budget group. transfer and exclude never count towards a budget.
_TYPE_TO_GROUP: dict[str, str] = {
    "income": "income",
    "expense": "expense",
    "saving": "saving",
    "investment": "investment",
}


def _row_covers(row: BudgetPlanRow, tx: dict, tx_tag_map: dict[str, set[int]]) -> bool:
    """
    Same rule the row's actual uses: categories only -> category in the list; tags (optionally
    with categories) -> carries one of the tags (and is in one of the categories).
    """
    has_cats = bool(row.category_ids)
    has_tags = bool(row.tags)
    if not has_cats and not has_tags:
        return False
    if has_cats and tx.get(TRANSACTIONS_COLUMNS.CATEGORY_ID.value) not in row.category_ids:  # type: ignore[operator]
        return False
    if has_tags:
        tags_on_tx = tx_tag_map.get(tx.get(TRANSACTIONS_COLUMNS.ID.value) or "")
        return bool(tags_on_tx) and not set(row.tags).isdisjoint(tags_on_tx)  # type: ignore[arg-type]
    return True


def _apply_month_actuals(
    view: BudgetResponse,
    plan_rows: list[BudgetPlanRow],
    tx_data: list[dict],
    tx_tag_map: dict[str, set[int]],
) -> None:
    """
    Fill the month's real totals into view.summary and list the categories with activity that
    no plan row covers. Amounts must already be in base currency. Coverage is decided per
    transaction, so a tag row only claims the transactions that carry its tag.
    """
    totals: dict[str, Decimal] = {g: Decimal(0) for g in _TYPE_TO_GROUP.values()}
    uncovered: dict[int, dict] = {}  # category_id -> {name, group, amount, count}

    for tx in tx_data:
        category = tx.get("dim_categories_users") or {}
        group = _TYPE_TO_GROUP.get(category.get("type") or "")
        if group is None:
            continue
        amount = Decimal(str(tx.get(TRANSACTIONS_COLUMNS.AMOUNT.value) or 0))
        # Same sign convention as plan rows: income positive, money going out positive elsewhere.
        signed = amount if group == "income" else -amount
        totals[group] += signed

        if any(_row_covers(row, tx, tx_tag_map) for row in plan_rows):
            continue
        cat_id = tx.get(TRANSACTIONS_COLUMNS.CATEGORY_ID.value)
        if cat_id is None:
            continue
        entry = uncovered.setdefault(cat_id, {
            "name": category.get("category_name") or "",
            "group": group,
            "amount": Decimal(0),
            "count": 0,
        })
        entry["amount"] += signed
        entry["count"] += 1

    summary = view.summary
    summary.actual_income = totals["income"]
    summary.actual_expense = totals["expense"]
    summary.actual_savings = totals["saving"]
    summary.actual_investments = totals["investment"]
    summary.actual_remaining = totals["income"] - totals["expense"] - totals["saving"] - totals["investment"]

    view.unplanned_rows = sorted(
        (
            UnplannedRowResponse(
                category_id=cat_id,
                name=e["name"],
                group=e["group"],
                actual_amount=e["amount"],
                transaction_count=e["count"],
            )
            # Activity that nets to nothing (a purchase and its refund) has nothing to plan.
            for cat_id, e in uncovered.items()
            if abs(e["amount"]) >= Decimal("0.005")
        ),
        key=lambda r: (r.group, -r.actual_amount),
    )


def _calculate_budget_view(
    plan_rows: list[BudgetPlanRow],
    actuals_map: dict[int, Decimal],
    month: int,
    year: int,
    tx_data: list[dict] | None = None,
    tx_tag_map: dict[str, set[int]] | None = None,
) -> BudgetResponse:
    """
    Pure calculation function for budget view.
    """
    income_rows: list[IncomeRowResponse] = []
    expense_rows: list[ExpenseRowResponse] = []
    savings_rows: list[SavingsRowResponse] = []
    investment_rows: list[InvestmentRowResponse] = []

    total_income_planned = Decimal(0)
    total_expense_planned = Decimal(0)
    total_savings_planned = Decimal(0)
    total_investments_planned = Decimal(0)

    category_id_col = TRANSACTIONS_COLUMNS.CATEGORY_ID.value

    for row in plan_rows:
        actual: Decimal | None = None
        diff_pct: Decimal | None = None

        group_key = row.group.lower().strip()

        has_cats = bool(row.category_ids)
        has_tags = bool(row.tags)

        if has_cats or has_tags:
            actual_val = Decimal(0)

            if has_tags and tx_data is not None and tx_tag_map is not None:
                # Tag-filtered path (optionally also category-filtered)
                row_tag_set = set(row.tags)  # type: ignore[arg-type]
                for tx in tx_data:
                    tx_id = tx.get("id_pk")
                    if tx_id is None:
                        continue
                    if has_cats and tx.get(category_id_col) not in row.category_ids:
                        continue
                    tags_on_tx = tx_tag_map.get(tx_id)
                    if tags_on_tx and not row_tag_set.isdisjoint(tags_on_tx):
                        actual_val += Decimal(str(tx.get(TRANSACTIONS_COLUMNS.AMOUNT.value, 0)))
            elif has_cats:
                # Category-only path
                actual_val = sum(
                    (actuals_map.get(cid, Decimal(0)) for cid in row.category_ids),  # type: ignore[union-attr]
                    Decimal(0),
                )

            # Invert sign for non-income groups
            if group_key != "income":
                actual_val = -actual_val

            actual = actual_val

            if row.amount != 0:
                diff_pct = ((actual - row.amount) / row.amount) * 100
            else:
                diff_pct = Decimal(0)

        # Accumulate planned totals
        if row.include_in_total:
            if group_key == "income":
                total_income_planned += row.amount
            elif group_key == "expense":
                total_expense_planned += row.amount
            elif group_key in ("saving", "savings"):
                total_savings_planned += row.amount
            elif group_key in ("investment", "investments"):
                total_investments_planned += row.amount

        # Build response rows
        if group_key == "income":
            income_rows.append(IncomeRowResponse(
                name=row.name,
                amount=row.amount,
                actual_amount=actual,
                difference_pct=diff_pct,
                category_ids=row.category_ids,
                tags=row.tags,
                include_in_total=row.include_in_total
            ))
        elif group_key == "expense":
            expense_rows.append(ExpenseRowResponse(
                name=row.name,
                amount=row.amount,
                actual_amount=actual,
                difference_pct=diff_pct,
                category_ids=row.category_ids,
                tags=row.tags,
                include_in_total=row.include_in_total
            ))
        elif group_key in ("saving", "savings"):
            savings_rows.append(SavingsRowResponse(
                name=row.name,
                amount=row.amount,
                actual_amount=actual,
                difference_pct=diff_pct,
                category_ids=row.category_ids,
                tags=row.tags,
                include_in_total=row.include_in_total
            ))
        elif group_key in ("investment", "investments"):
            investment_rows.append(InvestmentRowResponse(
                name=row.name,
                amount=row.amount,
                actual_amount=actual,
                difference_pct=diff_pct,
                category_ids=row.category_ids,
                tags=row.tags,
                include_in_total=row.include_in_total
            ))

    remaining = total_income_planned - total_expense_planned - total_savings_planned - total_investments_planned

    summary = BudgetSummaryResponse(
        total_income=total_income_planned,
        total_expense=total_expense_planned,
        total_savings=total_savings_planned,
        total_investments=total_investments_planned,
        remaining_budget=remaining
    )

    return BudgetResponse(
        summary=summary,
        income_rows=income_rows,
        expense_rows=expense_rows,
        savings_rows=savings_rows,
        investment_rows=investment_rows,
        success=True,
        message=f"Budget for {month}/{year} retrieved successfully"
    )
