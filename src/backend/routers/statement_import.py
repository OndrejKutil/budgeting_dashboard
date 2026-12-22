"""
Bank statement import (CSV / XLSX) -- endpoints only; the rules live in helper/statement_import/.

Preview parses a file into draft rows and writes nothing; the frontend keeps the drafts while the
user reviews them and sends the reviewed rows to commit. Every import is one fct_import_batches
row, which is what undo deletes (listing and undo live in routers/imports.py, for every kind of
import). See docs/specs/statement-import.md.

Open to every user. The `statement_import` feature flag only gates the AI category suggestions:
without it, suggestions come from the user's own history and nothing is sent to a model.
"""

import datetime
import logging
import uuid
from collections.abc import Callable
from decimal import Decimal

import fastapi
from fastapi import APIRouter, Depends, File, Form, Request, UploadFile, status
from pydantic import ValidationError

from ..auth.auth import api_key_auth, get_current_user
from ..data.database import get_db_client
from ..helper.columns import (
    ACCOUNTS_COLUMNS,
    CATEGORIES_COLUMNS,
    IMPORT_BATCHES_COLUMNS,
    TRANSACTIONS_COLUMNS,
)
from ..helper.environment import REASONING_MODEL
from ..helper.features import is_feature_enabled
from ..helper.imports import (
    BATCHES_TABLE,
    create_batch,
    delete_batch_quietly,
    fetch_active_fund_ids,
    starting_balance_category,
    sum_amounts,
)
from ..helper.llm_client import get_llm_client
from ..helper.merchant_history import MerchantHistory, fetch_history
from ..helper.merchants import MAX_MERCHANT_CHARS, MerchantBook, load_merchant_book
from ..helper.rate_limiter import RATE_LIMITS, limiter
from ..helper.statement_import import StatementFileError
from ..helper.statement_import.balance import (
    STARTING_BALANCE_NOTE,
    adjustment_date,
    balance_adjustment,
    fund_opening,
)
from ..helper.statement_import.duplicates import fetch_existing, mark_duplicates
from ..helper.statement_import.mapping import (
    PRESETS_BY_KEY,
    Preset,
    detect_preset,
    guess_mapping,
    mapping_applies,
)
from ..helper.statement_import.normalize import NormalizedRow, check_file, normalize_sheet
from ..helper.statement_import.reader import SheetData, cell_text, read_file
from ..helper.statement_import.suggest import (
    Suggestion,
    group_rows,
    history_suggestions,
    model_suggestions,
)
from ..schemas.base import (
    FieldSource,
    ImportBatchData,
    StatementCommitData,
    StatementDraftRow,
    StatementMapping,
    StatementPreviewData,
)
from ..schemas.requests import StatementCommitRequest
from ..schemas.responses import (
    StatementCommitResponse,
    StatementPreviewResponse,
)

logger = logging.getLogger(__name__)

router = APIRouter()

#? This router prefix is /statement-import

FEATURE_KEY = "statement_import"

MAX_UPLOAD_BYTES = 5 * 1024 * 1024
SAMPLE_ROWS = 10

_ALLOWED_EXTENSIONS = (".csv", ".xlsx")
# Browsers and OSes disagree on what a .csv is (text/csv, application/vnd.ms-excel,
# text/comma-separated-values, ...), so the extension decides and the content type is only used
# to reject things that are clearly not a spreadsheet.
_REJECTED_CONTENT_TYPE_PREFIXES = ("image/", "video/", "audio/", "application/pdf", "application/zip")


# ================================================================================================
#                                           Helpers
# ================================================================================================

def _is_uuid(value: str) -> bool:
    try:
        uuid.UUID(value)
    except ValueError:
        return False
    return True


def _fetch_account(client, account_id: str) -> dict:
    """The user's account (RLS-scoped), or 404."""
    if not _is_uuid(account_id):
        raise fastapi.HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Account not found.")
    response = (
        client.table("dim_accounts")
        .select(f"{ACCOUNTS_COLUMNS.ID.value},{ACCOUNTS_COLUMNS.NAME.value},{ACCOUNTS_COLUMNS.CURRENCY.value}")
        .eq(ACCOUNTS_COLUMNS.ID.value, account_id)
        .limit(1)
        .execute()
    )
    if not response.data:
        raise fastapi.HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Account not found.")
    return dict(response.data[0])


