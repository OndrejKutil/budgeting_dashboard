"""
How the app works, for the AI: what get_guide(topic) returns.

The server instructions stay short and point here; a model looks a topic up when it needs it
(tool calls are something models do on their own, unlike resources, which clients often only
show when the user attaches them). Keep each topic short, concrete and true to the code: these
words decide how the AI records the user's money.
"""

from typing import Literal

from ..helper.category_guidance import CATEGORY_MATCHING_GUIDANCE

GuideTopic = Literal["overview", "categories", "funds", "transfers", "balances", "budgets", "import"]

GUIDE: dict[str, str] = {
    "overview": """\
Budgeting Dashboard tracks one person's money.

- Accounts: bank accounts, cards, cash, savings and investment accounts, each in one currency.
  An account's balance is the sum of its transactions.
- Transactions: date, signed amount (negative = money out, positive = money in, in the
  account's currency), category, optional savings fund, optional tags, notes.
- Categories have a type that decides where money counts (get_guide('categories')).
- Savings funds are goals kept inside accounts (get_guide('funds')).
- Budgets are monthly plans per category (get_guide('budgets')).
- Recurring items are expected regular payments (list_recurring).
- Imports: every bank-file, screenshot or AI import is one batch the user can undo
  (get_guide('import')).

Analytics (get_month_overview, get_year_overview, summarize_transactions) only count income,
expense, saving and investment categories; exclude rows only move balances.""",

    "categories": f"""\
Category types:
- income: real money coming in (salary, refunds, gifts received). "Savings Funds Withdrawal" is
  the income category for taking money back out of a fund.
- expense: real spending.
- saving: money put aside, usually into a savings fund ("Emergency Fund Saving", "Monthly Saving").
- investment: money sent to investing (broker deposits, pension contributions, crypto).
- exclude: left out of income and spending. Used for moves between the user's own accounts
  ("Exclude") and for "Starting Balance" rows.
- transfer: rarely used; prefer an exclude category for moves between own accounts.

Spending type is the budget bucket of an expense: Core (essentials: rent, groceries, utilities),
Necessary (needed but flexible), Fun (wants), Future (saving, investing, education), Income.

Always prefer the user's existing categories (list_categories). Propose a new one only for a
group of transactions none fits, and only create it after the user agrees.

Matching merchants to categories:
{CATEGORY_MATCHING_GUIDANCE}""",

    "funds": """\
A savings fund is a goal (Emergency fund, Holiday, New car) whose money sits inside the user's
accounts. Its balance is minus the sum of the transactions tagged with it:
- Putting money in: a NEGATIVE row on the account, with savings_fund_id and a saving-type
  category. The account's available balance goes down, the fund goes up, net worth stays.
- Taking money out: a POSITIVE row on the account, with savings_fund_id and the
  "Savings Funds Withdrawal" category (income type).

A separate savings account at the bank can be modelled two ways; ask the user which they want:
1. As a fund: payments to it are fund contributions (above) on the main account. Simple, and
   one statement is enough.
2. As its own account: payments to it are transfers (get_guide('transfers')).""",

    "transfers": """\
A transfer between two of the user's own accounts is two rows with the same amount and opposite
signs, one on each account, both with an exclude-type category (usually "Exclude"), so it moves
balances but is neither income nor spending.

From one statement you only see one side. If the other account is tracked in the app, add the
matching row on it too, in the same import. If that account's own statement is imported later,
its copy of the transfer is skipped as a duplicate when date and amount match; tell the user it
may differ by a day.

If the other account is not in the app, ask: create it (create_account), treat the money as a
savings fund contribution (get_guide('funds')), or record only this side with an exclude
category. Never put own-account transfers in income or expense categories.

Payments to an investment broker are usually investment-type, not transfers, unless the user
tracks the broker as an account.""",

    "balances": """\
An account's balance is the sum of all its transactions. A bank export rarely starts when the
account was opened, so after importing it the balance would be only the movement in the file.

finish_import fixes that with closing_balances: give the balance the statement ends at (most
CSVs have a running-balance column, or ask the user). One "Starting balance" row (exclude
category, dated the day before the account's first imported row) is added so the account ends
exactly there.

For a fund, fund_balances sets what it holds at the import's last date; the opening is booked on
the fund and given back to the account in its starting-balance row, so the account doesn't move.

If the user has been tracking the account in the app already, don't pass a closing balance
unless they ask: it would change their existing balance.""",

    "budgets": """\
A budget is a plan for one month: amounts per category, grouped into income, expenses (by
spending type), savings and investments. get_budget(year, month) shows plan vs actual.
Remaining = income - expenses - savings - investments. Transfer and exclude categories never
count towards a budget. The user edits budgets in the app; there is no tool to write one.""",

    "import": """\
Importing a bank statement (or any list of transactions) the user gives you:

1. Ask which account it belongs to (list_accounts). If it's a new one, propose name, type and
   currency, and create_account only after the user agrees.
2. Read the whole file. Work out dates, signed amounts and the description of each row.
3. Map every row to a category (list_categories; get_guide('categories')). Group what doesn't
   fit and propose new categories with examples; create them only after the user agrees.
4. Find transfers to the user's own accounts and money moved to savings, and ask how to record
   them (get_guide('transfers'), get_guide('funds')).
5. Ask about balances: the closing balance of the account and what each fund holds today
   (get_guide('balances')).
6. Show a summary before saving: rows per month and totals per category, transfers and fund
   rows, and anything you were unsure about. Wait for the user's yes.
7. start_import, then add_import_rows in chunks of up to 500, then finish_import with the exact
   number of rows and the sum of their amounts. Rows already in the app are skipped.
8. Report what was imported and that it can be undone under Import -> Your imports in the app.

Never invent rows, change amounts or drop rows without saying so. If finish_import reports a
count or total mismatch, find the missing or doubled chunk before trying again.""",
}


def guide_text(topic: GuideTopic) -> str:
    return GUIDE[topic]
