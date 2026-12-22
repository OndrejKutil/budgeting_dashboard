# fastapi
# logging
import base64
import datetime
import json
import logging
from dataclasses import dataclass
from decimal import Decimal

import fastapi
from fastapi import APIRouter, Depends, File, Form, Request, UploadFile, status

from backend.helper.environment import INFERENCE_MODEL, REASONING_MODEL

# auth dependencies
from ..auth.auth import api_key_auth, get_current_user

# supabase client
from ..data.database import get_db_client

# helper
from ..helper.columns import (
    ACCOUNTS_COLUMNS,
    CATEGORIES_COLUMNS,
    IMPORT_BATCHES_COLUMNS,
    SAVINGS_FUNDS_COLUMNS,
    TAGS_COLUMNS,
    TRANSACTION_TAGS_COLUMNS,
    TRANSACTIONS_COLUMNS,
)
from ..helper.features import is_feature_enabled
from ..helper.imports import create_batch, delete_batch_quietly
from ..helper.llm_client import LLMProviderError, get_llm_client, is_model_unavailable
from ..helper.merchant_history import (
    Canonical,
    HistoryMatch,
    MerchantHistory,
    fetch_history,
    normalize_merchant,
)
from ..helper.merchants import MAX_MERCHANT_CHARS, MerchantBook, load_merchant_book

# rate limiting
from ..helper.rate_limiter import RATE_LIMITS, limiter
from ..helper.screenshot_prompts import STAGE_TWO_SYSTEM_PROMPT, stage_one_system_prompt, stage_one_user_text
from ..schemas.base import (
    DraftTransactionData,
    ExtractionData,
    FieldSource,
    NoTransactionsReason,
    TagData,
    TransactionData,
)
from ..schemas.requests import ImportTransactionsRequest
from ..schemas.responses import ExtractionResponse, TransactionSuccessResponse

# ================================================================================================
#                                   Settings and Configuration
# ================================================================================================

# Create logger for this module
logger = logging.getLogger(__name__)

# The feature flag gating this router. See supabase/migrations/20260810000000_add_feature_flags.sql
FEATURE_KEY = "screenshot_import"

# Screenshots off a phone are well under this; the cap exists so the endpoint cannot be used to
# push arbitrarily large bodies at the inference provider (or at memory).
MAX_UPLOAD_BYTES = 8 * 1024 * 1024

# A single screenshot realistically yields a handful of transactions, never dozens; the cap
# exists so /import can't be used to bulk-insert an arbitrarily large batch in one call.
MAX_IMPORT_ROWS = 50

# The optional free-text instructions sent alongside a screenshot ("all from my Revolut account,
# tag them Vacation"). Mirrored by MAX_INSTRUCTIONS_CHARS in ScreenshotImportPage.tsx. A few
# sentences is all this is for; the cap keeps it from becoming a way to stuff the prompt.
MAX_INSTRUCTIONS_CHARS = 1000

# Longest tag name the model may propose -- same limit as TagRequest.tag_name.
MAX_TAG_NAME_CHARS = 100

# Currencies the app actually supports (accounts can only be created in one of these -- see
# CURRENCIES in AccountsPage.tsx / SUPPORTED_CURRENCIES in lib/currency.ts on the frontend).
# Kept in sync by hand since there's no shared schema across the two languages; a currency
# stage two reports outside this set is treated as unresolved rather than passed through.
SUPPORTED_CURRENCIES = frozenset({"AUD", "CAD", "CHF", "CZK", "EUR", "GBP", "PLN", "USD"})

# Completion ceilings for the two inference calls, set explicitly because the provider default
# (1024) is small enough to truncate a busy screenshot mid-JSON -- and a truncated completion
# comes back as an opaque provider 400, not as a partial result. Stage two gets the larger
# budget: it re-emits every row stage one found and adds warnings on top.
# Sized for a bank statement / order-history screenshot (a dozen or more rows), not just a couple
# of lock-screen notifications.
STAGE_ONE_MAX_TOKENS = 4096
STAGE_TWO_MAX_TOKENS = 6144

# A draft dated further back than this (or in the future) is flagged for the user to check.
SUSPICIOUS_DATE_AGE_DAYS = 60