def _fetch_categories(client) -> list[dict]:
    """All of the user's categories (active or not), as rows of dim_categories_users."""
    fields = ",".join([
        CATEGORIES_COLUMNS.ID.value,
        CATEGORIES_COLUMNS.NAME.value,
        CATEGORIES_COLUMNS.TYPE.value,
        CATEGORIES_COLUMNS.SPENDING_TYPE.value,
        CATEGORIES_COLUMNS.IS_ACTIVE.value,
    ])
    return client.table("dim_categories_users").select(fields).execute().data or []


def _categories_for_model(categories: list[dict]) -> list[dict]:
    return [
        {
            "id": c[CATEGORIES_COLUMNS.ID.value],
            "name": c[CATEGORIES_COLUMNS.NAME.value],
            "type": c[CATEGORIES_COLUMNS.TYPE.value],
            "spending_type": c.get(CATEGORIES_COLUMNS.SPENDING_TYPE.value),
        }
        for c in categories
        if c.get(CATEGORIES_COLUMNS.IS_ACTIVE.value) is not False
    ]


def _saved_mapping(client, account_id: str, headers: list[str]) -> StatementMapping | None:
    """The mapping of this account's latest import, if every column it reads exists in this file."""
    response = (
        client.table(BATCHES_TABLE)
        .select(IMPORT_BATCHES_COLUMNS.MAPPING_JSON.value)
        .eq(IMPORT_BATCHES_COLUMNS.ACCOUNT_ID.value, account_id)
        .not_.is_(IMPORT_BATCHES_COLUMNS.MAPPING_JSON.value, "null")
        .order(IMPORT_BATCHES_COLUMNS.CREATED_AT.value, desc=True)
        .limit(1)
        .execute()
    )
    if not response.data:
        return None
    try:
        mapping = StatementMapping.model_validate(response.data[0][IMPORT_BATCHES_COLUMNS.MAPPING_JSON.value])
    except ValidationError:
        return None
    return mapping if mapping_applies(mapping, headers) else None


def resolve_mapping(
    sheet: SheetData,
    client_mapping: StatementMapping | None,
    saved: Callable[[], StatementMapping | None],
) -> tuple[StatementMapping | None, Preset | None]:
    """
    In order: the mapping the client sent, a preset whose headers are all present, this
    account's last mapping. (None, None) means the user has to map the columns.
    """
    if client_mapping is not None:
        if not mapping_applies(client_mapping, sheet.headers):
            raise StatementFileError("The chosen columns don't exist in this file.")
        # The mapping screen never applies preset-specific rules, but a client echoing a
        # preset's own mapping back should still get them.
        preset = next((p for p in PRESETS_BY_KEY.values() if p.mapping == client_mapping), None)
        return client_mapping, preset
    preset = detect_preset(sheet.headers)
    if preset is not None:
        return preset.mapping, preset
    return saved(), None


def _load_merchants(access_token: str) -> MerchantBook:
    try:
        return load_merchant_book(get_db_client(access_token))
    except Exception as e:  # noqa: BLE001 -- only makes the names consistent
        logger.error("Loading merchants failed; continuing without them")
        logger.info(f"Loading merchants failed with error: {str(e)}")
        return MerchantBook({})


def _load_history(access_token: str, book: MerchantBook) -> MerchantHistory:
    try:
        return fetch_history(get_db_client(access_token), canonical=book.canonical)
    except Exception as e:  # noqa: BLE001 -- history only improves suggestions
        logger.error("Loading merchant history failed; continuing without it")
        logger.info(f"Loading merchant history failed with error: {str(e)}")
        return MerchantHistory([])


