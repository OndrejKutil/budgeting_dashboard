"""
Unit tests for the recurring matching rules (helper/recurring_matching.py) and the request
validation that goes with them. The database side (routers/recurring.py::_run_matching) only
feeds these functions and writes their decisions.
"""

import os
import sys
from datetime import date
from decimal import Decimal

import pytest
from pydantic import ValidationError

current_dir = os.path.dirname(os.path.abspath(__file__))
src_path = os.path.abspath(os.path.join(current_dir, "../../"))
if src_path not in sys.path:
    sys.path.insert(0, src_path)

from backend.helper import recurring_matching as rm  # noqa: E402
from backend.schemas.requests import RecurringRequest  # noqa: E402


def salary(**kw) -> rm.Template:
    base = dict(
        id="salary", account_id="bank", category_id=1, amount=Decimal("45000"),
        next_date=date(2026, 12, 10), amount_mode="approximate", date_mode="month",
    )
    base.update(kw)
    return rm.Template(**base)  # type: ignore[arg-type]


def netflix(**kw) -> rm.Template:
    base = dict(id="netflix", account_id="card", category_id=5, amount=Decimal("-329"), next_date=date(2026, 12, 15))
    base.update(kw)
    return rm.Template(**base)  # type: ignore[arg-type]


def tx(id, amount, d, category=1, account="bank", notes=None) -> rm.Tx:
    return rm.Tx(id=id, account_id=account, category_id=category, amount=Decimal(str(amount)), date=d, notes=notes)


# ================================================================================================
#                                   Windows
# ================================================================================================

def test_windows_per_date_mode():
    assert rm.occurrence_window(salary()) == (date(2026, 12, 1), date(2026, 12, 31))
    assert rm.occurrence_window(salary(next_date=date(2027, 2, 10))) == (date(2027, 2, 1), date(2027, 2, 28))
    assert rm.occurrence_window(netflix()) == (date(2026, 12, 12), date(2026, 12, 18))
    assert rm.occurrence_window(salary(date_mode="window", date_window_days=5)) == (date(2026, 12, 5), date(2026, 12, 15))


def test_matchable_only_once_window_opens_and_not_too_old():
    assert not rm.is_matchable(netflix(), date(2026, 12, 11))
    assert rm.is_matchable(netflix(), date(2026, 12, 12))
    assert rm.is_matchable(netflix(next_date=date(2026, 11, 15)), date(2026, 12, 20))
    assert not rm.is_matchable(netflix(next_date=date(2026, 8, 1)), date(2026, 12, 20))


# ================================================================================================
#                                   Scoring and decisions
# ================================================================================================

def test_salary_links_automatically():
    txs = [
        tx("pay", 46230, date(2026, 12, 12), notes="PAYROLL ACME S.R.O. 12/2026"),
        tx("refund", 300, date(2026, 12, 3), category=9),  # income, other category, no keyword: not a candidate
    ]
    scored = rm.candidates_for(salary(), txs, set())
    assert [s.tx.id for s in scored] == ["pay"]
    assert scored[0].score == 3  # category, amount (+2.7 %), account
    assert rm.decide(salary(), scored) == rm.Decision("link", (scored[0],))


def test_direction_window_and_linked_are_filtered():
    txs = [
        tx("out", -45000, date(2026, 12, 12)),            # wrong direction
        tx("nov", 45000, date(2026, 11, 28)),             # outside the month
        tx("taken", 45000, date(2026, 12, 12)),           # already linked
    ]
    assert rm.candidates_for(salary(), txs, {"taken"}) == []


def test_keyword_matches_ignoring_case_and_accents():
    tpl = salary(category_id=99, match_keyword="Společnost")
    scored = rm.candidates_for(tpl, [tx("pay", 45500, date(2026, 12, 9), notes="SPOLECNOST a.s. mzda")], set())
    assert scored and scored[0].keyword and not scored[0].category
    assert scored[0].score == 3  # keyword, amount, account
    assert rm.decide(tpl, scored).action == "link"


def test_account_and_amount_alone_are_not_enough():
    # Right account, right amount, but a different category and no keyword: not a candidate.
    assert rm.candidates_for(netflix(), [tx("x", -329, date(2026, 12, 15), category=6, account="card")], set()) == []


def test_two_strong_candidates_ask_for_flexible_template():
    txs = [tx("a", 45000, date(2026, 12, 10)), tx("b", 44000, date(2026, 12, 20))]
    decision = rm.decide(salary(), rm.candidates_for(salary(), txs, set()))
    assert decision.action == "ask"
    assert [s.tx.id for s in decision.candidates] == ["a", "b"]  # closest date first


