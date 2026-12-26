import datetime
import logging
from collections.abc import Callable
from decimal import Decimal

from ...helper.columns import (
    BUDGET_COLUMNS,
    FUND_WITHDRAWAL_CATEGORY,
    TRANSACTION_TAGS_COLUMNS,
    TRANSACTIONS_COLUMNS,
)
from ...schemas.base import (
    BudgetPlan,
    BudgetPlanRow,
    FixedOverride,
    FixedRowResponse,
    UnplannedRowResponse,
)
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

    With recurring matching on, the month's recurring occurrences come back as fixed_rows, and
    the transactions linked to an occurrence count there instead of in the plan rows and
    unplanned categories: a "Sport" row then shows sport spending on top of the gym.
    """
    from ...data.database import get_db_client
    from ..exchange_rates import get_rate
    from ..features import is_feature_enabled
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
        overrides: list[FixedOverride] = []
        if plan_response.data and len(plan_response.data) > 0:
            raw_plan = plan_response.data[0].get(BUDGET_COLUMNS.PLAN_JSON.value)
            if raw_plan:
                plan_model = BudgetPlan(**raw_plan)
                plan_rows = plan_model.rows
                overrides = plan_model.fixed_overrides or []

        tag_ids_needed = list({tid for row in plan_rows if row.tags for tid in row.tags})
        # Tag and fund rows are summed per transaction; category-only rows use the category totals.
        per_tx_needed = bool(tag_ids_needed) or any(row.fund_ids for row in plan_rows)

        # 2. Every transaction of the month (paged; carries category type/name and account currency)
        start_date = datetime.date(year, month, 1)
        next_month = datetime.date(year + 1, 1, 1) if month == 12 else datetime.date(year, month + 1, 1)
        end_date = next_month - datetime.timedelta(days=1)
        tx_data = _fetch_summary_transactions(access_token, start_date, end_date)

        for tx in tx_data:
            # Convert in place so the category, tag and unplanned paths all see base_currency.
            account = tx.get("dim_accounts") or {}
            rate = get_rate(account.get("currency") or base_currency, base_currency)
            tx[TRANSACTIONS_COLUMNS.AMOUNT.value] = (
                Decimal(str(tx.get(TRANSACTIONS_COLUMNS.AMOUNT.value) or 0)) * Decimal(str(rate))
            )

        fixed_rows: list[FixedRowResponse] = []
        linked_ids: set[str] = set()
        if is_feature_enabled(access_token, "recurring_matching"):
            fixed_rows, linked_ids = _fetch_fixed_rows(
                supabase, start_date, end_date, tx_data, base_currency, get_rate
            )
        plan_tx = [tx for tx in tx_data if tx.get(TRANSACTIONS_COLUMNS.ID.value) not in linked_ids]

        actuals_map: dict[int, Decimal] = {}  # category_id -> total_amount
        for tx in plan_tx:
            c_id = tx.get(TRANSACTIONS_COLUMNS.CATEGORY_ID.value)
            if c_id is not None:
                actuals_map[c_id] = actuals_map.get(c_id, Decimal(0)) + tx[TRANSACTIONS_COLUMNS.AMOUNT.value]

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
            tx_data=plan_tx if per_tx_needed else None,
            tx_tag_map=tx_tag_map if per_tx_needed else None,
        )
        _apply_month_actuals(view, plan_rows, tx_data, tx_tag_map, linked_ids)
        view.fixed_rows = apply_fixed_overrides(fixed_rows, overrides)
        view.fixed_overrides = overrides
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
    Same rule the row's actual uses. Each filter the row sets must match: the transaction is in
    one of the categories, goes to one of the savings funds, and carries one of the tags. A row
    with no filter covers nothing. A fund row without categories covers every transaction of
    those funds, deposits and withdrawals alike.
    """
    has_cats = bool(row.category_ids)
    has_tags = bool(row.tags)
    has_funds = bool(row.fund_ids)
    if not has_cats and not has_tags and not has_funds:
        return False
    if has_cats and tx.get(TRANSACTIONS_COLUMNS.CATEGORY_ID.value) not in row.category_ids:  # type: ignore[operator]
        return False
    if has_funds and tx.get(TRANSACTIONS_COLUMNS.SAVINGS_FUND_ID.value) not in row.fund_ids:  # type: ignore[operator]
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
    linked_ids: set[str] | frozenset[str] = frozenset(),
) -> None:
    """
    Fill the month's real totals into view.summary and list the categories with activity that
    no plan row covers. Amounts must already be in base currency. Coverage is decided per
    transaction, so a tag row only claims the transactions that carry its tag. Transactions in
    linked_ids belong to a recurring occurrence (the Fixed group): they count in the totals but
    are never "not in plan".

    Money taken out of a savings fund is recorded as income, but nobody earned it: it goes to
    actual_from_funds instead of actual_income, and is never "not in plan". It still counts in
    actual_remaining, because what it paid for is in the expenses.
    """
    from_funds = Decimal(0)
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
        if group == "income" and category.get("category_name") == FUND_WITHDRAWAL_CATEGORY:
            from_funds += signed
            continue
        totals[group] += signed

        if tx.get(TRANSACTIONS_COLUMNS.ID.value) in linked_ids:
            continue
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
    summary.actual_from_funds = from_funds
    summary.actual_remaining = (
        totals["income"] + from_funds - totals["expense"] - totals["saving"] - totals["investment"]
    )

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

    for row in plan_rows:
        actual: Decimal | None = None
        diff_pct: Decimal | None = None

        group_key = row.group.lower().strip()

        has_cats = bool(row.category_ids)
        has_tags = bool(row.tags)
        has_funds = bool(row.fund_ids)

        if has_cats or has_tags or has_funds:
            actual_val = Decimal(0)

            if (has_tags or has_funds) and tx_data is not None:
                # Per-transaction path: tags and/or funds, optionally also category-filtered
                for tx in tx_data:
                    if _row_covers(row, tx, tx_tag_map or {}):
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
                fund_ids=row.fund_ids,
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
                fund_ids=row.fund_ids,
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
                fund_ids=row.fund_ids,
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
                fund_ids=row.fund_ids,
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


