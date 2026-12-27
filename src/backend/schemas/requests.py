from datetime import date as Date
from datetime import datetime
from decimal import Decimal
from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, field_validator, model_validator

from .base import StatementMapping

# ================================================================================================
#                                   Insert Schemas
# ================================================================================================

def _clean_merchant(value: Any) -> Any:
    return " ".join(value.split()) or None if isinstance(value, str) else value


RequiredMerchantName = Annotated[str, Field(max_length=200), BeforeValidator(_clean_merchant)]
# The length limit sits on the string, not on the union: pydantic can't measure None.
MerchantName = Annotated[Annotated[str, Field(max_length=200)] | None, BeforeValidator(_clean_merchant)]


class SharedPartRequest(BaseModel):
    """One person's part of an expense: someone on the list, or a new name."""
    person_id: str | None = Field(None, description="Person ID")
    person_name: str | None = Field(None, max_length=80, description="Name, for a person who may not exist yet")
    amount: Decimal = Field(..., gt=0, decimal_places=2, description="Their part, in the transaction's currency")

    @model_validator(mode="after")
    def _names_a_person(self):
        if not self.person_id and not (self.person_name or "").strip():
            raise ValueError("Choose who owes this part")
        return self


class TransactionRequest(BaseModel):
    account_id_fk: str = Field(..., description="Account ID associated with the transaction")
    category_id_fk: int = Field(..., description="Transaction category ID")
    amount: Decimal = Field(..., description="Transaction amount")
    date: Date = Field(..., description="Transaction date")
    merchant: MerchantName = Field(None, description="Who was paid; blank counts as none")
    notes: str | None = Field(None, description="Transaction description")
    created_at: datetime | None = Field(None, description="Record creation timestamp")
    savings_fund_id_fk: str | None = Field(None, description="Savings fund ID associated with the transaction")
    tags: list[int] | None = Field(None, description="Tag IDs to associate with this transaction")
    shared_parts: list[SharedPartRequest] | None = Field(
        None, max_length=50,
        description="Who owes a part of this expense. On update: left out keeps the parts, an empty list removes them",
    )
    is_one_off: bool = Field(
        False, description="Leave it out of averages, rates and comparisons. On update: left out keeps the mark"
    )

    model_config = ConfigDict(
        # Allow Decimal to be serialized as float in JSON
        json_encoders={Decimal: float},
        # Example for documentation
        json_schema_extra={
            "example": {
                "account_id_fk": "",
                "category_id_fk": 2,
                "amount": 49.99,
                "date": "2025-01-15",
                "merchant": "Billa",
                "notes": "",
                "created_at": "2025-01-15T10:30:00Z",
                "savings_fund_id_fk": None,
                "tags": []
            }
        }
    )


class FundWithdrawalRequest(BaseModel):
    """The withdrawal that pays for a purchase ("Pay from a fund")."""
    savings_fund_id_fk: str = Field(..., min_length=1, description="Fund to take the money from")
    amount: Decimal = Field(..., gt=0, description="Positive, in the currency of the purchase's account")
    notes: str | None = Field(None, max_length=1000, description="Note of the withdrawal")


class CreateTransactionRequest(TransactionRequest):
    """POST /transactions/"""
    fund_withdrawal: FundWithdrawalRequest | None = Field(
        None, description="Also record a withdrawal from a savings fund on the same account and day, linked to this purchase"
    )


class OneOffRequest(BaseModel):
    """PUT /transactions/one-off"""
    transaction_ids: list[UUID] = Field(..., min_length=1, max_length=200)
    is_one_off: bool


class RenameMerchantRequest(BaseModel):
    """POST /merchants/rename. Using the name of another merchant merges the two."""
    name: str = Field(..., min_length=1, max_length=200)
    new_name: RequiredMerchantName = Field(..., description="The name to use from now on")


class NoteChange(BaseModel):
    """What every transaction with exactly this note and no merchant should get."""
    note: str = Field(..., min_length=1, description="The note as it is now, unchanged")
    merchant: RequiredMerchantName = Field(...)
    new_note: str | None = Field(None, description="What stays as the note")

    @field_validator("new_note")
    @classmethod
    def _blank_is_none(cls, value: str | None) -> str | None:
        return value.strip() or None if value else None


class SortNotesRequest(BaseModel):
    """POST /merchants/old-notes"""
    changes: list[NoteChange] = Field(..., min_length=1, max_length=20000)


class ImportTransactionsRequest(BaseModel):
    """
    Request schema for POST /screenshot-import/import.

    Each row is exactly what a single POST /transactions/ would accept -- this just inserts
    them together so the review screen doesn't need one request per draft.
    """
    transactions: list[TransactionRequest] = Field(
        ..., min_length=1, description="Reviewed drafts to save as real transactions"
    )