def test_weak_candidate_asks_for_flexible_template_only():
    # Category + account + keyword, amount way off: offered, not linked... (approximate: 3 points links)
    weak = [tx("bonus", 90000, date(2026, 12, 10), notes="ACME bonus")]
    tpl = salary(match_keyword="ACME", account_id="other")  # category + keyword = 2
    assert rm.decide(tpl, rm.candidates_for(tpl, weak, set())).action == "ask"
    # An exact template never prompts.
    gym = netflix(category_id=1, account_id="bank", amount=Decimal("45000"))
    assert rm.decide(gym, rm.candidates_for(gym, weak, set())).action == "none"


def test_category_and_account_alone_dont_prompt():
    # Grandma's birthday money in the allowance's category and account: not worth a question.
    allowance = salary(amount=Decimal("6000"), amount_mode="exact", match_keyword="Táta")
    gift = [tx("gift", 4000, date(2026, 12, 2), notes="Babička Alena narozeniny")]
    assert rm.decide(allowance, rm.candidates_for(allowance, gift, set())).action == "none"


def test_exact_amount_is_required_to_link():
    # Dad's name-day money arrives before the monthly 6 000: right category, account and keyword,
    # wrong amount. Asked about, never linked; the real payment then links on its own.
    allowance = salary(amount=Decimal("6000"), amount_mode="exact", match_keyword="Táta", next_date=date(2026, 11, 15))
    early = tx("svatek", 1000, date(2026, 11, 20), notes="Táta peníze k svátku")
    first = rm.decide(allowance, rm.candidates_for(allowance, [early], set()))
    assert first.action == "ask"
    real = tx("monthly", 6000, date(2026, 11, 23), notes="Táta 11/2026")
    second = rm.decide(allowance, rm.candidates_for(allowance, [early, real], set()))
    assert second.action == "link" and second.candidates[0].tx.id == "monthly"
    # An approximate amount may be off (a bonus month) and still link on the other signals.
    bonus = tx("bonus", 60000, date(2026, 12, 10), notes="PAYROLL ACME")
    tpl = salary(match_keyword="ACME")
    assert rm.decide(tpl, rm.candidates_for(tpl, [bonus], set())).action == "link"


def test_exact_template_links_hand_typed_payment():
    t = tx("typed", -329, date(2026, 12, 14), category=5, account="card")
    scored = rm.candidates_for(netflix(), [t], set())
    assert rm.decide(netflix(), scored).action == "link"
    # Exact amounts allow 1 %: a 10 % different payment only scores category + account.
    other = tx("other", -362, date(2026, 12, 14), category=5, account="card")
    assert rm.decide(netflix(), rm.candidates_for(netflix(), [other], set())).action == "none"


def test_amount_tolerance():
    assert rm.amount_close(Decimal("45000"), Decimal("51000"), approximate=True)        # +13 %
    assert not rm.amount_close(Decimal("45000"), Decimal("52000"), approximate=True)    # +15.6 %
    assert rm.amount_close(Decimal("-329"), Decimal("-331"), approximate=False)
    assert not rm.amount_close(Decimal("-329"), Decimal("-335"), approximate=False)


@pytest.mark.parametrize(("notes", "expected"), [
    ("PAYROLL ACME S.R.O. 12/2026 VS 4411", "PAYROLL ACME"),
    ("Netflix.com 4411", "Netflix.com"),
    ("12/2026 4411", None),
    (None, None),
    ("x", None),
])
def test_suggest_keyword(notes, expected):
    assert rm.suggest_keyword(notes) == expected


# ================================================================================================
#                                   Request validation
# ================================================================================================

def _req(**kw) -> RecurringRequest:
    base = dict(account_id_fk="a", category_id_fk=1, amount=Decimal("45000"), cadence="monthly", next_date=date(2026, 12, 10))
    base.update(kw)
    return RecurringRequest(**base)  # type: ignore[arg-type]


def test_request_defaults_are_todays_behaviour():
    r = _req()
    assert (r.amount_mode, r.date_mode, r.date_window_days, r.match_keyword) == ("exact", "exact", None, None)


def test_request_normalizes_window_and_keyword():
    assert _req(date_mode="window").date_window_days == 3
    assert _req(date_mode="month", date_window_days=5).date_window_days is None
    assert _req(match_keyword="  ").match_keyword is None
    assert _req(match_keyword=" ACME ").match_keyword == "ACME"


def test_request_rejects_auto_post_on_flexible_template():
    with pytest.raises(ValidationError):
        _req(auto_post=True, amount_mode="approximate")
    with pytest.raises(ValidationError):
        _req(auto_post=True, date_mode="month")
    assert _req(auto_post=True).auto_post is True