# ================================================================================================
#   Fixed (from Recurring)
# ================================================================================================

def _fetch_fixed_rows(
    supabase,
    start: datetime.date,
    end: datetime.date,
    tx_data: list[dict],
    base_currency: str,
    get_rate,
) -> tuple[list[FixedRowResponse], set[str]]:
    """
    The month's recurring occurrences, and the ids of the month's transactions that belong to
    any occurrence (to leave out of the plan rows). Occurrences already linked come from
    fct_recurring_postings; the ones still ahead are projected from each active template's
    next_date and cadence.
    """
    from ...routers.recurring import RECURRING_FIELDS, _today

    tpl_resp = (
        supabase.table("dim_recurring")
        .select(f"{RECURRING_FIELDS},dim_categories_users(category_name,type),dim_accounts(currency)")
        .execute()
    )
    templates = tpl_resp.data or []
    if not templates:
        return [], set()

    # Links of the month's transactions, whichever occurrence they belong to.
    tx_ids = [tx[TRANSACTIONS_COLUMNS.ID.value] for tx in tx_data if tx.get(TRANSACTIONS_COLUMNS.ID.value)]
    linked_ids: set[str] = set()
    for i in range(0, len(tx_ids), 200):  # keep the URL short
        resp = (
            supabase.table("fct_recurring_postings")
            .select("transaction_id_fk")
            .in_("transaction_id_fk", tx_ids[i:i + 200])
            .execute()
        )
        linked_ids.update(r["transaction_id_fk"] for r in (resp.data or []))

    # The month's occurrences that are done, with the amount actually booked.
    postings = (
        supabase.table("fct_recurring_postings")
        .select("recurring_id_fk,occurrence_date,fct_transactions(amount,dim_accounts(currency))")
        .gte("occurrence_date", start.isoformat())
        .lte("occurrence_date", end.isoformat())
        .execute()
    ).data or []

    def to_base(amount: Decimal, currency: str | None) -> Decimal:
        if not currency or currency == base_currency:
            return amount
        try:
            return amount * Decimal(str(get_rate(currency, base_currency)))
        except Exception:
            return amount

    done: list[tuple[str, datetime.date, Decimal | None]] = []
    for p in postings:
        tx = p.get("fct_transactions") or {}
        amount = None
        if tx:
            amount = to_base(Decimal(str(tx.get("amount") or 0)), (tx.get("dim_accounts") or {}).get("currency"))
        done.append((p["recurring_id_fk"], datetime.date.fromisoformat(str(p["occurrence_date"])), amount))

    rows = build_fixed_rows(templates, done, start, end, _today(), to_base)
    return rows, linked_ids


