"""
Merchants: the list behind the filter and the add form, one merchant's page, renaming or merging,
and sorting old notes into merchants. The rules live in helper/merchants.py and
helper/merchant_notes.py.
"""

import datetime
import logging

import fastapi
from fastapi import APIRouter, Depends, Query, Request, status

from ..auth.auth import api_key_auth, get_current_user
from ..data.database import get_db_client
from ..helper.calculations.merchant_calc import KINDS, kind_of, merchant_figures
from ..helper.columns import COUNTED_AMOUNT_AS_AMOUNT, MERCHANT_ALIASES_COLUMNS, TRANSACTIONS_COLUMNS
from ..helper.exchange_rates import get_rate
from ..helper.merchant_notes import alias_from_note, suggest_merchants
from ..helper.merchants import alias_row, load_merchant_book, rename_merchant, spelling_key
from ..helper.rate_limiter import RATE_LIMITS, limiter
from ..helper.transaction_filters import fetch_all_pages, summarise_amounts
from ..schemas.base import MerchantData, NoteSuggestionData, TransactionData
from ..schemas.requests import RenameMerchantRequest, SortNotesRequest
from ..schemas.responses import (
    MerchantDetailData,
    MerchantDetailResponse,
    MerchantKindFigures,
    MerchantLatest,
    MerchantMonth,
    MerchantsResponse,
    NoteSuggestionsResponse,
    RenameMerchantResponse,
    SortNotesResponse,
)

logger = logging.getLogger(__name__)

router = APIRouter()

#? This router prefix is /merchants

LATEST_PURCHASES = 4


def _failed(action: str, error: Exception) -> fastapi.HTTPException:
    logger.error(f"Failed to {action}")
    logger.info(f"Failed to {action}: {str(error)}")
    return fastapi.HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=f"Failed to {action}")