def suggest_categories(
    rows: list[NormalizedRow],
    categories: list[dict],
    history: MerchantHistory,
    *,
    use_ai: bool = True,
) -> tuple[dict[int, Suggestion], bool]:
    """
    Row index -> suggestion, and whether suggestions are available. A model failure of any kind
    is logged and reported as unavailable; it never fails the preview. With `use_ai` off only the
    user's own history is used and nothing is sent to the model provider.
    """
    groups = group_rows(rows)
    model_categories = _categories_for_model(categories)
    category_ids = {c["id"] for c in model_categories}
    by_group = history_suggestions(groups, history, category_ids)
    available = True
    try:
        if use_ai and model_categories and len(by_group) < len(groups):
            by_group.update(
                model_suggestions(groups, set(by_group), model_categories, get_llm_client(), REASONING_MODEL)
            )
    except Exception as e:  # noqa: BLE001 -- rate limit, retired model, bad JSON, ...
        available = False
        logger.error("Statement import suggestion call failed; returning the preview without suggestions")
        logger.info(f"Statement import suggestion call failed with error type: {type(e).__name__}")

    by_row: dict[int, Suggestion] = {}
    for group_index, suggestion in by_group.items():
        for row_index in groups[group_index].row_indexes:
            by_row[row_index] = suggestion
    return by_row, available


def _draft(row: NormalizedRow, duplicate: bool, suggestion: Suggestion | None) -> StatementDraftRow:
    return StatementDraftRow(
        row_number=row.row_number,
        date=row.date,
        amount=row.amount,
        merchant=row.merchant,
        merchant_key=row.merchant_key or row.merchant.casefold(),
        merchant_to_save=row.merchant[:MAX_MERCHANT_CHARS].strip() if row.names_merchant else None,
        notes=row.notes,
        category_id_fk=suggestion.category_id if suggestion else None,
        category_source=FieldSource(suggestion.source) if suggestion else FieldSource.NONE,
        duplicate=duplicate,
        own_transfer=row.own_transfer,
        warning=row.warning,
        error=row.error,
    )


def _batch_data(row: dict) -> ImportBatchData:
    return ImportBatchData(**{k: row.get(k) for k in ImportBatchData.model_fields if k in row})


# ================================================================================================
#                                           Endpoints
# ================================================================================================

@router.post("/preview", response_model=StatementPreviewResponse)
@limiter.limit(RATE_LIMITS["bulk"])
async def preview_statement(
    request: Request,
    file: UploadFile = File(..., description="Bank statement export (.csv or .xlsx)"),
    account_id: str | None = Form(None, description="Account the file belongs to; omit before one exists"),
    mapping: str | None = Form(None, description="StatementMapping as JSON, from the mapping screen"),
    use_ai: bool = Form(True, description="False = suggest categories from the user's history only; nothing is sent to the model"),
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> StatementPreviewResponse:
    """
    Parse a statement into draft rows for review. Writes nothing.

    Without `account_id` (a new user who has no account yet) the duplicate and currency checks
    are skipped; the response's `preset` and `currency` prefill the create-account dialog, and
    the frontend previews again once the account exists.
    """
    try:
        file_name = file.filename or ""
        if not file_name.lower().endswith(_ALLOWED_EXTENSIONS) or (
            (file.content_type or "").lower().startswith(_REJECTED_CONTENT_TYPE_PREFIXES)
        ):
            raise fastapi.HTTPException(
                status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
                detail="Upload a .csv or .xlsx file exported from your bank.",
            )

        content = await file.read(MAX_UPLOAD_BYTES + 1)
        if not content:
            raise fastapi.HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="The uploaded file is empty.")
        if len(content) > MAX_UPLOAD_BYTES:
            raise fastapi.HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail=f"The file is too large. Maximum size is {MAX_UPLOAD_BYTES // (1024 * 1024)} MB.",
            )

        client = get_db_client(user["access_token"])
        account = _fetch_account(client, account_id) if account_id else None

        client_mapping: StatementMapping | None = None
        if mapping:
            try:
                client_mapping = StatementMapping.model_validate_json(mapping)
            except ValidationError:
                raise fastapi.HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST, detail="The column mapping is not valid."
                )

        sheet = read_file(content, file_name)
        resolved, preset = resolve_mapping(
            sheet,
            client_mapping,
            lambda: _saved_mapping(client, account_id, sheet.headers) if account_id else None,
        )

        logger.info(
            f"Statement preview - user_id: {user['user_id']}, bytes: {len(content)}, rows: {len(sheet.rows)}, "
            f"preset: {preset.key if preset else None}, mapped: {resolved is not None}"
        )

        if resolved is None:
            return StatementPreviewResponse(
                success=True,
                message="The columns of this file need to be mapped",
                data=StatementPreviewData(
                    needs_mapping=True,
                    headers=sheet.headers,
                    sample_rows=[[cell_text(c) for c in row] for row in sheet.rows[:SAMPLE_ROWS]],
                    mapping=guess_mapping(sheet.headers, sheet.rows),
                ),
            )

        rows = normalize_sheet(sheet, resolved, preset)
        book = _load_merchants(user["access_token"])
        for row in rows:
            if row.names_merchant:
                row.merchant = book.canonical(row.merchant) or row.merchant
        valid = [r for r in rows if r.error is None]
        if not valid:
            raise StatementFileError(
                "None of the rows could be read. " + (rows[0].error or "") if rows else "The file has no rows."
            )
        file_currency = check_file(
            rows,
            account.get(ACCOUNTS_COLUMNS.CURRENCY.value) if account else None,
            account.get(ACCOUNTS_COLUMNS.NAME.value) if account else None,
        )
        date_from = min(r.date for r in valid if r.date)
        date_to = max(r.date for r in valid if r.date)

        duplicates: set[int] = set()
        if account_id:
            duplicates = mark_duplicates(rows, fetch_existing(client, account_id, date_from, date_to))

        categories = _fetch_categories(client)
        # The AI suggestions are the flagged part: without the flag, history only.
        use_ai = use_ai and is_feature_enabled(user["access_token"], FEATURE_KEY)
        suggestions, available = suggest_categories(
            rows, categories, _load_history(user["access_token"], book), use_ai=use_ai
        )

        drafts = [_draft(row, i in duplicates, suggestions.get(i)) for i, row in enumerate(rows)]
        return StatementPreviewResponse(
            success=True,
            message=f"Read {len(valid)} transaction(s)",
            data=StatementPreviewData(
                needs_mapping=False,
                headers=sheet.headers,
                mapping=resolved,
                preset=preset.data() if preset else None,
                rows=drafts,
                date_from=date_from,
                date_to=date_to,
                currency=file_currency or (account.get(ACCOUNTS_COLUMNS.CURRENCY.value) if account else None),
                suggestions_available=available,
                ai_skipped=not use_ai,
            ),
        )

    except fastapi.HTTPException:
        raise
    except StatementFileError as e:
        raise fastapi.HTTPException(status_code=e.status_code, detail=e.message)
    except Exception as e:
        logger.error("Statement preview failed")
        logger.info(f"Statement preview failed with error: {str(e)}")
        raise fastapi.HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Failed to read the statement"
        )


