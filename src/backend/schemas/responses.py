from datetime import date as Date
from decimal import Decimal
from typing import Any

from pydantic import BaseModel, ConfigDict, Field

from .base import (
    AccountData,
    AccountGroupData,
    BudgetSummaryResponse,
    CategoryData,
    CategoryType,
    DailySpendingData,
    DividendCalculationResult,
    EmergencyFundData,
    ExpenseRowResponse,
    ExtractionData,
    FeatureFlagData,
    FixedOverride,
    FixedRowResponse,
    ImportBatchData,
    IncomeRowResponse,
    IndexHistoryData,
    InvestmentRowResponse,
    MerchantData,
    MonthlyAnalyticsData,
    NetWorthTimelineData,
    NoteSuggestionData,
    ProfileData,
    RecurringCandidate,
    RecurringData,
    RecurringNotification,
    RecurringSuggestion,
    RecurringSummary,
    SavingsFundsData,
    SavingsRowResponse,
    SpendingForecastData,
    SpendingType,
    StatementCommitData,
    StatementPreviewData,
    SummaryData,
    T212ConnectionData,
    TagData,
    TaxOverviewData,
    TaxUploadData,
    TokenData,
    TransactionData,
    UnplannedRowResponse,
    YearlyAnalyticsData,
    YearlyWorthData,
)

# ================================================================================================
#                                        Get Schemas
# ================================================================================================

class MessageResponse(BaseModel):
    """Simple response with success flag and message"""
    success: bool = Field(..., description="Indicates if the request was successful")
    message: str = Field(..., description="Response message")

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "success": True,
                "message": "Operation completed successfully"
            }
        }
    )


class OAuthUrlResponse(BaseModel):
    """Response containing OAuth redirect URL"""
    url: str = Field(..., description="OAuth provider authorization URL")
    provider: str = Field(..., description="OAuth provider name")

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "url": "https://github.com/login/oauth/authorize?...",
                "provider": "github"
            }
        }
    )

class AllDataResponse(BaseModel):
    data: list[TransactionData] = Field(..., description="List of transaction records")
    count: int = Field(..., description="Total number of records returned")
    
    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "data": [
                    {
                        "id_pk": "1",
                        "user_id_fk": "user123",
                        "account_id_fk": "acc456",
                        "category_id_fk": 2,
                        "amount": 49.99,
                        "date": "2025-01-15",
                        "notes": "Weekly grocery shopping",
                        "created_at": "2025-01-15T10:30:00Z",
                        "savings_fund_id_fk": None
                    },
                    {
                        "id_pk": "2",
                        "user_id_fk": "user123",
                        "account_id_fk": "acc789",
                        "category_id_fk": 3,
                        "amount": 19.99,
                        "date": "2025-01-16",
                        "notes": "Coffee with friends",
                        "created_at": "2025-01-16T11:00:00Z",
                        "savings_fund_id_fk": None
                    }
                ],
                "count": 2,
            }
        }
    )


class RefreshTokenResponse(BaseModel):
    """Response schema for token refresh endpoint"""
    data: TokenData = Field(..., description="Token data after refresh")
    user: dict | None = Field(None, description="User information after refresh")
    session: dict | None = Field(None, description="Session information after refresh")
    success: bool = Field(..., description="Indicates if the request was successful")
    message: str = Field(..., description="Response message")


class CategoriesResponse(BaseModel):
    data: list[CategoryData] = Field(..., description="List of category records")
    count: int = Field(..., description="Total number of records returned")
    success: bool = Field(..., description="Indicates if the request was successful")
    message: str = Field(..., description="Response message")

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "data": [
                    {
                        "categories_id_pk": "1",
                        "category_name": "Groceries",
                        "type": CategoryType.EXPENSE,
                        "spending_type": SpendingType.CORE,
                        "is_active": True,
                        "created_at": "2025-01-15T10:30:00Z",
                    }
                ],
                "count": 1,
                "success": True,
                "message": "Categories retrieved successfully"
        }}
    )