class TagRequest(BaseModel):
    """Schema for creating a new tag"""
    tag_name: str = Field(..., min_length=1, max_length=100, description="Name of the tag")


class TagUpdateRequest(BaseModel):
    """Schema for updating an existing tag"""
    tag_name: str = Field(..., min_length=1, max_length=100, description="New name for the tag")


class AccountRequest(BaseModel):
    """Schema for creating a new account"""
    account_name: str = Field(..., description="Name of the account")
    type: str = Field(..., description="Type of the account (e.g., 'checking', 'savings')")
    currency: str | None = Field(..., description="Currency of the account")
    created_at: datetime | None = Field(None, description="Record creation timestamp")
    account_is_active: bool | None = Field(None, description="Whether the account is active")
    account_group_id_fk: str | None = Field(None, description="Group this account belongs to, if any")

    model_config = ConfigDict(
        # Allow Decimal to be serialized as float in JSON
        json_encoders={Decimal: float},
        # Example for documentation
        json_schema_extra={
            "example": {
                "account_name": "",
                "type": "",
                "currency": "",
                "created_at": "2025-01-15T10:30:00Z"
            }
        }
    )


class AccountUpdateRequest(BaseModel):
    """
    Schema for updating an existing account. Every field is optional and the router applies
    the update with exclude_unset, not exclude_none -- so, unlike AccountRequest, this schema
    can express "clear account_group_id_fk back to ungrouped" by sending it as null.
    """
    account_name: str | None = Field(None, description="Name of the account")
    type: str | None = Field(None, description="Type of the account (e.g., 'checking', 'savings')")
    currency: str | None = Field(None, description="Currency of the account")
    created_at: datetime | None = Field(None, description="Record creation timestamp")
    account_is_active: bool | None = Field(None, description="Whether the account is active")
    account_group_id_fk: str | None = Field(None, description="Group this account belongs to, or null to ungroup")

    model_config = ConfigDict(
        json_encoders={Decimal: float},
        json_schema_extra={
            "example": {
                "account_is_active": True
            }
        }
    )


class AccountGroupRequest(BaseModel):
    """Schema for creating or renaming an account group"""
    group_name: str = Field(..., min_length=1, max_length=100, description="Name of the account group")

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "group_name": "Revolut"
            }
        }
    )

class LoginRequest(BaseModel):
    """Schema for user login credentials"""
    email: str = Field(..., description="User email address")
    password: str = Field(..., description="User password")


class SavingsFundsRequest(BaseModel):
    """Request schema for creating or updating savings funds"""
    user_id_fk: str = Field(..., description="ID of the user who owns the savings fund")
    fund_name: str = Field(..., description="Name of the savings fund")
    target_amount: int = Field(..., description="Target amount for the savings fund")
    created_at: datetime | None = Field(None, description="Creation timestamp of the savings fund")
    fund_is_active: bool | None = Field(None, description="Whether the savings fund is active")

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "user_id": "456user",
                "fund_name": "Emergency Fund",
                "target_amount": 5000
            }
        }
    )


class UpdateProfileRequest(BaseModel):
    """Schema for updating user profile"""
    full_name: str | None = Field(None, min_length=1, max_length=80, description="User full name, 1-80 characters after trimming")
    currency: str | None = Field(None, description="User preferred currency (e.g., USD, CZK)")
    locale: str | None = Field(None, description="User preferred locale (e.g., en-US, cs-CZ)")
    t212_benchmark: str | None = Field(None, description="Benchmark key for the Trading 212 Performance view")
    t212_risk_free_rate: float | None = Field(
        None,
        ge=-0.05,
        le=0.5,
        description="Yearly risk-free rate for the Sharpe ratio, as a fraction. Sending null explicitly "
                    "clears it, so the default for the display currency applies again.",
    )

    @field_validator("t212_benchmark")
    @classmethod
    def _known_benchmark(cls, value):
        # Imported here: schemas import nothing from helper at module load.
        from ..helper.market_data import get_benchmark

        if value is not None and get_benchmark(value) is None:
            raise ValueError("Unknown benchmark")
        return value

    @field_validator("full_name", mode="before")
    @classmethod
    def _trim_full_name(cls, value):
        """Surrounding spaces are not part of a name; a blank one fails min_length instead of saving."""
        return value.strip() if isinstance(value, str) else value

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "full_name": "John Doe",
                "currency": "CZK",
                "locale": "cs-CZ"
            }
        }
    )


class DeleteAccountRequest(BaseModel):
    """
    Schema for confirming account deletion.

    Deletion is irreversible, so it requires proof of identity beyond the ambient JWT.
    Password-based accounts send their password; accounts that only have an OAuth identity have
    no password to give, so they confirm by typing their own email address instead. Exactly one
    of the two is required — which one is decided server-side from the user's linked identities.
    """
    password: str | None = Field(None, description="Current password (accounts with an email/password identity)")
    email_confirmation: str | None = Field(None, description="The account's own email address, typed to confirm (OAuth-only accounts)")

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "password": "current-password"
            }
        }
    )


