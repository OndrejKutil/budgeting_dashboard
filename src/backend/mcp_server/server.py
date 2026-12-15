from mcp.server.mcpserver import MCPServer

from .tools import analytics, categories, lookups, recurring, transactions, whoami

# Sent to the client once, at connection time: context that applies to every tool, so it
# doesn't have to be repeated in each tool's description.
INSTRUCTIONS = """\
Read-only access to the user's personal budgeting data (Budgeting Dashboard).

- Amounts on transactions are signed: negative = money out, positive = money in.
- Each account has its own currency. Tools that total or compare amounts take a `currency`
  (default CZK) and convert with daily exchange rates.
- Categories have a type (income, expense, saving, transfer, investment, exclude). Transfers
  and 'exclude' are movements between the user's own accounts, not real spending.
- Filters take IDs: look them up with list_categories, list_accounts, list_savings_funds and
  list_tags first.
- For totals and breakdowns use summarize_transactions or the overview tools; use
  search_transactions only to look at individual transactions.
"""

server = MCPServer("Budgeting Dashboard", instructions=INSTRUCTIONS)

whoami.register(server)
categories.register(server)
lookups.register(server)
transactions.register(server)
analytics.register(server)
recurring.register(server)


@server.tool()
def ping() -> str:
    return "pong"