class CategorySuccessResponse(BaseModel):
    """Response schema for category create/update/delete operations"""
    success: bool = Field(..., description="Indicates if the operation was successful")
    message: str = Field(..., description="Success/error message")
    data: list[CategoryData] | None = Field(None, description="Category data if applicable")

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "success": True,
                "message": "Category created successfully",
                "data": [
                    {
                        "categories_id_pk": "1",
                        "category_name": "Groceries",
                        "type": "expense",
                        "spending_type": "Necessary",
                        "is_active": True,
                        "created_at": "2025-01-15T10:30:00Z"
                    }
                ]
            }
        }
    )


class AccountsResponse(BaseModel):
    """Response schema for accounts endpoint"""
    data: list[AccountData] = Field(..., description="List of account records")
    count: int = Field(..., description="Total number of records returned")
    success: bool = Field(..., description="Indicates if the request was successful")
    message: str = Field(..., description="Response message")

    model_config = ConfigDict(
        json_encoders={Decimal: float},
        json_schema_extra={
            "example": {
                "data": [
                    {
                        "accounts_id_pk": "acc456",
                        "user_id_fk": "user123",
                        "account_name": "Main Checking Account",
                        "type": "checking",
                        "currency": "USD",
                        "account_group_id_fk": None,
                        "current_balance": 1200.00,
                        "current_balance_base": None,
                        "net_flow_mtd": 150.00,
                        "created_at": "2025-01-15T10:30:00Z"
                    },
                    {
                        "accounts_id_pk": "acc789",
                        "user_id_fk": "user123",
                        "account_name": "Savings Account",
                        "type": "savings",
                        "currency": "USD",
                        "account_group_id_fk": None,
                        "current_balance": 5000.00,
                        "current_balance_base": None,
                        "net_flow_mtd": 0.00,
                        "created_at": "2025-01-16T11:00:00Z"
                    }
                ],
                "count": 2,
            }
        }
    )


class AccountGroupsResponse(BaseModel):
    """Response schema for account groups endpoint"""
    data: list[AccountGroupData] = Field(..., description="List of account group records")
    count: int = Field(..., description="Total number of records returned")
    success: bool = Field(..., description="Indicates if the request was successful")
    message: str = Field(..., description="Response message")

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "data": [
                    {
                        "account_groups_id_pk": "grp123",
                        "user_id_fk": "user123",
                        "group_name": "Revolut",
                        "created_at": "2025-01-15T10:30:00Z"
                    }
                ],
                "count": 1,
                "success": True,
                "message": "Account groups retrieved successfully"
            }
        }
    )


class AccountGroupSuccessResponse(BaseModel):
    """Response schema for account group create/update/delete operations"""
    success: bool = Field(..., description="Indicates if the operation was successful")
    message: str = Field(..., description="Success/error message")
    data: AccountGroupData | None = Field(
        None, description="The created/updated group -- lets the caller grab its id without a refetch"
    )

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "success": True,
                "message": "Account group created successfully",
                "data": {
                    "account_groups_id_pk": "grp123",
                    "user_id_fk": "user123",
                    "group_name": "Revolut",
                    "created_at": "2025-01-15T10:30:00Z"
                }
            }
        }
    )


class SummaryResponse(BaseModel):
    """Response schema for summary endpoint"""
    data: SummaryData = Field(..., description="Financial summary data")
    success: bool = Field(..., description="Indicates if the request was successful")
    message: str = Field(..., description="Response message")

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "data": {
                    "total_income": 5000.00,
                    "total_expense": 3500.00,
                    "total_saving": 1000.00,
                    "total_investment": 500.00,
                    "profit": 1500.00,
                    "net_cash_flow": 0.00,
                    "by_category": {
                        "Salary": 5000.00,
                        "Groceries": -800.00,
                        "Utilities": -300.00
                    }
                },
                "success": True,
                "message": "Financial summary retrieved successfully"
            }
        }
    )


class SpendingForecastResponse(BaseModel):
    """Response schema for the spending forecast; data is null for any month but the current one"""
    data: SpendingForecastData | None = Field(None, description="Spending forecast")
    success: bool = Field(..., description="Indicates if the request was successful")
    message: str = Field(..., description="Success message")