def _today() -> datetime.date:
    """Today's date; a seam so tests can pin it."""
    return datetime.date.today()


# ================================================================================================
#                                   Router Configuration
# ================================================================================================

router = APIRouter()

#? This router prefix is /screenshot-import


@dataclass
class UserContext:
    """
    Everything of the user's own that stage two may pick from, plus the id sets every model
    answer is validated against. The model is told to only use listed ids; these sets are what
    make that a guarantee instead of a request.
    """
    categories: list[dict]
    accounts: list[dict]
    tags: list[dict]
    savings_funds: list[dict]

    @property
    def category_type_by_id(self) -> dict[int, str]:
        return {c["id"]: c["type"] for c in self.categories}

    @property
    def account_currency_by_id(self) -> dict[str, str | None]:
        return {a["id"]: a["currency"] for a in self.accounts}

    @property
    def tag_ids(self) -> set[int]:
        return {t["id"] for t in self.tags}

    @property
    def tag_id_by_folded_name(self) -> dict[str, int]:
        return {t["name"].casefold(): t["id"] for t in self.tags if t.get("name")}

    @property
    def fund_ids(self) -> set[str]:
        return {f["id"] for f in self.savings_funds}

    @property
    def default_account_id(self) -> str | None:
        # The user has exactly one account, so an unresolved account can only mean that one.
        return self.accounts[0]["id"] if len(self.accounts) == 1 else None


def _fetch_user_context(access_token: str) -> UserContext:
    """
    This user's active categories, accounts and savings funds, and all their tags, trimmed to
    what stage two needs to match against.
    """
    client = get_db_client(access_token)

    category_fields = ",".join([
        CATEGORIES_COLUMNS.ID.value,
        CATEGORIES_COLUMNS.NAME.value,
        CATEGORIES_COLUMNS.TYPE.value,
        CATEGORIES_COLUMNS.SPENDING_TYPE.value,
    ])
    categories_response = (
        client.table("dim_categories_users")
        .select(category_fields)
        .eq(CATEGORIES_COLUMNS.IS_ACTIVE.value, True)
        .execute()
    )
    categories = [
        {
            "id": row[CATEGORIES_COLUMNS.ID.value],
            "name": row[CATEGORIES_COLUMNS.NAME.value],
            "type": row[CATEGORIES_COLUMNS.TYPE.value],
            "spending_type": row.get(CATEGORIES_COLUMNS.SPENDING_TYPE.value),
        }
        for row in categories_response.data or []
    ]

    account_fields = ",".join([
        ACCOUNTS_COLUMNS.ID.value,
        ACCOUNTS_COLUMNS.NAME.value,
        ACCOUNTS_COLUMNS.TYPE.value,
        ACCOUNTS_COLUMNS.CURRENCY.value,
    ])
    accounts_response = (
        client.table("dim_accounts")
        .select(account_fields)
        .eq(ACCOUNTS_COLUMNS.IS_ACTIVE.value, True)
        .execute()
    )
    accounts = [
        {
            "id": row[ACCOUNTS_COLUMNS.ID.value],
            "name": row[ACCOUNTS_COLUMNS.NAME.value],
            "type": row[ACCOUNTS_COLUMNS.TYPE.value],
            "currency": row.get(ACCOUNTS_COLUMNS.CURRENCY.value),
        }
        for row in accounts_response.data or []
    ]

    tags_response = (
        client.table("dim_tags")
        .select(f"{TAGS_COLUMNS.ID.value},{TAGS_COLUMNS.NAME.value}")
        .execute()
    )
    tags = [
        {"id": row[TAGS_COLUMNS.ID.value], "name": row[TAGS_COLUMNS.NAME.value]}
        for row in tags_response.data or []
    ]

    funds_response = (
        client.table("dim_savings_funds")
        .select(f"{SAVINGS_FUNDS_COLUMNS.ID.value},{SAVINGS_FUNDS_COLUMNS.NAME.value}")
        .eq(SAVINGS_FUNDS_COLUMNS.IS_ACTIVE.value, True)
        .execute()
    )
    savings_funds = [
        {"id": row[SAVINGS_FUNDS_COLUMNS.ID.value], "name": row[SAVINGS_FUNDS_COLUMNS.NAME.value]}
        for row in funds_response.data or []
    ]

    return UserContext(categories=categories, accounts=accounts, tags=tags, savings_funds=savings_funds)