@router.get("/", response_model=MerchantsResponse)
@limiter.limit(RATE_LIMITS["read_only"])
async def get_merchants(
    request: Request,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> MerchantsResponse:
    """Every merchant on the user's transactions."""
    try:
        book = load_merchant_book(get_db_client(user["access_token"]))
        data = [
            MerchantData(name=name, count=book.counts[name], aliases=sorted(book.aliases.get(name, [])))
            for name in sorted(book.counts, key=spelling_key)
        ]
        return MerchantsResponse(data=data, count=len(data), success=True, message="Merchants retrieved successfully")
    except Exception as e:
        raise _failed("load merchants", e)


@router.get("/detail", response_model=MerchantDetailResponse)
@limiter.limit(RATE_LIMITS["read_only"])
async def get_merchant(
    request: Request,
    name: str = Query(..., min_length=1, max_length=200, description="Exact merchant name"),
    base_currency: str = Query("CZK", description="Currency to convert all amounts into"),
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> MerchantDetailResponse:
    """Spending at one merchant. The name is a parameter, not part of the path, because it may contain a slash."""
    try:
        client = get_db_client(user["access_token"])
        today = datetime.date.today()
        merchant_rows = fetch_all_pages(
            client.table("fct_transactions")
            .select("*,dim_accounts(currency),dim_categories_users(type,category_name)")
            .eq(TRANSACTIONS_COLUMNS.MERCHANT.value, name)
            .order(TRANSACTIONS_COLUMNS.DATE.value, desc=True)
            .order(TRANSACTIONS_COLUMNS.ID.value)
        )
        if not merchant_rows:
            raise fastapi.HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Merchant not found")

        figures = merchant_figures(merchant_rows, today=today, base_currency=base_currency, get_rate=get_rate)
        year = figures["year"]

        year_rows = fetch_all_pages(
            client.table("fct_transactions")
            .select(
                f"{TRANSACTIONS_COLUMNS.ID.value},{COUNTED_AMOUNT_AS_AMOUNT},"
                "dim_accounts(currency),dim_categories_users!inner(type)"
            )
            .in_("dim_categories_users.type", ["expense", "income", "investment", "saving"])
            .gte(TRANSACTIONS_COLUMNS.DATE.value, f"{year}-01-01")
            .lte(TRANSACTIONS_COLUMNS.DATE.value, f"{year}-12-31")
            .order(TRANSACTIONS_COLUMNS.ID.value)
        )
        # Everyone's money of each kind in the year, to say how big a part this merchant is.
        all_of_kind = {kind: 0.0 for kind in KINDS}
        for row in year_rows:
            kind = kind_of(row)
            if kind is None:
                continue
            amount = summarise_amounts([row], base_currency, get_rate)[0]
            all_of_kind[kind] += amount if kind == "received" else -amount

        def kind_figures(kind: str) -> MerchantKindFigures | None:
            f = figures["kinds"].get(kind)
            if f is None:
                return None
            part, everything = f.pop("share_part"), all_of_kind[kind]
            share = round(part / everything * 100, 1) if everything > 0 and part > 0 else None
            return MerchantKindFigures(share=share, **f)

        aliases = fetch_all_pages(
            client.table("dim_merchant_aliases")
            .select(MERCHANT_ALIASES_COLUMNS.ALIAS.value)
            .eq(MERCHANT_ALIASES_COLUMNS.MERCHANT.value, name)
            .order(MERCHANT_ALIASES_COLUMNS.ALIAS_KEY.value)
        )
        latest = [r for r in merchant_rows if kind_of(r) is not None][:LATEST_PURCHASES]

        return MerchantDetailResponse(
            data=MerchantDetailData(
                name=name,
                year=year,
                usual_category=figures["usual_category"],
                spent=kind_figures("spent"),
                received=kind_figures("received"),
                invested=kind_figures("invested"),
                net=figures["net"],
                months=[MerchantMonth(**m) for m in figures["months"]],
                latest=[MerchantLatest(kind=kind_of(r) or "spent", transaction=TransactionData.model_validate(r)) for r in latest],
                aliases=[r[MERCHANT_ALIASES_COLUMNS.ALIAS.value] for r in aliases],
            ),
            base_currency=base_currency,
            success=True,
            message="Merchant retrieved successfully",
        )
    except fastapi.HTTPException:
        raise
    except Exception as e:
        raise _failed("load the merchant", e)


@router.post("/rename", response_model=RenameMerchantResponse)
@limiter.limit(RATE_LIMITS["write"])
async def rename(
    request: Request,
    body: RenameMerchantRequest,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> RenameMerchantResponse:
    """Rename a merchant everywhere, or merge it into the one that already has the new name."""
    try:
        client = get_db_client(user["access_token"])
        book = load_merchant_book(client)
        if body.name not in book.counts:
            raise fastapi.HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Merchant not found")

        new_name = body.new_name
        existing = book.existing(new_name)
        merged = existing is not None and existing != body.name and spelling_key(new_name) != spelling_key(body.name)
        if merged and existing is not None:
            new_name = existing
        if new_name != body.name:
            rename_merchant(client, user["user_id"], body.name, new_name)
        return RenameMerchantResponse(name=new_name, merged=merged, success=True, message="Merchant renamed successfully")
    except fastapi.HTTPException:
        raise
    except Exception as e:
        raise _failed("rename the merchant", e)


@router.get("/old-notes", response_model=NoteSuggestionsResponse)
@limiter.limit(RATE_LIMITS["read_only"])
async def get_old_notes(
    request: Request,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> NoteSuggestionsResponse:
    """The distinct notes of transactions without a merchant, each with a suggested merchant and note."""
    try:
        client = get_db_client(user["access_token"])
        rows = fetch_all_pages(
            client.table("fct_transactions")
            .select(
                f"{TRANSACTIONS_COLUMNS.ID.value},{TRANSACTIONS_COLUMNS.NOTES.value},"
                "dim_categories_users(type,category_name)"
            )
            .is_(TRANSACTIONS_COLUMNS.MERCHANT.value, "null")
            .not_.is_(TRANSACTIONS_COLUMNS.NOTES.value, "null")
            .order(TRANSACTIONS_COLUMNS.ID.value)
        )
        suggestions = suggest_merchants(rows, load_merchant_book(client)) if rows else []
        return NoteSuggestionsResponse(
            data=[
                NoteSuggestionData(note=s.note, merchant=s.merchant, new_note=s.new_note, count=s.count)
                for s in suggestions
            ],
            count=len(suggestions),
            success=True,
            message="Old notes retrieved successfully",
        )
    except Exception as e:
        raise _failed("load old notes", e)


@router.post("/old-notes", response_model=SortNotesResponse)
@limiter.limit(RATE_LIMITS["bulk"])
async def sort_old_notes(
    request: Request,
    body: SortNotesRequest,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> SortNotesResponse:
    """Give every transaction with one of these notes its merchant, and remember the old spellings."""
    try:
        if len({change.note for change in body.changes}) != len(body.changes):
            raise fastapi.HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="A note is listed twice.")

        client = get_db_client(user["access_token"])
        book = load_merchant_book(client)
        changes = []
        aliases: dict[str, dict[str, str]] = {}
        for change in body.changes:
            merchant = book.existing(change.merchant) or change.merchant
            changes.append({"note": change.note, "merchant": merchant, "new_note": change.new_note})
            alias = alias_from_note(change.note, merchant, change.new_note)
            # A name that is itself a merchant must not start meaning another one.
            if alias and not book.existing(alias):
                aliases[spelling_key(alias)] = alias_row(user["user_id"], alias, merchant)

        result = client.rpc(
            "sort_notes_into_merchants", {"p_changes": changes, "p_aliases": list(aliases.values())}
        ).execute()
        return SortNotesResponse(
            transactions_changed=int(result.data or 0), success=True, message="Notes sorted successfully"
        )
    except fastapi.HTTPException:
        raise
    except Exception as e:
        raise _failed("sort the notes", e)