class MonthlyAnalyticsResponse(BaseModel):
    """Response schema for monthly analytics endpoint"""
    data: MonthlyAnalyticsData = Field(..., description="Monthly analytics data")
    success: bool = Field(..., description="Indicates if the request was successful")
    message: str = Field(..., description="Success message")

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "data": {
                    "year": 2025,
                    "month": 1,
                    "month_name": "January",
                    "income": 5000.00,
                    "expenses": 2500.00,
                    "savings": 1000.00,
                    "investments": 500.00,
                    "profit": 2000.00,
                    "cashflow": 1000.00,
                    "daily_spending_heatmap": [
                        {"day": "2025-01-15", "amount": 125.50}
                    ],
                    "category_breakdown": [
                        {"category": "Salary", "total": 5000.00}
                    ],
                    "spending_type_breakdown": [
                        {"type": "Core", "amount": 1250.00}
                    ]
                },
                "success": True,
                "message": "Monthly analytics for January 2025 retrieved successfully"
            }
        }
    )


class YearlyWorthResponse(BaseModel):
    """Response schema for what the user owned over a year"""
    data: YearlyWorthData | None = Field(None, description="Null when nothing was recorded by the end of that year")
    success: bool = Field(..., description="Indicates if the request was successful")
    message: str = Field(..., description="Response message")


class YearlyAnalyticsResponse(BaseModel):
    """Response schema for yearly analytics endpoint"""
    data: YearlyAnalyticsData = Field(..., description="Yearly analytics data")
    success: bool = Field(..., description="Indicates if the request was successful")
    message: str = Field(..., description="Response message")


class EmergencyFundResponse(BaseModel):
    """Response schema for emergency fund analysis endpoint"""
    data: EmergencyFundData = Field(..., description="Emergency fund analysis data")
    success: bool = Field(..., description="Indicates if the request was successful")
    message: str = Field(..., description="Response message")


class HeatmapResponse(BaseModel):
    """Response schema for yearly spending heatmap endpoint"""
    data: list[DailySpendingData] = Field(..., description="Daily spending data for the full year")
    success: bool = Field(..., description="Indicates if the request was successful")
    message: str = Field(..., description="Response message")


class AccountSuccessResponse(BaseModel):
    """Response schema for account creation endpoint"""
    success: bool = Field(..., description="Indicates if the account creation was successful")
    message: str = Field(..., description="Success message for account creation")
    account_id: str | None = Field(None, description="ID of the account just created (POST only)")

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "success": True,
                "message": "Account created successfully"
            }
        }
    )

class LoginResponse(BaseModel):
    """Response schema for login endpoint"""
    access_token: str = Field(..., description="Access token for authenticated requests")
    refresh_token: str = Field(..., description="Refresh token for obtaining new access tokens")
    user_id: str = Field(..., description="ID of the authenticated user")
    data: dict[Any, Any] = Field(..., description="Login response data containing user and session info")

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "access_token": "access_token_value",
                "refresh_token": "refresh_token_value",
                "user_id": "user123",
                "data": {
                    "user": {
                        "id": "user123",
                        "email": "user@example.com"
                    },
                    "session": {
                        "access_token": "access_token_value",
                        "refresh_token": "refresh_token_value"
                    }
                }
            }
        }
    )


class TransactionsResponse(BaseModel):
    """Response schema for transactions list endpoint"""
    data: list[TransactionData] = Field(..., description="List of transaction records")
    count: int = Field(..., description="Total number of records returned")
    success: bool = Field(..., description="Indicates if the request was successful")
    message: str = Field(..., description="Response message")

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "data": [
                    {
                        "id_pk": "1",
                        "user_id_fk": "user123",
                        "account_id_fk": "acc456",
                        "category_id_fk": 2,
                        "amount": 49.99,
                        "date": "2025-01-15",
                        "notes": "Weekly grocery shopping",
                        "created_at": "2025-01-15T10:30:00Z",
                        "savings_fund_id_fk": None
                    }
                ],
                "count": 1,
                "success": True,
                "message": "Transactions retrieved successfully"
            }
        }
    )


class TransactionSuccessResponse(BaseModel):
    """Response schema for transaction create/update/delete operations"""
    success: bool = Field(..., description="Indicates if the operation was successful")
    message: str = Field(..., description="Success/error message")
    data: list[TransactionData] | None = Field(None, description="Transaction data if applicable")

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "success": True,
                "message": "Transaction created successfully",
                "data": [
                    {
                        "id_pk": "1",
                        "user_id_fk": "user123",
                        "account_id_fk": "acc456",
                        "category_id_fk": 2,
                        "amount": 49.99,
                        "date": "2025-01-15",
                        "notes": "Weekly grocery shopping",
                        "created_at": "2025-01-15T10:30:00Z",
                        "savings_fund_id_fk": None
                    }
                ]
            }
        }
    )


