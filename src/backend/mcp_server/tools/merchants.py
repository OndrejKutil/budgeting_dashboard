"""
Merchant tools: who the user paid, in one spelling ("Billa", not "BILLA PRAHA 6").

A transaction has a `merchant` (who was paid) apart from its `notes` (anything else about that one
payment). These tools list the merchants, rename or merge them, and sort old notes into merchants.
The same helpers back the app's Merchants page, so the two always agree on names.
"""

from typing import Annotated, Any

from mcp.server.mcpserver import Context, MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from pydantic import BaseModel, Field

from ...data.database import get_db_client
from ...helper.columns import TRANSACTIONS_COLUMNS
from ...helper.merchant_notes import alias_from_note, suggest_merchants
from ...helper.merchants import (
    MAX_MERCHANT_CHARS,
    MerchantBook,
    alias_row,
    load_merchant_book,
    rename_merchant,
    spelling_key,
)
from ...helper.transaction_filters import fetch_all_pages
from ..auth import get_mcp_user
from ._common import EDIT, READ_ONLY, db_errors

TX = TRANSACTIONS_COLUMNS
MAX_NOTES_SHOWN = 200
MAX_CHANGES_PER_CALL = 100

# Used by every tool that writes a merchant: the text arrives from a model, so it is trimmed and bounded.
MerchantName = Annotated[
    str,
    Field(min_length=1, max_length=MAX_MERCHANT_CHARS, description="Short name of who was paid, e.g. 'Billa', 'Netflix'"),
]


def resolve_merchant(book: MerchantBook, name: str | None) -> str | None:
    """
    The name to store for `name`: the merchant the user already has under that spelling (or an
    alias of it), else the name as given, trimmed. Blank is None (no merchant).
    """
    text = (name or "").strip()
    if not text:
        return None
    if len(text) > MAX_MERCHANT_CHARS:
        raise ToolError(f"A merchant name can be at most {MAX_MERCHANT_CHARS} characters.")
    return book.canonical(text) or text


# ================================================================================================
#                                           Models
# ================================================================================================

class Merchant(BaseModel):
    name: str
    transactions: int = Field(description="How many transactions have this merchant")
    other_spellings: list[str] = Field(description="Other ways it was written; they all mean this merchant")


class MerchantList(BaseModel):
    total_merchants: int
    returned: int
    merchants: list[Merchant]


class NoteToSort(BaseModel):
    note: str = Field(description="The note exactly as it is now; pass it back unchanged to sort_notes")
    transactions: int = Field(description="How many transactions without a merchant have exactly this note")
    suggested_merchant: str | None = Field(description="The app's guess; null when it could not tell")
    suggested_note: str | None = Field(description="What the app would keep as the note after taking the merchant out")


class NotesToSort(BaseModel):
    distinct_notes: int
    returned: int = Field(description="Cut off at 200, most used first")
    notes: list[NoteToSort]


class NoteChange(BaseModel):
    note: str = Field(min_length=1, description="The note as it is now, unchanged (from list_notes_to_sort)")
    merchant: MerchantName
    new_note: str | None = Field(
        default=None, max_length=500,
        description="What should stay as the note; leave out or null when the whole note was just the merchant",
    )


class MerchantRenamed(BaseModel):
    name: str = Field(description="The name in use now")
    merged: bool = Field(description="True when the new name already existed and the two became one")


class NotesSorted(BaseModel):
    transactions_changed: int


# ================================================================================================
#                                           Tools
# ================================================================================================