def keep_fixed_overrides(plan_json: dict, saved: dict | None) -> None:
    """
    A save that says nothing about one-off amounts (copying a plan onto this month, an older
    app) keeps the month's own. An empty list removes them.
    """
    if plan_json.get("fixed_overrides") is None:
        plan_json["fixed_overrides"] = (saved or {}).get("fixed_overrides") or []


def apply_fixed_overrides(
    rows: list[FixedRowResponse], overrides: list[FixedOverride]
) -> list[FixedRowResponse]:
    """
    Replace the planned amount of the occurrences that have a one-off amount; the template's
    amount moves to usual_amount. An override whose date no longer matches (the template's day
    was changed) still applies when the month has only one occurrence of that template.
    """
    occurrences: dict[str, int] = {}
    for row in rows:
        occurrences[row.recurring_id] = occurrences.get(row.recurring_id, 0) + 1
    exact = {(o.recurring_id, o.occurrence_date): o.amount for o in overrides}
    by_template = {o.recurring_id: o.amount for o in overrides}

    result = []
    for row in rows:
        amount = exact.get((row.recurring_id, row.occurrence_date))
        if amount is None and occurrences[row.recurring_id] == 1:
            amount = by_template.get(row.recurring_id)
        if amount is not None:
            row = row.model_copy(update={"planned_amount": amount, "usual_amount": row.planned_amount})
        result.append(row)
    return result


def build_fixed_rows(
    templates: list[dict],
    done: list[tuple[str, datetime.date, Decimal | None]],
    start: datetime.date,
    end: datetime.date,
    today: datetime.date,
    to_base: Callable[[Decimal, str | None], Decimal],
) -> list[FixedRowResponse]:
    """
    Pure part of the Fixed group: done occurrences (template id, occurrence date, booked amount
    in base currency or None) plus the active templates' projected occurrences in [start, end].
    Each row is grouped by direction and category type (transfer/exclude templates are left out).
    """
    from ...routers.recurring import _advance_date, _to_template
    from ..recurring_matching import occurrence_window

    by_id = {t["recurring_id_pk"]: t for t in templates}
    rows: list[FixedRowResponse] = []
    seen: set[tuple[str, datetime.date]] = set()

    def group_of(tpl: dict) -> str | None:
        if Decimal(str(tpl["amount"])) > 0:
            return "income"
        ctype = (tpl.get("dim_categories_users") or {}).get("type")
        return _TYPE_TO_GROUP.get(ctype or "") if ctype != "income" else "expense"

    def name_of(tpl: dict) -> str:
        notes = (tpl.get("notes") or "").strip()
        return notes or (tpl.get("dim_categories_users") or {}).get("category_name") or ""

    def planned_of(tpl: dict) -> Decimal:
        currency = (tpl.get("dim_accounts") or {}).get("currency")
        return abs(to_base(Decimal(str(tpl["amount"])), currency))

    for recurring_id, occurrence, amount in done:
        tpl = by_id.get(recurring_id)
        if tpl is None or (group := group_of(tpl)) is None:
            continue
        seen.add((recurring_id, occurrence))
        rows.append(FixedRowResponse(
            recurring_id=recurring_id,
            name=name_of(tpl),
            group=group,
            occurrence_date=occurrence,
            planned_amount=planned_of(tpl),
            actual_amount=abs(amount) if amount is not None else None,
            status="done",
            approximate=tpl.get("amount_mode") == "approximate",
        ))

    for tpl in templates:
        if not tpl.get("is_active", True) or (group := group_of(tpl)) is None:
            continue
        d = datetime.date.fromisoformat(str(tpl["next_date"]))
        template = _to_template(tpl)
        for _ in range(60):  # weekly templates: a handful per month; this is only a safety cap
            if d > end:
                break
            if d >= start and (tpl["recurring_id_pk"], d) not in seen:
                window_end = occurrence_window(template, d)[1] if template.is_flexible else d
                rows.append(FixedRowResponse(
                    recurring_id=tpl["recurring_id_pk"],
                    name=name_of(tpl),
                    group=group,
                    occurrence_date=d,
                    planned_amount=planned_of(tpl),
                    actual_amount=None,
                    status="due" if window_end < today or (not template.is_flexible and d <= today) else "upcoming",
                    approximate=tpl.get("amount_mode") == "approximate",
                ))
            d = _advance_date(d, tpl["cadence"])

    rows.sort(key=lambda r: (r.occurrence_date, r.name))
    return rows