class SavingsFundsResponse(BaseModel):
    """Response schema for savings funds list endpoint"""
    data: list[SavingsFundsData] = Field(..., description="List of savings fund records")
    count: int = Field(..., description="Total number of records returned")
    success: bool = Field(..., description="Indicates if the request was successful")
    message: str = Field(..., description="Response message")

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "data": [
                    {
                        "savings_funds_id_pk": "123aaa",
                        "user_id_fk": "456user",
                        "fund_name": "Emergency Fund",
                        "target_amount": 5000,
                        "created_at": "2025-01-15T10:30:00Z"
                    }
                ],
                "count": 1,
                "success": True,
                "message": "Savings funds retrieved successfully"
            }
        }
    )


class SavingsFundSuccessResponse(BaseModel):
    """Response schema for savings fund create/update/delete operations"""
    success: bool = Field(..., description="Indicates if the operation was successful")
    message: str = Field(..., description="Success/error message")
    data: list[SavingsFundsData] | None = Field(None, description="Savings fund data if applicable")

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "success": True,
                "message": "Savings fund created successfully",
                "data": [
                    {
                        "savings_funds_id_pk": "123aaa",
                        "user_id_fk": "456user",
                        "fund_name": "Emergency Fund",
                        "target_amount": 5000,
                        "created_at": "2025-01-15T10:30:00Z"
                    }
                ]
            }
        }
    )


class ProfileResponse(BaseModel):
    """Response schema for profile endpoint"""
    data: ProfileData = Field(..., description="User profile data")
    success: bool = Field(..., description="Indicates if the request was successful")
    message: str = Field(..., description="Response message")

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "data": {
                    "id": "user123",
                    "email": "user@example.com",
                    "role": "authenticated"
                },
                "success": True,
                "message": "Profile retrieved successfully"
            }
        }
    )

# ================================================================================================
#                                      Budget Schemas
# ================================================================================================

class BudgetResponse(BaseModel):
    summary: BudgetSummaryResponse = Field(..., description="Summary of the budget")
    income_rows: list[IncomeRowResponse] = Field(..., description="List of income budget rows")
    expense_rows: list[ExpenseRowResponse] = Field(..., description="List of expense budget rows")
    savings_rows: list[SavingsRowResponse] = Field(..., description="List of savings budget rows")
    investment_rows: list[InvestmentRowResponse] = Field(..., description="List of investment budget rows")
    unplanned_rows: list[UnplannedRowResponse] = Field(
        default_factory=list, description="Categories with activity this month that no plan row covers"
    )
    fixed_rows: list[FixedRowResponse] = Field(
        default_factory=list,
        description="Recurring occurrences in the month (feature flag recurring_matching); their transactions "
                    "are left out of the plan rows' actuals and of unplanned_rows",
    )
    fixed_overrides: list[FixedOverride] = Field(
        default_factory=list, description="One-off amounts saved in this month's budget"
    )
    success: bool = Field(..., description="Indicates if the request was successful")
    message: str = Field(..., description="Response message")


class BudgetSuccessResponse(BaseModel):
    """Response schema for budget create/update/delete operations"""
    success: bool = Field(..., description="Indicates if the operation was successful")
    message: str = Field(..., description="Success/error message")
    
    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "success": True,
                "message": "Budget created successfully"
            }
        }
    )


# ================================================================================================
#                                   Dividend Calculator Schemas
# ================================================================================================


class RecurringResponse(BaseModel):
    """Response schema for recurring templates list endpoint"""
    data: list[RecurringData] = Field(..., description="List of recurring templates")
    count: int = Field(..., description="Total templates returned")
    summary: RecurringSummary = Field(..., description="Monthly/annual totals")
    success: bool = Field(..., description="Indicates if the request was successful")
    message: str = Field(..., description="Response message")