def _parse_no_transactions_reason(value: object) -> NoTransactionsReason | None:
    """
    The vision stage's self-reported reason for finding nothing, accepted only if it is one of
    the four values the prompt asked for.

    Anything else -- a synonym, a whole sentence, an invented code -- is dropped rather than
    passed through, because the frontend renders this by looking up `reason.<value>` in its
    translations and an unrecognised code would render as a missing string. Falling back to
    None just shows the generic empty state, which is correct when the model went off-script.

    Case and surrounding whitespace are forgiven first: "UNREADABLE" is the model formatting an
    enum the way enums are usually written, not choosing a different answer, and throwing that
    away would cost a reason we did in fact get.
    """
    if isinstance(value, str):
        value = value.strip().lower()
    try:
        return NoTransactionsReason(value)
    except (ValueError, TypeError):
        return None


def _as_int(value: object) -> int | None:
    """The model's idea of an integer id: an int, or a numeric string. Never a bool."""
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, str) and value.strip().lstrip("-").isdigit():
        return int(value.strip())
    return None


def _as_text(value: object, max_chars: int | None = None) -> str | None:
    """The model's text on one line, or None when it is empty or not a text."""
    if not isinstance(value, str):
        return None
    return " ".join(value.split())[:max_chars].strip() or None


def _clean_tag_names(
    names: object, tag_id_by_folded_name: dict[str, int]
) -> tuple[list[int], list[str]]:
    """
    Split the model's proposed new tag names into ones that already exist (returned as ids --
    the model missed them, or wrote "vacation" for "Vacation") and genuinely new ones, trimmed,
    length-capped and de-duplicated case-insensitively.
    """
    existing_ids: list[int] = []
    new_names: list[str] = []
    seen: set[str] = set()
    if not isinstance(names, list):
        return existing_ids, new_names
    for raw in names:
        if not isinstance(raw, str):
            continue
        name = " ".join(raw.split())[:MAX_TAG_NAME_CHARS]
        folded = name.casefold()
        if not name or folded in seen:
            continue
        seen.add(folded)
        if folded in tag_id_by_folded_name:
            existing_ids.append(tag_id_by_folded_name[folded])
        else:
            new_names.append(name)
    return existing_ids, new_names


# Words in bank and account names that don't identify a bank: "MONETA Money Bank" must not match
# an account called "Air Bank" on "bank", and "Revolut EUR" names the bank Revolut.
_GENERIC_BANK_TOKENS = frozenset({
    "bank", "banka", "banky", "money", "card", "karta", "account", "ucet", "uctu", "debit",
    "credit", "kreditni", "debetni", "visa", "mastercard", "checking", "savings", "sporici",
    "sporeni", "bezny", "main", "hlavni", "wallet", "pay", "apple", "google", "group",
    *(c.lower() for c in SUPPORTED_CURRENCIES),
})


def _bank_tokens(name: str | None) -> set[str]:
    return {t for t in normalize_merchant(name).split() if len(t) >= 3 and t not in _GENERIC_BANK_TOKENS}


def _account_for_bank(bank_name: object, accounts: list[dict], currency: str | None) -> tuple[bool, str | None]:
    """
    The account a visible bank name points to, decided without the model.

    Returns (bank_matched, account_id). bank_matched is False when the bank name is missing or
    matches none of the user's accounts -- the model's choice then stands. When it matches,
    account_id is the single account at that bank (narrowed by currency if the user has several
    there), or None if it is still ambiguous and the user has to pick.

    "Raiffeisenbank a.s." matches an account named "Raiffeisen" (one name's word starts with the
    other's), "MONETA Money Bank" matches "Moneta".
    """
    if not isinstance(bank_name, str):
        return False, None
    bank = _bank_tokens(bank_name)
    if not bank:
        return False, None

    def matches(account: dict) -> bool:
        return any(
            a.startswith(b) or b.startswith(a)
            for a in _bank_tokens(account.get("name"))
            for b in bank
        )

    candidates = [a for a in accounts if matches(a)]
    if not candidates:
        return False, None
    if len(candidates) > 1 and currency is not None:
        same_currency = [a for a in candidates if a.get("currency") == currency]
        if same_currency:
            candidates = same_currency
    return True, candidates[0]["id"] if len(candidates) == 1 else None


