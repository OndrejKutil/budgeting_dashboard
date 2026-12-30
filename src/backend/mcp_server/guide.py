"""
How the app works, for the AI: what get_guide(topic) returns.

The server instructions stay short and point here; a model looks a topic up when it needs it
(tool calls are something models do on their own, unlike resources, which clients often only
show when the user attaches them). Keep each topic short, concrete and true to the code: these
words decide how the AI records the user's money.
"""

from typing import Literal

from ..helper.category_guidance import CATEGORY_MATCHING_GUIDANCE

GuideTopic = Literal[
    "overview", "categories", "merchants", "funds", "transfers", "balances", "budgets",
    "shared_costs", "one_offs", "investments", "import",
]

GUIDE: dict[str, str] = {
    "overview": """\
Budgeting Dashboard tracks one person's money.

- Accounts: bank accounts, cards, cash, savings and investment accounts, each in one currency.
  An account's balance is the sum of its transactions.
- Transactions: date, signed amount (negative = money out, positive = money in, in the
  account's currency), category, merchant (who was paid), optional savings fund, optional tags,
  a short note (get_guide('merchants')), and optionally parts other people owe
  (get_guide('shared_costs')).
- Categories have a type that decides where money counts (get_guide('categories')).
- Savings funds are goals kept inside accounts (get_guide('funds')).
- Budgets are monthly plans per category (get_guide('budgets')).
- Recurring items are expected regular payments (list_recurring).
- Shared costs: parts of expenses other people owe the user, and what the user owes them
  (get_guide('shared_costs')).
- One-offs: transactions the user marked as unusual, left out of averages, rates and
  comparisons (get_guide('one_offs')).
- Investments: Trading 212 holdings synced by the app plus holdings typed in by hand
  (get_guide('investments')).
- Imports: every bank-file, screenshot or AI import is one batch the user can undo
  (get_guide('import')).

Analytics (get_month_overview, get_year_overview, summarize_transactions) only count income,
expense, saving and investment categories; exclude rows only move balances. They count the
user's OWN part of a shared cost; account balances count the full amount.""",

    "merchants": """\
Every transaction can have a merchant (who was paid, or who paid the user) apart from its notes.

- merchant: ONE short, clean name, always spelled the same way: "Billa", "Netflix", "Landlord",
  "Employer". Not the bank's text ("BILLA PRAHA 6 CZ 1234"), no city, no store number, no
  "s.r.o.". Before inventing a name, look for one in list_merchants: reuse it exactly. Names are
  also matched through their other spellings, so a known alias is turned into the merchant.
- notes: only what the merchant and the category don't already say, as a few words: "birthday
  gift", "May rent", "Prague trip". Leave it out when there is nothing to add. Never write a
  sentence, never repeat the merchant, category, amount or date in it.
- Transfers between own accounts, savings and fund moves have no merchant. Income has one when
  there is a clear payer (employer, a friend paying back).

Tools: create_transactions and update_transaction take `merchant`; search_transactions shows it
and filters by `merchants` or `text`; summarize_transactions groups by 'merchant'; list_merchants
lists the names; rename_merchant_everywhere renames or merges.

Older and imported transactions often have the merchant inside the note ("Billa Prague 6,
Prague"). Fix them in bulk: list_notes_to_sort shows each distinct note with a suggestion; check
and correct the suggestions with the user, then sort_notes. Statement imports can't carry a
merchant yet, so offer this after an import.""",

    "categories": f"""\
Category types:
- income: real money coming in (salary, gifts received). "Savings Funds Withdrawal" is
  the income category for taking money back out of a fund.
- expense: real spending. A refund goes here too, as a positive amount in the category of the
  purchase: it comes off the spending.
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

A separate savings account at the bank usually doesn't need to be an account here: record money
sent to it as a fund contribution (above) on the account it left. A transfer alone never counts
as saving. If the user already keeps it as its own account, keep it, and tell them that transfers
to it don't count as saved.""",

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
count towards a budget. set_budget and delete_budget change a month's plan; ask the user first.
Recurring payments are planned automatically (fixed_rows). When one differs for a single month (a
shorter month's salary), pass fixed_overrides to set_budget with its recurring_id, occurrence_date
and amount from fixed_rows. Don't edit the recurring payment or add a correcting row. A row with
usual_amount already has a one-off amount. Passing fixed_overrides replaces all of the month's, so
include the ones to keep; omit it to keep them all.""",

    "shared_costs": """\
Sharing a cost means someone else owes the user a part of an expense, or the user owes someone.

- The user pays a 900 dinner for two: a normal expense of -900 on their account. Mark the
  friend's part with set_shared_parts(transaction_id, [{person: "Eva", amount: 450}]). The
  transaction's counted amount becomes -450: analytics and budgets count only the user's own
  part, while the account balance still shows -900 because that is what left it.
- When the friend pays back (say 450 arrives), record_payment(direction='received', ...). Link
  the incoming transaction (transaction_id) so the money is not counted as income; without a
  transaction it is only marked as paid (cash). A payment settles the oldest costs first.
- Someone else paid for the user: add_debt (nothing is booked yet). When the user pays them
  back, record_payment(direction='paid') with create_expense (the user's own expense appears
  then) or with the transaction of that payment.
- get_shared_costs shows who owes what per currency (never converted), the open costs and the
  latest payments. undo_payment reopens the costs of a payment; delete_debt removes a debt.

Only expenses can be shared, the parts can't add up to more than the expense, and a part that was
already paid back can't shrink below what was paid. Always show the split and wait for a yes.""",

    "one_offs": """\
A transaction can be marked as a one-off (is_one_off): something unusual that would distort what
is normal for the user, such as a building savings payout, a sold car or a new laptop.

- It stays in every record, total, budget and balance. Averages, savings and investment rates,
  comparisons with other periods and the spending forecast leave it out.
- When a large one-off income was moved on to savings or investments the same day, mark those
  transactions too. Otherwise the savings rate counts the saving without the income it came from.
- A purchase paid from a savings fund: mark the withdrawal together with the purchase.
- Set it with create_transactions or update_transaction; find marked ones with
  search_transactions(one_off=true). get_year_overview leaves them out unless
  include_one_offs=true.

Marking is the user's decision. Suggest it when a single transaction explains a strange average,
and wait for a yes. A regular but expensive payment (yearly insurance) is not a one-off.""",

    "investments": """\
The Investments page shows holdings from two places in one currency: Trading 212 (synced by the
app, read-only) and holdings the user typed in (another broker, a pension fund).

- get_investments: every holding with pieces, price, value, cost, gain, the index it moves like
  and its target share. Trading 212 cash is shown apart and not in the total.
- get_investment_performance: value, deposits, gain, returns (fractions: 0.05 = 5 %), risk,
  dividends/interest by month, fees and a benchmark, for a span (7d, 1m, 3m, ytd, 1y, all, year).
- Typed-in holdings: add_holding (with its purchases and today's price), add_holding_purchases,
  set_holding_price (enter prices now and then, so it has a value history), get_holding,
  delete_holding. Prices are per piece in the holding's own currency, which can't change.
- set_holding_targets: target share per holding (0-100, all must add up to 100) and the index a
  holding follows.

- model_investment (with search_stocks for tickers): what a basket of stocks or ETFs would be
  worth had it been bought 1-10 years ago, next to the same money split like the user's
  portfolio, an all-world index and a savings account. It is the past, not a forecast.

Money paid to a broker is an investment-type transaction (get_guide('categories')); holdings are
tracked separately and don't change account balances. Never promise returns or give advice beyond
what the numbers show.""",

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
   number of rows and the sum of their amounts. Rows already in the app are skipped. Keep each
   row's notes short (a few words, as the bank wrote it), not a rewritten sentence.
8. Report what was imported and that it can be undone under Import -> Your imports in the app.
9. Imported rows have notes but no merchant. Offer to sort them: list_notes_to_sort, then
   sort_notes once the user agrees (get_guide('merchants')).

Never invent rows, change amounts or drop rows without saying so. If finish_import reports a
count or total mismatch, find the missing or doubled chunk before trying again.""",
}


def guide_text(topic: GuideTopic) -> str:
    return GUIDE[topic]