class RecurringSuccessResponse(BaseModel):
    """Response schema for recurring create/update/delete/post operations"""
    success: bool = Field(..., description="Indicates if the operation was successful")
    message: str = Field(..., description="Success/error message")
    data: list[RecurringData] | None = Field(None, description="Template data if applicable")


class RecurringNotificationsResponse(BaseModel):
    """Response schema for the auto-posted / matched notifications feed"""
    data: list[RecurringNotification] = Field(..., description="Unacknowledged auto-posted or matched occurrences, newest first")
    count: int = Field(..., description="Number of notifications")
    suggestions: list[RecurringSuggestion] = Field(
        default_factory=list, description="Occurrences with several plausible transactions, for the user to pick"
    )
    matched_now: int = Field(0, description="Occurrences linked automatically by this request (templates changed)")
    success: bool = Field(..., description="Indicates if the request was successful")
    message: str = Field(..., description="Response message")


class RecurringCandidatesResponse(BaseModel):
    """Transactions that could be a template's current occurrence, best first"""
    data: list[RecurringCandidate] = Field(..., description="Candidates, best first")
    window_start: Date = Field(..., description="First day searched")
    window_end: Date = Field(..., description="Last day searched")
    success: bool = Field(..., description="Indicates if the request was successful")
    message: str = Field(..., description="Response message")


class RecurringLinkResponse(BaseModel):
    """Result of linking a transaction to a template's occurrence"""
    success: bool = Field(..., description="Indicates if the operation was successful")
    message: str = Field(..., description="Success/error message")
    next_date: Date | None = Field(None, description="The template's next occurrence after linking")
    suggested_keyword: str | None = Field(
        None, description="A keyword from the linked transaction's merchant or notes, offered when the template has none"
    )


class NetWorthResponse(BaseModel):
    """Response schema for net-worth timeline endpoint"""
    data: NetWorthTimelineData = Field(..., description="Net-worth timeline data")
    success: bool = Field(..., description="Indicates if the request was successful")
    message: str = Field(..., description="Response message")


class DividendPortfolioResponse(BaseModel):
    """Response schema for the dividend portfolio GET endpoint"""
    data: DividendCalculationResult = Field(..., description="Computed dividend calculation result")
    success: bool = Field(..., description="Indicates if the request was successful")
    message: str = Field(..., description="Response message")

    model_config = ConfigDict(
        json_encoders={Decimal: float}
    )


class DividendPortfolioSuccessResponse(BaseModel):
    """Response schema for dividend portfolio create/update/delete operations"""
    success: bool = Field(..., description="Indicates if the operation was successful")
    message: str = Field(..., description="Success/error message")

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "success": True,
                "message": "Dividend portfolio saved successfully"
            }
        }
    )


class TagsResponse(BaseModel):
    """Response schema for tags list endpoint"""
    data: list[TagData] = Field(..., description="List of tag records")
    count: int = Field(..., description="Total number of records returned")
    success: bool = Field(..., description="Indicates if the request was successful")
    message: str = Field(..., description="Response message")


class TagSuccessResponse(BaseModel):
    """Response schema for tag create/update/delete operations"""
    success: bool = Field(..., description="Indicates if the operation was successful")
    message: str = Field(..., description="Success/error message")
    data: list[TagData] | None = Field(None, description="Tag data if applicable")


class TransactionSummaryResponse(BaseModel):
    """Response schema for transaction summary (filtered total) endpoint"""
    success: bool = Field(..., description="Indicates if the request was successful")
    message: str = Field(..., description="Response message")
    count: int = Field(..., description="Number of matching transactions")
    total_amount: float = Field(..., description="Sum of amounts for matching transactions, converted to base_currency")
    base_currency: str = Field("CZK", description="Currency the total is expressed in")
    day_totals: dict[str, float] | None = Field(
        None, description="With by_day: net per YYYY-MM-DD in base_currency, exclude-type rows left out"
    )


class TransactionYearsResponse(BaseModel):
    """Response schema for the years-with-data endpoint"""
    success: bool = Field(..., description="Indicates if the request was successful")
    message: str = Field(..., description="Response message")
    years: list[int] = Field(..., description="Years from the first to the last transaction (always incl. the current year), newest first")