def _build_draft(
    item: dict,
    ctx: UserContext,
    history_matches: list[HistoryMatch] | None = None,
    *,
    instructions_given: bool = False,
    today: datetime.date | None = None,
    canonical: Canonical | None = None,
) -> tuple[DraftTransactionData, int]:
    """
    Turn one stage-two transaction into a DraftTransactionData, and report how many fields were
    resolved from the user's own history rather than by the model.

    Field provenance is computed here rather than trusted from the model's own report — the
    model tells us which fields it's unsure about (`unresolved_fields`), and this function is
    the only place that turns that into the FieldSource the review UI actually renders. Every id
    the model returns is checked against the user's own lists; one that isn't there is treated
    exactly like no answer.
    """
    unresolved = set(item.get("unresolved_fields") or [])
    warnings = [w for w in (item.get("warnings") or []) if isinstance(w, str)]
    field_sources: dict[str, FieldSource] = {}
    rules_hit = 0

    def sourced(source_key: str, value, field_name: str | None = None):
        field_sources[field_name or source_key] = (
            FieldSource.NONE if value is None or source_key in unresolved else FieldSource.MODEL
        )
        return value

    category_type_by_id = ctx.category_type_by_id
    account_currency_by_id = ctx.account_currency_by_id

    raw_category_id = _as_int(item.get("category_id_fk"))
    raw_account_id = item.get("account_id_fk")
    raw_fund_id = item.get("savings_fund_id_fk")

    amount = sourced("amount", item.get("amount"))
    currency = sourced("currency", item.get("currency"))
    date_text = sourced("date", item.get("date"))
    raw_merchant = _as_text(item.get("merchant"), MAX_MERCHANT_CHARS)
    merchant = sourced("merchant", (canonical(raw_merchant) if canonical else None) or raw_merchant)
    # Only a label the user asked for; models like to repeat the merchant here.
    notes = _as_text(item.get("notes"))
    if notes and raw_merchant and notes.casefold() == raw_merchant.casefold():
        notes = None
    account_id = sourced(
        "account_id_fk", raw_account_id if raw_account_id in account_currency_by_id else None
    )
    category_id = sourced(
        "category_id_fk", raw_category_id if raw_category_id in category_type_by_id else None
    )
    savings_fund_id = raw_fund_id if isinstance(raw_fund_id, str) and raw_fund_id in ctx.fund_ids else None

    valid_tag_ids = ctx.tag_ids
    tag_ids: list[int] = []
    for raw_tag in item.get("tag_ids") or []:
        tag_id = _as_int(raw_tag)
        if tag_id is not None and tag_id in valid_tag_ids and tag_id not in tag_ids:
            tag_ids.append(tag_id)
    existing_from_names, new_tag_names = _clean_tag_names(item.get("new_tag_names"), ctx.tag_id_by_folded_name)
    for tag_id in existing_from_names:
        if tag_id not in tag_ids:
            tag_ids.append(tag_id)

    # The bank shown on the screenshot is the strongest evidence for the account -- stronger
    # than which account the user usually pays this merchant from. Stage two is told so, but
    # history's account still leaks into its answer sometimes (groceries "always" go on Moneta,
    # so a Raiffeisen payment at Albert lands on Moneta), so it is enforced here. Skipped when
    # the user typed instructions, which may name the account themselves.
    if not instructions_given:
        bank_matched, bank_account_id = _account_for_bank(
            item.get("bank_name"), ctx.accounts, currency if currency in SUPPORTED_CURRENCIES else None
        )
        if bank_matched and bank_account_id != account_id:
            account_id = bank_account_id
            field_sources["account_id_fk"] = FieldSource.MODEL if account_id else FieldSource.NONE

    # History rule: the user has filed this exact merchant the same way repeatedly, so that
    # answer wins over the model's general knowledge. Skipped when the user typed instructions
    # for this import -- those were already given precedence inside stage two, and overriding
    # them here would silently undo e.g. "these were all work lunches".
    rule = next((m for m in history_matches or [] if m.is_rule), None)
    if rule is not None and not instructions_given:
        if rule.category_id in category_type_by_id:
            category_id = rule.category_id
            field_sources["category_id_fk"] = FieldSource.RULE
            rules_hit += 1
        if account_id is None and rule.account_id in account_currency_by_id and rule.account_share >= 0.7:
            account_id = rule.account_id
            field_sources["account_id_fk"] = FieldSource.RULE
            rules_hit += 1

    # The app can only log a transaction in a currency an account can actually hold. A value
    # outside that set (the model ignored the prompt, or misread a symbol) is treated the same
    # as not having read one at all -- the user picks a real one from the dropdown instead.
    if currency is not None and currency not in SUPPORTED_CURRENCIES:
        currency = None
        field_sources["currency"] = FieldSource.NONE

    if account_id is None and ctx.default_account_id is not None:
        account_id = ctx.default_account_id
        field_sources["account_id_fk"] = FieldSource.DEFAULT

    if currency is None and account_id is not None:
        inherited_currency = account_currency_by_id.get(account_id)
        if inherited_currency is not None:
            currency = inherited_currency
            field_sources["currency"] = FieldSource.DEFAULT

    # Sign convention: expenses/savings/investments are stored negative, income positive. Only
    # flipped positive once a category actually resolves to income -- everything else (a
    # resolved expense-flavoured category, or no confident category match at all) defaults to
    # an outgoing payment, since that's what the overwhelming majority of screenshot
    # notifications are. One click on the sign toggle fixes the rare income case that's missed.
    if amount is not None:
        category_type = category_type_by_id.get(category_id) if category_id is not None else None
        amount = abs(amount) if category_type == "income" else -abs(amount)

    parsed_date: datetime.date | None = None
    if date_text:
        try:
            parsed_date = datetime.date.fromisoformat(date_text)
        except ValueError:
            field_sources["date"] = FieldSource.NONE
            warnings.append(f"Couldn't parse the date '{date_text}' — please set it.")
    # Screenshots are almost always of recent activity. A date in the future or months back is
    # far more likely the model guessing the wrong year (it once filed "30. 11." under the
    # previous year) than a real old payment, so it is flagged for review instead of saved
    # silently where the current month's view won't show it.
    if parsed_date is not None:
        today = today or _today()
        if parsed_date > today or (today - parsed_date).days > SUSPICIOUS_DATE_AGE_DAYS:
            field_sources["date"] = FieldSource.NONE
            warnings.append(
                f"The date {parsed_date.isoformat()} is far from today — check the year before importing."
            )

    draft = DraftTransactionData(
        amount=Decimal(str(amount)) if amount is not None else None,
        currency=currency,
        date=parsed_date,
        account_id_fk=account_id,
        category_id_fk=category_id,
        merchant=merchant,
        notes=notes,
        savings_fund_id_fk=savings_fund_id,
        tags=tag_ids,
        new_tag_names=new_tag_names,
        confidence=min(max(float(item.get("confidence") or 0.0), 0.0), 1.0),
        field_sources=field_sources,
        warnings=warnings,
    )
    return draft, rules_hit