class ForgotPasswordRequest(BaseModel):
    """Schema for requesting password reset email"""
    email: str = Field(..., description="User email address")

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "email": "user@example.com"
            }
        }
    )


class ResetPasswordRequest(BaseModel):
    """Schema for resetting password with access token"""
    access_token: str = Field(..., description="Access token from password reset email link")
    new_password: str = Field(..., min_length=8, description="New password (minimum 8 characters, same rule as registration)")

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "access_token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
                "new_password": "newSecurePassword123"
            }
        }
    )


# Lucide icon names are kebab case ("gamepad-2"); same check as the column's constraint.
ICON_PATTERN = r"^[a-z0-9-]{1,40}$"


class CategoryRequest(BaseModel):
    """Schema for creating a new category"""
    category_name: str = Field(..., min_length=1, max_length=100, description="Name of the category")
    type: str = Field(..., description="Category type (expense, income, saving, investment, exclude)")
    spending_type: str = Field(..., description="Spending type (Core, Necessary, Fun, Future, Income)")
    is_active: bool | None = Field(True, description="Whether the category is active")
    icon: str | None = Field(None, pattern=ICON_PATTERN, description="Lucide icon name; omit to choose from the name")

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "category_name": "Groceries",
                "type": "expense",
                "spending_type": "Necessary",
                "is_active": True
            }
        }
    )


class CategoryUpdateRequest(BaseModel):
    """Schema for updating an existing category"""
    category_name: str | None = Field(None, min_length=1, max_length=100, description="Name of the category")
    type: str | None = Field(None, description="Category type (expense, income, saving, investment, exclude)")
    spending_type: str | None = Field(None, description="Spending type (Core, Necessary, Fun, Future, Income)")
    is_active: bool | None = Field(None, description="Whether the category is active")
    icon: str | None = Field(
        None, pattern=ICON_PATTERN, description="Lucide icon name; an explicit null goes back to choosing from the name"
    )

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "category_name": "Housing",
                "type": "expense",
                "spending_type": "Core",
                "is_active": True
            }
        }
    )


# ================================================================================================
#                                   Dividend Calculator Requests
# ================================================================================================


class RecurringRequest(BaseModel):
    """Schema for creating or updating a recurring template"""
    account_id_fk: str = Field(..., description="Account ID")
    category_id_fk: int = Field(..., description="Category ID")
    savings_fund_id_fk: str | None = Field(None, description="Savings fund ID")
    amount: Decimal = Field(..., description="Transaction amount (signed)")
    cadence: str = Field(..., description="weekly|biweekly|monthly|quarterly|yearly")
    next_date: Date = Field(..., description="Next due date")
    notes: str | None = Field(None, description="Notes")
    is_active: bool | None = Field(True, description="Whether template is active")
    auto_post: bool = Field(False, description="Post due occurrences automatically (daily job)")
    # Defaults keep a client that doesn't send these (an older frontend) on today's behaviour.
    amount_mode: Literal["exact", "approximate"] = Field("exact", description="approximate: the amount is an estimate")
    date_mode: Literal["exact", "window", "month"] = Field("exact", description="How precise next_date is")
    date_window_days: int | None = Field(None, ge=1, le=15, description="± days around next_date for date_mode 'window'")
    match_keyword: str | None = Field(None, max_length=100, description="Text looked for in a transaction's merchant and notes")

    model_config = ConfigDict(json_encoders={Decimal: float})

    @model_validator(mode="after")
    def _consistent_modes(self) -> "RecurringRequest":
        keyword = (self.match_keyword or "").strip()
        self.match_keyword = keyword or None
        if self.date_mode == "window":
            self.date_window_days = self.date_window_days or 3
        else:
            self.date_window_days = None
        # Posting an estimate, or on a day that isn't known, would create a wrong transaction.
        if self.auto_post and (self.amount_mode != "exact" or self.date_mode != "exact"):
            raise ValueError("auto_post needs an exact amount and an exact date")
        return self


class RecurringToggleRequest(BaseModel):
    """Flip a template's switches without resending the whole template. Omitted fields are left as they are."""
    is_active: bool | None = Field(None, description="Whether template is active")
    auto_post: bool | None = Field(None, description="Post due occurrences automatically")
    match_keyword: str | None = Field(None, min_length=1, max_length=100, description="Set the matching keyword")


class RecurringLinkRequest(BaseModel):
    """Link an existing transaction to a template's current occurrence."""
    transaction_id: str = Field(..., min_length=1, description="Transaction to link")