@router.post("/commit", response_model=StatementCommitResponse)
@limiter.limit(RATE_LIMITS["bulk"])
async def commit_statement(
    request: Request,
    payload: StatementCommitRequest,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> StatementCommitResponse:
    """
    Save reviewed rows as transactions in one batch, plus the optional starting-balance
    adjustment. All rows go in one insert (one SQL statement, so all or nothing); if it fails
    the batch row is deleted again.
    """
    try:
        client = get_db_client(user["access_token"])

        _fetch_account(client, payload.account_id)
        categories = _fetch_categories(client)
        own_category_ids = {int(c[CATEGORIES_COLUMNS.ID.value]) for c in categories}
        unknown = {r.category_id_fk for r in payload.rows} - own_category_ids
        if unknown:
            raise fastapi.HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Some rows use a category that doesn't exist. Reload the page and try again.",
            )

        stated_funds = [f.savings_fund_id_fk for f in payload.fund_balances]
        if len(set(stated_funds)) != len(stated_funds):
            raise fastapi.HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail="A savings fund balance is given twice."
            )
        if stated_funds and set(stated_funds) - fetch_active_fund_ids(client):
            raise fastapi.HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="A savings fund doesn't exist. Reload the page and try again.",
            )

        dates = [r.date for r in payload.rows]
        # Stated balances are as of the file's last day, which may be after the last imported row
        # when the file ends with skipped rows (own transfers, duplicates).
        as_of = max(max(dates), payload.balance_date or max(dates))
        imported_sum = sum((r.amount for r in payload.rows), Decimal(0))

        # Opening amount per fund: what it needs to reach the stated balance (spec section 13).
        fund_openings: dict[str, Decimal] = {}
        for stated in payload.fund_balances:
            fund_id = stated.savings_fund_id_fk
            opening = fund_opening(
                stated.balance,
                -sum_amounts(client, TRANSACTIONS_COLUMNS.SAVINGS_FUND_ID.value, fund_id, as_of),
            )
            if opening != 0:
                fund_openings[fund_id] = opening

        # One "Starting balance" row on the account: the account correction, plus the money each
        # fund opening takes out of the account, so fund openings never move the account balance.
        account_correction = Decimal(0)
        if payload.closing_balance is not None:
            account_correction = balance_adjustment(
                payload.closing_balance,
                sum_amounts(client, TRANSACTIONS_COLUMNS.ACCOUNT_ID.value, payload.account_id, as_of),
                imported_sum,
            )
        adjustment: Decimal | None = account_correction + sum(fund_openings.values(), Decimal(0))
        if adjustment == 0:
            adjustment = None

        adjustment_category: int | None = None
        if adjustment is not None or fund_openings:
            adjustment_category = starting_balance_category(client, categories, user["user_id"])

        batch = create_batch(
            client,
            user["user_id"],
            source="file",
            account_id=payload.account_id,
            row_count=len(payload.rows),
            date_from=min(dates),
            date_to=max(dates),
            extra={
                IMPORT_BATCHES_COLUMNS.FILE_NAME.value: payload.file_name,
                IMPORT_BATCHES_COLUMNS.PRESET.value: payload.preset,
                IMPORT_BATCHES_COLUMNS.MAPPING_JSON.value: payload.mapping.model_dump() if payload.mapping else None,
            },
        )
        batch_id = batch[IMPORT_BATCHES_COLUMNS.ID.value]

        def transaction(
            date: datetime.date, amount: Decimal, notes: str | None, category_id: int, fund_id: str | None = None,
            merchant: str | None = None,
        ) -> dict:
            return {
                TRANSACTIONS_COLUMNS.USER_ID.value: user["user_id"],
                TRANSACTIONS_COLUMNS.ACCOUNT_ID.value: payload.account_id,
                TRANSACTIONS_COLUMNS.CATEGORY_ID.value: category_id,
                TRANSACTIONS_COLUMNS.AMOUNT.value: float(amount),
                TRANSACTIONS_COLUMNS.DATE.value: date.isoformat(),
                TRANSACTIONS_COLUMNS.MERCHANT.value: merchant,
                TRANSACTIONS_COLUMNS.NOTES.value: notes,
                TRANSACTIONS_COLUMNS.SAVINGS_FUND_ID.value: fund_id,
                TRANSACTIONS_COLUMNS.IMPORT_BATCH_ID.value: batch_id,
            }

        transactions = [transaction(r.date, r.amount, r.notes, r.category_id_fk, merchant=r.merchant) for r in payload.rows]
        # Adjustments go in the same insert as the rows, so they are saved (and undone) together.
        if adjustment_category is not None:
            opening_date = adjustment_date(min(dates))
            if adjustment is not None:
                transactions.append(
                    transaction(opening_date, adjustment, STARTING_BALANCE_NOTE, adjustment_category)
                )
            for fund_id, opening in fund_openings.items():
                # Negative = money into the fund (a fund's balance is minus the sum of its rows).
                transactions.append(
                    transaction(opening_date, -opening, STARTING_BALANCE_NOTE, adjustment_category, fund_id)
                )

        try:
            client.table("fct_transactions").insert(transactions).execute()
        except Exception:
            delete_batch_quietly(client, batch_id)
            raise

        logger.info(
            f"Statement imported - user_id: {user['user_id']}, batch: {batch_id}, rows: {len(payload.rows)}, "
            f"balance_adjustment: {adjustment is not None}, fund_openings: {len(fund_openings)}"
        )
        return StatementCommitResponse(
            success=True,
            message=f"Imported {len(payload.rows)} transaction(s)",
            data=StatementCommitData(
                batch=_batch_data(batch),
                rows_written=len(payload.rows),
                balance_adjustment=adjustment,
                fund_adjustments=fund_openings,
            ),
        )

    except fastapi.HTTPException:
        raise
    except Exception as e:
        logger.error("Statement commit failed")
        logger.info(f"Statement commit failed with error: {str(e)}")
        raise fastapi.HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Failed to save the import. Nothing was saved."
        )