def _stage_one_merchant(transaction: dict) -> str | None:
    merchant = transaction.get("merchant_slim") or transaction.get("merchant")
    return merchant if isinstance(merchant, str) else None


@router.post("/extract", response_model=ExtractionResponse)
@limiter.limit(RATE_LIMITS["bulk"])
async def extract_from_screenshot(
    request: Request,
    file: UploadFile = File(..., description="Screenshot of bank notifications or a transaction list"),
    instructions: str | None = Form(
        None,
        description="Optional free-text instructions for this import (account, tags, fund, labels, which rows)",
    ),
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> ExtractionResponse:
    """
    Turn a screenshot of bank notifications or a transaction list into draft transactions for
    review.

    Two inference calls: a vision model transcribes what's on screen, then a text-only
    reasoning model matches each transaction against the user's own categories, accounts, tags
    and funds -- guided by how the user filed the same merchants before, and by the optional
    `instructions` they typed for this import. Drafts are not finished transactions. Every field
    carries its provenance in `field_sources` so the review screen can show where a value came
    from, and anything the pipeline couldn't determine is called out in `warnings` so the user
    knows what to fill in before saving.
    """
    try:
        if not is_feature_enabled(user["access_token"], FEATURE_KEY):
            raise fastapi.HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Screenshot import is not enabled for this account.",
            )

        user_instructions = (instructions or "").strip() or None
        if user_instructions is not None and len(user_instructions) > MAX_INSTRUCTIONS_CHARS:
            raise fastapi.HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Instructions are too long. Maximum is {MAX_INSTRUCTIONS_CHARS} characters.",
            )

        if not file.content_type or not file.content_type.startswith("image/"):
            raise fastapi.HTTPException(
                status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
                detail="Upload an image file.",
            )

        image_bytes = await file.read()

        if not image_bytes:
            raise fastapi.HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="The uploaded file is empty.",
            )

        if len(image_bytes) > MAX_UPLOAD_BYTES:
            raise fastapi.HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail=f"Image is too large. Maximum size is {MAX_UPLOAD_BYTES // (1024 * 1024)} MB.",
            )

        logger.info(
            f"Screenshot received for extraction - user_id: {user['user_id']}, "
            f"content_type: {file.content_type}, bytes: {len(image_bytes)}, "
            f"instructions_chars: {len(user_instructions or '')}"
        )

        base_64_image = base64.b64encode(image_bytes).decode("utf-8")
        llm_client = get_llm_client()

        # Stage one: vision. Reads what's on screen, nothing more.
        raw_stage_one = llm_client.complete_json(
            model=INFERENCE_MODEL,
            system_prompt=stage_one_system_prompt(),
            user_content=[
                {"type": "text", "text": stage_one_user_text(user_instructions)},
                {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{base_64_image}"}},
            ],
            # Stage one is pure transcription -- the prompt above forbids inferring, calculating,
            # or guessing anything, so chain-of-thought has nothing to contribute here. On a
            # reasoning model it actively hurts: thinking is billed from the same completion
            # budget as the answer, so the model can deliberate right past the cap and return
            # nothing at all, and the tokens it burns come out of the per-minute quota that the
            # image alone already eats a large share of.
            disable_reasoning=True,
            max_completion_tokens=STAGE_ONE_MAX_TOKENS,
        )
        stage_one_data = json.loads(raw_stage_one) if raw_stage_one else {}
        stage_one_transactions = [t for t in stage_one_data.get("transactions") or [] if isinstance(t, dict)]

        if not stage_one_transactions:
            reason = _parse_no_transactions_reason(stage_one_data.get("no_transactions_reason"))
            logger.info(f"Screenshot yielded no transactions - user_id: {user['user_id']}, reason: {reason}")
            return ExtractionResponse(
                success=True,
                message="No transactions found in the screenshot",
                data=ExtractionData(
                    drafts=[],
                    inference_model=INFERENCE_MODEL,
                    inference_called=True,
                    rules_hit=0,
                    raw_text=raw_stage_one,
                    reason=reason,
                ),
            )

        # Stage two: reasoning, text-only. Matches stage one's output against this user's own
        # data, with how they filed each merchant before attached as evidence.
        ctx = _fetch_user_context(user["access_token"])
        book = _load_merchants(user["access_token"])
        history = _load_history(user["access_token"], book)
        for transaction in stage_one_transactions:
            transaction["history_matches"] = [
                m.for_model() for m in history.match(_canonical_or_same(book, _stage_one_merchant(transaction)))
            ]

        raw_stage_two = llm_client.complete_json(
            model=REASONING_MODEL,
            system_prompt=STAGE_TWO_SYSTEM_PROMPT,
            user_content=json.dumps(
                {
                    "extracted_transactions": stage_one_transactions,
                    "categories": ctx.categories,
                    "accounts": ctx.accounts,
                    "tags": ctx.tags,
                    "savings_funds": ctx.savings_funds,
                    "user_instructions": user_instructions,
                    "today": datetime.date.today().isoformat(),
                },
                ensure_ascii=False,
            ),
            # Reasoning is left on here (where the model has actual matching to do), so this
            # budget covers both the thinking and the rows it produces.
            max_completion_tokens=STAGE_TWO_MAX_TOKENS,
        )
        stage_two_data = json.loads(raw_stage_two) if raw_stage_two else {}
        stage_two_transactions = [t for t in stage_two_data.get("transactions") or [] if isinstance(t, dict)]

        drafts: list[DraftTransactionData] = []
        rules_hit = 0
        for item in stage_two_transactions:
            draft, hits = _build_draft(
                item,
                ctx,
                history.match(_canonical_or_same(book, _as_text(item.get("merchant")))),
                instructions_given=user_instructions is not None,
                canonical=book.canonical,
            )
            drafts.append(draft)
            rules_hit += hits
            logger.debug(f"Draft merchant_kind: {item.get('merchant_kind')!r}, category: {draft.category_id_fk}")

        return ExtractionResponse(
            success=True,
            message=f"Extracted {len(drafts)} draft transaction(s)",
            data=ExtractionData(
                drafts=drafts,
                inference_model=f"{INFERENCE_MODEL} + {REASONING_MODEL}",
                inference_called=True,
                rules_hit=rules_hit,
                raw_text=raw_stage_one,
            ),
        )

    except fastapi.HTTPException:
        raise
    except LLMProviderError as e:
        # Full diagnostics (status, rate-limit headers, response body) are already logged
        # where the provider call actually happened -- see GroqLLMClient.complete_json.
        # A provider-side rate limit is the one failure here that isn't a bug and isn't the
        # user's fault, and it fixes itself in under a minute -- so it gets its own status and
        # a message that says what to do, instead of a generic "rejected" the user can't act on.
        if e.status_code == status.HTTP_429_TOO_MANY_REQUESTS:
            raise fastapi.HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="The image-reading service is busy. Wait a minute and try the screenshot again.",
            )
        # A retired model won't fix itself on retry; the operator has already been alerted
        # (see llm_client), so tell the user it's a temporary outage on our side.
        if is_model_unavailable(e):
            raise fastapi.HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Screenshot import is temporarily unavailable while its AI model is being updated.",
            )
        raise fastapi.HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Couldn't read this screenshot. Check the server logs for details.",
        )
    except Exception as e:
        logger.error("Screenshot extraction failed")
        logger.info(f"Screenshot extraction failed with error: {str(e)}")
        raise fastapi.HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to process the screenshot",
        )