class DividendPortfolioRequest(BaseModel):
    """Request schema for saving a user's dividend portfolio"""
    portfolio_value: Decimal = Field(..., ge=Decimal("0"), description="Total portfolio value")
    portfolio: list[dict] = Field(..., description="Array of DividendStockRow objects")

    model_config = ConfigDict(
        json_encoders={Decimal: float},
        json_schema_extra={
            "example": {
                "portfolio_value": 10000.00,
                "portfolio": [
                    {
                        "ticker": "AAPL",
                        "weight_pct": 50.0,
                        "dividend_yield": 0.55,
                        "yield_frequency": "annual"
                    },
                    {
                        "ticker": "JNJ",
                        "weight_pct": 50.0,
                        "dividend_yield": 3.0,
                        "yield_frequency": "annual"
                    }
                ]
            }
        }
    )


class T212ConnectionRequest(BaseModel):
    """POST /trading212/connection. T212 issues a key+secret pair, not a single key (QUESTIONS.md §1)."""
    api_key: str = Field(..., min_length=1, max_length=512, description="Trading212 API key")
    api_secret: str = Field(..., min_length=1, max_length=512, description="Trading212 API secret")


# ================================================================================================
#                                   Statement Import
# ================================================================================================

# Mirrored by MAX_STATEMENT_ROWS in routers/statement_import.py; kept here so pydantic rejects an
# oversized body before any of it is processed.
MAX_STATEMENT_COMMIT_ROWS = 5000


class StatementCommitRow(BaseModel):
    """One reviewed statement row to save."""
    date: Date = Field(..., description="Transaction date")
    amount: Decimal = Field(..., description="Signed amount in the account currency")
    merchant: MerchantName = Field(None, description="Merchant to store")
    notes: str | None = Field(None, max_length=1000, description="Note to store")
    category_id_fk: int = Field(..., description="Category chosen on the review screen")


class StatementFundBalance(BaseModel):
    """A savings fund's balance after the file's last row, as the user states it."""
    savings_fund_id_fk: str = Field(..., min_length=1, description="Savings fund ID")
    balance: Decimal = Field(..., description="Fund balance after the last row in the file")


class StatementCommitRequest(BaseModel):
    """POST /statement-import/commit."""
    account_id: str = Field(..., min_length=1, description="Account to import into")
    file_name: str | None = Field(None, max_length=255, description="Original file name, shown in past imports")
    preset: str | None = Field(None, max_length=50, description="Preset key the preview used, or null")
    mapping: StatementMapping | None = Field(None, description="Mapping the preview used; saved for the next file")
    rows: list[StatementCommitRow] = Field(
        ..., min_length=1, max_length=MAX_STATEMENT_COMMIT_ROWS, description="Rows to import"
    )
    closing_balance: Decimal | None = Field(
        None, description="Account balance after the last row in the file; adds a 'Starting balance' transaction"
    )
    balance_date: Date | None = Field(
        None,
        description="The file's last day (preview date_to), which the stated balances refer to. Rows left out "
                    "of the import (own transfers, duplicates) can make it later than the last committed row.",
    )
    fund_balances: list[StatementFundBalance] = Field(
        default_factory=list, max_length=50,
        description="Savings fund balances after the last row; each adds an opening transaction for that fund",
    )


class ClientErrorRequest(BaseModel):
    """
    A frontend crash report. Everything is truncated rather than rejected: this fires while the
    app is already broken, so a 422 for an over-long stack would lose the report entirely.
    """
    message: str = Field(..., min_length=1, description="Error message, truncated to 300 chars")
    stack: str | None = Field(None, description="Stack or component hint, truncated to 1000 chars")
    page: str | None = Field(None, description="Page pathname only (no query string), truncated to 200 chars")
    app_version: str | None = Field(None, description="Frontend build/version, truncated to 50 chars")

    @field_validator("message", mode="before")
    @classmethod
    def _truncate_message(cls, v: object) -> object:
        return v[:300] if isinstance(v, str) else v

    @field_validator("stack", mode="before")
    @classmethod
    def _truncate_stack(cls, v: object) -> object:
        return v[:1000] if isinstance(v, str) else v

    @field_validator("page", mode="before")
    @classmethod
    def _pathname_only(cls, v: object) -> object:
        # Drop any query/fragment that slipped in: they can carry tokens (e.g. OAuth callbacks).
        return v.split("?", 1)[0].split("#", 1)[0][:200] if isinstance(v, str) else v

    @field_validator("app_version", mode="before")
    @classmethod
    def _truncate_version(cls, v: object) -> object:
        return v[:50] if isinstance(v, str) else v


class OAuthConsentRequest(BaseModel):
    """The user's answer on the OAuth consent page (an app such as Claude asking for access)."""
    action: Literal["approve", "deny"] = Field(..., description="Grant or refuse the requested access")