def register(mcp: MCPServer) -> None:

    @mcp.tool(annotations=READ_ONLY)
    def list_merchants(
        ctx: Context,
        text: Annotated[str | None, Field(description="Only merchants whose name or other spelling contains this")] = None,
        limit: Annotated[int, Field(ge=1, le=500)] = 100,
    ) -> MerchantList:
        """
        List the user's merchants (who they paid), most used first, with how often and the other
        spellings that count as the same merchant. Use it to reuse an existing name instead of
        inventing a new spelling, and to find the exact name for search_transactions' `merchants`.
        For what a merchant cost, use summarize_transactions with group_by='merchant'.
        """
        user = get_mcp_user(ctx)
        with db_errors("load merchants", user):
            book = load_merchant_book(get_db_client(user.access_token))
        needle = spelling_key(text) if text else None
        merchants = [
            Merchant(name=name, transactions=count, other_spellings=sorted(book.aliases.get(name, [])))
            for name, count in sorted(book.counts.items(), key=lambda item: (-item[1], spelling_key(item[0])))
            if not needle or needle in spelling_key(name) or any(needle in spelling_key(a) for a in book.aliases.get(name, []))
        ]
        return MerchantList(total_merchants=len(merchants), returned=min(len(merchants), limit), merchants=merchants[:limit])

    @mcp.tool(annotations=EDIT)
    def rename_merchant_everywhere(
        ctx: Context,
        name: Annotated[str, Field(description="The merchant's current name, exactly as list_merchants shows it")],
        new_name: MerchantName,
    ) -> MerchantRenamed:
        """
        Rename a merchant on all its transactions. If the new name is another merchant the user
        already has, the two are merged into it. The old name is kept as an alias, so imports and
        new entries written the old way end up under the new name. Tell the user how many
        transactions it touches and get a yes first.
        """
        user = get_mcp_user(ctx)
        with db_errors("rename the merchant", user):
            client = get_db_client(user.access_token)
            book = load_merchant_book(client)
            if name not in book.counts:
                raise ToolError(f"No merchant named '{name}'. Check list_merchants for the exact name.")
            target = new_name.strip()
            existing = book.existing(target)
            merged = existing is not None and existing != name and spelling_key(target) != spelling_key(name)
            if merged and existing is not None:
                target = existing
            if target != name:
                rename_merchant(client, user.user_id, name, target)
        return MerchantRenamed(name=target, merged=merged)

    @mcp.tool(annotations=READ_ONLY)
    def list_notes_to_sort(ctx: Context) -> NotesToSort:
        """
        The distinct notes of transactions that have no merchant yet (older ones, or imported ones
        where the shop is in the note, like 'Billa Prague 6, Prague'), with the app's guess at the
        merchant. Review the guesses, fix the wrong ones, and pass the result to sort_notes.
        """
        user = get_mcp_user(ctx)
        with db_errors("load the notes", user):
            client = get_db_client(user.access_token)
            rows = fetch_all_pages(
                client.table("fct_transactions")
                .select(f"{TX.ID.value},{TX.NOTES.value},dim_categories_users(type,category_name)")
                .is_(TX.MERCHANT.value, "null")
                .not_.is_(TX.NOTES.value, "null")
                .order(TX.ID.value)
            )
            suggestions = suggest_merchants(rows, load_merchant_book(client)) if rows else []
        suggestions.sort(key=lambda s: -s.count)
        return NotesToSort(
            distinct_notes=len(suggestions),
            returned=min(len(suggestions), MAX_NOTES_SHOWN),
            notes=[
                NoteToSort(note=s.note, transactions=s.count, suggested_merchant=s.merchant, suggested_note=s.new_note)
                for s in suggestions[:MAX_NOTES_SHOWN]
            ],
        )

    @mcp.tool(annotations=EDIT)
    def sort_notes(
        ctx: Context,
        changes: Annotated[list[NoteChange], Field(min_length=1, max_length=MAX_CHANGES_PER_CALL)],
    ) -> NotesSorted:
        """
        Give every transaction without a merchant and with exactly this note its merchant, and
        shorten the note. Like the app's "Sort old notes" page, and remembers the old spelling as
        an alias of the merchant. Show the user the list (note -> merchant + new note) and get a
        yes first. Only transactions that have no merchant yet are changed.
        """
        user = get_mcp_user(ctx)
        if len({c.note for c in changes}) != len(changes):
            raise ToolError("A note is listed twice.")
        with db_errors("sort the notes", user):
            client = get_db_client(user.access_token)
            book = load_merchant_book(client)
            payload: list[dict[str, Any]] = []
            aliases: dict[str, dict[str, str]] = {}
            for change in changes:
                merchant = book.existing(change.merchant.strip()) or change.merchant.strip()
                new_note = (change.new_note or "").strip() or None
                payload.append({"note": change.note, "merchant": merchant, "new_note": new_note})
                alias = alias_from_note(change.note, merchant, new_note)
                # A name that is itself a merchant must not start meaning another one.
                if alias and not book.existing(alias):
                    aliases[spelling_key(alias)] = alias_row(user.user_id, alias, merchant)
            result = client.rpc(
                "sort_notes_into_merchants", {"p_changes": payload, "p_aliases": list(aliases.values())}
            ).execute()
        return NotesSorted(transactions_changed=int(result.data or 0))
