"""
Ready-made prompts: AI apps show these as starters the user can pick (in Claude, from the "+"
menu or by typing "/"). Each one carries the steps for a common job, so the user doesn't have to
know them. The steps themselves live in the guide, so prompt and tool behaviour can't drift.
"""

from typing import Annotated

from mcp.server.mcpserver import MCPServer
from pydantic import Field

from .guide import guide_text


def register(mcp: MCPServer) -> None:

    @mcp.prompt(
        name="import_statement",
        title="Import a bank statement",
        description="Import a CSV or Excel export from your bank: categories, transfers and balances, checked with you first.",
    )
    def import_statement() -> str:
        return (
            "I'm attaching a bank statement. Import it into my Budgeting Dashboard. Ask me which "
            "account it belongs to first, tell me what's missing and what you'd create, ask about "
            "transfers to my own accounts and about balances, and show me a summary before saving "
            "anything.\n\nFollow these steps:\n\n" + guide_text("import")
        )

    @mcp.prompt(
        name="review_month",
        title="Review a month",
        description="Where the money went in a month, compared with earlier months and the budget.",
    )
    def review_month(
        month: Annotated[str, Field(description="Month to review, e.g. 2026-11. Default: last month.")] = "",
    ) -> str:
        which = f"the month {month}" if month else "last month"
        return (
            f"Review {which} of my Budgeting Dashboard. Use get_month_overview for it and the two "
            "months before, and get_budget if I have one. Tell me: income, spending and savings; the "
            "categories that changed most and why (look at the transactions behind them); how I did "
            "against the budget; anything unusual, like a one-off big payment or a subscription "
            "that went up. Keep it short, with the numbers."
        )

    @mcp.prompt(
        name="plan_budget",
        title="Plan a budget",
        description="Suggest a monthly budget from what you actually earn and spend.",
    )
    def plan_budget() -> str:
        return (
            "Help me plan a monthly budget in my Budgeting Dashboard. Look at my last six months "
            "(get_month_overview, summarize_transactions by category) and my recurring payments. "
            "Propose amounts per category grouped by spending type (Core, Necessary, Fun, Future), "
            "with savings and investments, and say what to cut if spending is above income. "
            "Explain budgets with get_guide('budgets') if needed. I'll enter it in the app."
        )

    @mcp.prompt(
        name="tidy_categories",
        title="Tidy up my categories",
        description="Find unused, overlapping or missing categories, and miscategorised transactions.",
    )
    def tidy_categories() -> str:
        return (
            "Look at my categories in Budgeting Dashboard (list_categories) and how my transactions "
            "use them over the last year (summarize_transactions by category, search_transactions). "
            "Point out categories I never use, ones that overlap, transactions that look like they're "
            "in the wrong category, and groups of spending that would deserve their own category. "
            "Propose changes; create a category only if I agree."
        )