class DescriptionIndexEntry(BaseModel):
    """
    One merchant from the user's history, or a description from before the merchant field
    (GET /transactions/description-index).
    """
    key: str = Field(..., description="Normalized form the client matches typed text against")
    text: str = Field(..., description="Most used spelling, shown and filled in")
    is_merchant: bool = Field(..., description="Stored as a merchant, not only as a note")
    aliases: list[str] = Field(default_factory=list, description="Other spellings of the merchant")
    count: int = Field(..., description="Transactions with this description")
    last_used: str = Field(..., description="Date of the latest one (YYYY-MM-DD)")
    categories: dict[str, float] = Field(..., description="Category id -> recency-weighted count")
    accounts: dict[str, float] = Field(..., description="Account id -> recency-weighted count")


class MerchantsResponse(BaseModel):
    """GET /merchants/"""
    data: list[MerchantData] = Field(default_factory=list, description="In alphabetical order")
    count: int = Field(..., description="Number of merchants")
    success: bool = Field(..., description="Indicates if the request was successful")
    message: str = Field(..., description="Response message")


class MerchantMonth(BaseModel):
    month: int = Field(..., ge=1, le=12)
    spent: float = Field(..., description="Spent that month, in the display currency")
    received: float = Field(..., description="Received that month")
    invested: float = Field(..., description="Put into investing or saving that month")


class MerchantKindFigures(BaseModel):
    """One kind of money (spent, received or invested) at one merchant, for the page's year."""
    total: float
    share: float | None = Field(None, description="Percent of all money of this kind in the year, 0-100")
    count: int = Field(..., description="Purchases, payments or transfers; refunds and withdrawals are not counted")
    per_month: float
    average: float | None
    average_last_year: float | None


class MerchantLatest(BaseModel):
    kind: str = Field(..., description="spent, received or invested")
    transaction: TransactionData


class MerchantDetailData(BaseModel):
    """
    One merchant's page. Amounts are the user's own part (counted_amount) in base_currency; refunds
    lower what was spent. `year` is the current year, or the last one with activity. A kind the
    merchant has no transactions of in the year is null.
    """
    name: str
    year: int
    usual_category: str | None = Field(None, description="Category most purchases are filed under")
    spent: MerchantKindFigures | None
    received: MerchantKindFigures | None
    invested: MerchantKindFigures | None
    net: float | None = Field(None, description="Received minus spent; only when the merchant has both")
    months: list[MerchantMonth] = Field(..., description="January to the current month (December for a past year)")
    latest: list[MerchantLatest] = Field(..., description="The latest transactions of any kind, newest first")
    aliases: list[str]


class MerchantDetailResponse(BaseModel):
    """GET /merchants/detail"""
    data: MerchantDetailData
    base_currency: str
    success: bool = Field(..., description="Indicates if the request was successful")
    message: str = Field(..., description="Response message")


class RenameMerchantResponse(BaseModel):
    """POST /merchants/rename"""
    name: str = Field(..., description="The name the transactions have now")
    merged: bool = Field(..., description="The new name already belonged to another merchant")
    success: bool = Field(..., description="Indicates if the request was successful")
    message: str = Field(..., description="Response message")


class NoteSuggestionsResponse(BaseModel):
    """GET /merchants/old-notes"""
    data: list[NoteSuggestionData] = Field(default_factory=list, description="Notes with a suggested merchant first")
    count: int = Field(..., description="Number of distinct notes")
    success: bool = Field(..., description="Indicates if the request was successful")
    message: str = Field(..., description="Response message")


class SortNotesResponse(BaseModel):
    """POST /merchants/old-notes"""
    transactions_changed: int
    success: bool = Field(..., description="Indicates if the request was successful")
    message: str = Field(..., description="Response message")


class DescriptionIndexResponse(BaseModel):
    """Response schema for GET /transactions/description-index"""
    success: bool = Field(..., description="Indicates if the request was successful")
    message: str = Field(..., description="Response message")
    data: list[DescriptionIndexEntry] = Field(default_factory=list, description="Most used first")


class FeatureFlagsResponse(BaseModel):
    """Response schema for the feature flags endpoint"""
    data: list[FeatureFlagData] = Field(..., description="Every active feature, with this user's state")
    count: int = Field(..., description="Total number of records returned")
    success: bool = Field(..., description="Indicates if the request was successful")
    message: str = Field(..., description="Response message")