def _load_merchants(access_token: str) -> MerchantBook:
    """The user's merchants and their spellings, or none if they can't be read (see _load_history)."""
    try:
        return load_merchant_book(get_db_client(access_token))
    except Exception as e:  # noqa: BLE001
        logger.error("Loading merchants failed; continuing without them")
        logger.info(f"Loading merchants failed with error: {str(e)}")
        return MerchantBook({})


def _canonical_or_same(book: MerchantBook, merchant: str | None) -> str | None:
    return book.canonical(merchant) or merchant


def _load_history(access_token: str, book: MerchantBook) -> MerchantHistory:
    """
    The user's merchant history, or an empty one if it can't be read -- history only improves
    matching, so failing to load it must never fail the import.
    """
    try:
        return fetch_history(get_db_client(access_token), canonical=book.canonical)
    except Exception as e:  # noqa: BLE001
        logger.error("Loading merchant history failed; continuing without it")
        logger.info(f"Loading merchant history failed with error: {str(e)}")
        return MerchantHistory([])


def _tag_link_rows(inserted: list[dict], requested: list[list[int] | None], user_id: str) -> list[dict]:
    """
    Junction rows linking each newly inserted transaction to the tags requested for it.

    PostgREST returns inserted rows in the order they were sent, so row i of the response is
    transaction i of the request.
    """
    rows: list[dict] = []
    for inserted_row, tag_ids in zip(inserted, requested, strict=False):
        transaction_id = inserted_row.get(TRANSACTIONS_COLUMNS.ID.value)
        if not transaction_id or not tag_ids:
            continue
        for tag_id in dict.fromkeys(tag_ids):
            rows.append({
                TRANSACTION_TAGS_COLUMNS.TRANSACTION_ID.value: transaction_id,
                TRANSACTION_TAGS_COLUMNS.TAG_ID.value: tag_id,
                TRANSACTION_TAGS_COLUMNS.USER_ID.value: user_id,
            })
    return rows


