import datetime
import os
import sys
from decimal import Decimal

src_path = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../"))
if src_path not in sys.path:
    sys.path.insert(0, src_path)

from backend.helper.calculations.budgets_calc import (  # noqa: E402
    apply_fixed_overrides,
    keep_fixed_overrides,
)
from backend.schemas.base import BudgetPlan, FixedOverride, FixedRowResponse  # noqa: E402

JAN_15 = datetime.date(2027, 1, 15)


def row(day: datetime.date = JAN_15, recurring_id: str = "pay") -> FixedRowResponse:
    return FixedRowResponse(
        recurring_id=recurring_id, name="Pay", group="income", occurrence_date=day,
        planned_amount=Decimal(30000), actual_amount=None, status="upcoming", approximate=True,
    )


def override(day: datetime.date = JAN_15) -> FixedOverride:
    return FixedOverride(recurring_id="pay", occurrence_date=day, amount=Decimal(28500))


def test_override_replaces_the_planned_amount_and_keeps_the_usual_one():
    changed, other = apply_fixed_overrides([row(), row(recurring_id="rent")], [override()])
    assert (changed.planned_amount, changed.usual_amount) == (Decimal(28500), Decimal(30000))
    assert (other.planned_amount, other.usual_amount) == (Decimal(30000), None)


def test_override_follows_a_moved_date_only_when_the_month_has_one_occurrence():
    moved = override(datetime.date(2027, 1, 10))
    assert apply_fixed_overrides([row()], [moved])[0].planned_amount == Decimal(28500)
    weekly = apply_fixed_overrides([row(), row(datetime.date(2027, 1, 22))], [moved])
    assert [r.planned_amount for r in weekly] == [Decimal(30000), Decimal(30000)]


def test_a_save_without_overrides_keeps_the_saved_ones():
    saved = BudgetPlan(rows=[], fixed_overrides=[override()]).model_dump(mode="json")
    plan = BudgetPlan(rows=[]).model_dump(mode="json")
    keep_fixed_overrides(plan, saved)
    assert plan["fixed_overrides"] == saved["fixed_overrides"]

    cleared = BudgetPlan(rows=[], fixed_overrides=[]).model_dump(mode="json")
    keep_fixed_overrides(cleared, saved)
    assert cleared["fixed_overrides"] == []