class ExtractionResponse(BaseModel):
    """Response schema for the screenshot extraction endpoint"""
    success: bool = Field(..., description="Indicates if the extraction succeeded")
    message: str = Field(..., description="Response message")
    data: ExtractionData | None = Field(None, description="Extracted drafts and provenance")


class T212ConnectionResponse(BaseModel):
    """Response schema for GET /trading212/connection"""
    data: T212ConnectionData = Field(..., description="Connection state; never includes the key/secret")
    success: bool = Field(..., description="Indicates if the request was successful")
    message: str = Field(..., description="Response message")


class T212ConnectionSuccessResponse(BaseModel):
    """Response schema for POST/DELETE /trading212/connection and POST /trading212/sync"""
    success: bool = Field(..., description="Indicates if the operation was successful")
    message: str = Field(..., description="Success/error message")
    data: T212ConnectionData | None = Field(None, description="Resulting connection state, if applicable")


class IndexHistoryResponse(BaseModel):
    """Response schema for GET /investments/index-history"""
    data: IndexHistoryData = Field(..., description="Past index levels and crashes")
    success: bool = Field(..., description="Indicates if the request was successful")
    message: str = Field(..., description="Response message")


class TaxOverviewResponse(BaseModel):
    """Response schema for GET /investments/tax/overview"""
    data: TaxOverviewData = Field(..., description="Sales, limit and purchases for the Czech tax rules")
    success: bool = Field(..., description="Indicates if the request was successful")
    message: str = Field(..., description="Response message")


class TaxUploadResponse(BaseModel):
    """Response schema for POST /investments/tax/orders/upload"""
    data: TaxUploadData = Field(..., description="How many orders were found and added")
    success: bool = Field(..., description="Indicates if the request was successful")
    message: str = Field(..., description="Response message")


class StatementPreviewResponse(BaseModel):
    """Response schema for POST /statement-import/preview"""
    success: bool = Field(..., description="Indicates if the request was successful")
    message: str = Field(..., description="Response message")
    data: StatementPreviewData = Field(..., description="Parsed drafts, or the mapping state")


class StatementCommitResponse(BaseModel):
    """Response schema for POST /statement-import/commit"""
    success: bool = Field(..., description="Indicates if the import was saved")
    message: str = Field(..., description="Response message")
    data: StatementCommitData = Field(..., description="The batch and how many rows were written")


class ImportBatchesResponse(BaseModel):
    """Response schema for GET /statement-import/batches"""
    success: bool = Field(..., description="Indicates if the request was successful")
    message: str = Field(..., description="Response message")
    data: list[ImportBatchData] = Field(default_factory=list, description="Past imports, newest first")


class ImportBatchDeleteData(BaseModel):
    transactions_deleted: int = Field(..., description="Transactions removed with the batch")


class ImportBatchDeleteResponse(BaseModel):
    """Response schema for DELETE /statement-import/batches/{id}"""
    success: bool = Field(..., description="Indicates if the undo succeeded")
    message: str = Field(..., description="Response message")
    data: ImportBatchDeleteData = Field(..., description="What was removed")


class OAuthAuthorizationResponse(BaseModel):
    """
    A pending OAuth authorization request, for the consent page.

    If the user already approved this client, Supabase skips the question: only `redirect_url`
    is set and the page should go there straight away. Otherwise the client fields describe
    who is asking, for the user to approve or deny.
    """
    redirect_url: str | None = Field(default=None, description="Set when no consent is needed: go here now")
    authorization_id: str | None = Field(default=None, description="Id to approve or deny")
    client_name: str | None = Field(default=None, description="Name the client registered with, e.g. 'Claude'")
    client_uri: str | None = Field(default=None, description="Client's homepage, as it registered it")
    client_logo_uri: str | None = Field(default=None, description="Client's logo, as it registered it")
    redirect_uri: str | None = Field(default=None, description="Where the user is sent back to after deciding")
    scopes: list[str] = Field(default_factory=list, description="Requested scopes")


class OAuthConsentResponse(BaseModel):
    """Where to send the user after they approved or denied (back to the client app)."""
    redirect_url: str = Field(..., description="Client callback URL carrying the code or the error")