@router.post("/import", response_model=TransactionSuccessResponse)
@limiter.limit(RATE_LIMITS["write"])
async def import_transactions(
    request: Request,
    payload: ImportTransactionsRequest,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> TransactionSuccessResponse:
    """
    Save reviewed drafts as real transactions.

    Each row is exactly what POST /transactions/ accepts for a single one, tags included -- this
    exists so the review screen can save the whole batch in one request instead of one per
    draft. Behind the same feature flag as /extract: this is the second half of that flow, not a
    general-purpose bulk-create endpoint.
    """
    try:
        if not is_feature_enabled(user["access_token"], FEATURE_KEY):
            raise fastapi.HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Screenshot import is not enabled for this account.",
            )

        if len(payload.transactions) > MAX_IMPORT_ROWS:
            raise fastapi.HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Too many transactions in one import. Maximum is {MAX_IMPORT_ROWS}.",
            )

        user_supabase_client = get_db_client(user["access_token"])

        rows = []
        requested_tags: list[list[int] | None] = []
        for transaction in payload.transactions:
            requested_tags.append(transaction.tags)
            row = transaction.model_dump(exclude={"tags", "shared_parts"})
            row[TRANSACTIONS_COLUMNS.USER_ID.value] = user["user_id"]
            row[TRANSACTIONS_COLUMNS.AMOUNT.value] = float(row[TRANSACTIONS_COLUMNS.AMOUNT.value])
            row[TRANSACTIONS_COLUMNS.DATE.value] = row[TRANSACTIONS_COLUMNS.DATE.value].isoformat()
            if row.get(TRANSACTIONS_COLUMNS.CREATED_AT.value) is not None:
                row[TRANSACTIONS_COLUMNS.CREATED_AT.value] = row[TRANSACTIONS_COLUMNS.CREATED_AT.value].isoformat()
            rows.append(row)

        # One batch per import, so it shows under "Your imports" and can be undone as a whole.
        account_ids = {row[TRANSACTIONS_COLUMNS.ACCOUNT_ID.value] for row in rows}
        dates = [transaction.date for transaction in payload.transactions]
        batch = create_batch(
            user_supabase_client,
            user["user_id"],
            source="screenshot",
            account_id=next(iter(account_ids)) if len(account_ids) == 1 else None,
            row_count=len(rows),
            date_from=min(dates) if dates else None,
            date_to=max(dates) if dates else None,
        )
        batch_id = batch[IMPORT_BATCHES_COLUMNS.ID.value]
        for row in rows:
            row[TRANSACTIONS_COLUMNS.IMPORT_BATCH_ID.value] = batch_id

        try:
            response = user_supabase_client.table("fct_transactions").insert(rows).execute()
        except Exception:
            delete_batch_quietly(user_supabase_client, batch_id)
            raise
        inserted = response.data or []

        tag_rows = _tag_link_rows(inserted, requested_tags, user["user_id"])
        if tag_rows:
            user_supabase_client.table("fct_transaction_tags").insert(tag_rows).execute()

        tags_by_id: dict[int, TagData] = {}
        if tag_rows:
            tags_response = (
                user_supabase_client.table("dim_tags")
                .select(f"{TAGS_COLUMNS.ID.value},{TAGS_COLUMNS.NAME.value}")
                .in_(TAGS_COLUMNS.ID.value, list({r[TRANSACTION_TAGS_COLUMNS.TAG_ID.value] for r in tag_rows}))
                .execute()
            )
            tags_by_id = {t[TAGS_COLUMNS.ID.value]: TagData(**t) for t in tags_response.data or []}

        data = [
            TransactionData(
                **item,
                tags=[tags_by_id[t] for t in dict.fromkeys(tag_ids or []) if t in tags_by_id] or None,
            )
            for item, tag_ids in zip(inserted, requested_tags, strict=False)
        ]

        return TransactionSuccessResponse(
            success=True,
            message=f"Imported {len(inserted or rows)} transaction(s)",
            data=data or None,
        )

    except fastapi.HTTPException:
        raise
    except Exception as e:
        logger.error("Transaction import failed")
        logger.info(f"Transaction import failed with error: {str(e)}")
        raise fastapi.HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to import transactions",
        )
