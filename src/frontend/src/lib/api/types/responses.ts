import type { FixedOverride } from './requests';
/**
 * API Response Types
 * Wrapper interfaces for API responses.
 * These match the response schemas defined in backend/schemas/responses.py
 */

import type {
    User,
    ProfileData,
    Transaction,
    Category,
    Account,
    AccountGroup,
    SavingsFund,
    SummaryData,
    MonthlyAnalytics,
    SpendingForecastData,
    YearlyAnalyticsData,
    YearlyWorthData,
    EmergencyFundData,
    DailySpendingData,
    DividendCalculationResult,
    FeatureFlag,
    ExtractionData,
    Recurring,
    RecurringCandidate,
    RecurringNotification,
    RecurringSuggestion,
    RecurringSummary,
    NetWorthTimeline,
    T212Connection,
    StatementPreviewData,
    StatementCommitData,
    ImportBatchData,
} from './base';

// ================================================================================================
//                                   Generic Response
// ================================================================================================

/**
 * Generic API response wrapper used internally
 */
export interface ApiResponse<T> {
    data: T;
    status: number;
}

// ================================================================================================
//                                   Authentication Responses
// ================================================================================================

/**
 * Authentication response (login/register)
 */
export interface AuthResponse {
    access_token: string;
    refresh_token: string;
    user_id: string;
    data: {
        user: User;
        session: {
            access_token: string;
            refresh_token: string;
        };
    };
}

/**
 * Token refresh response
 */
export interface RefreshResponse {
    data: {
        access_token: string;
        refresh_token: string;
        user_id: string;
    };
    user: {
        id: string;
    };
    session: {
        access_token: string;
        refresh_token: string;
    };
    success: boolean;
    message: string;
}

/**
 * Profile response
 */
export interface ProfileResponse {
    data: ProfileData;
    success: boolean;
    message: string;
}

export interface MessageResponse {
    success: boolean;
    message: string;
}

// ================================================================================================
//                                   Transaction Responses
// ================================================================================================

/**
 * Transactions list response with pagination
 */
export interface TransactionsResponse {
    data: Transaction[];
    count: number;
    success: boolean;
    message: string;
}

/**
 * Single transaction response
 */
export interface TransactionResponse {
    data: Transaction;
    success: boolean;
    message: string;
}

// ================================================================================================
//                                   Category Responses
// ================================================================================================

/**
 * Categories list response
 */
export interface CategoriesResponse {
    data: Category[];
    success: boolean;
    message: string;
}

/**
 * Category success response (create/update/delete)
 */
export interface CategorySuccessResponse {
    data: Category[] | null;
    success: boolean;
    message: string;
}

// ================================================================================================
//                                   Account Responses
// ================================================================================================

/**
 * Accounts list response
 */
export interface AccountsResponse {
    data: Account[];
    success: boolean;
    message: string;
}

/**
 * Single account response
 */
export interface AccountResponse {
    data: Account;
    success: boolean;
    message: string;
}

/**
 * Account groups list response
 */
export interface AccountGroupsResponse {
    data: AccountGroup[];
    count: number;
    success: boolean;
    message: string;
}

/**
 * Account group create/update/delete response -- data is the created/updated group,
 * letting the caller use its id without a refetch (e.g. assigning a freshly created
 * group to the account being saved in the same submit).
 */
export interface AccountGroupSuccessResponse {
    success: boolean;
    message: string;
    data?: AccountGroup | null;
}

// ================================================================================================
//                                   Savings Fund Responses
// ================================================================================================

/**
 * Savings funds list response
 */
export interface SavingsFundsResponse {
    data: SavingsFund[];
    success: boolean;
    message: string;
}

/**
 * Single savings fund response
 */
export interface SavingsFundResponse {
    data: SavingsFund;
    success: boolean;
    message: string;
}

// ================================================================================================
//                                   Analytics Responses
// ================================================================================================

/**
 * Dashboard summary response
 */
export interface SummaryResponse {
    data: SummaryData;
    success: boolean;
    message: string;
}

/**
 * Monthly analytics response
 */
export interface MonthlyAnalyticsResponse {
    data: MonthlyAnalytics;
    success: boolean;
    message: string;
}

/**
 * Spending forecast response; data is null for any month but the current one
 */
export interface SpendingForecastResponse {
    data: SpendingForecastData | null;
    success: boolean;
    message: string;
}

/**
 * Yearly analytics response
 */
export interface YearlyAnalyticsResponse {
    data: YearlyAnalyticsData;
    success: boolean;
    message: string;
}

/**
 * Emergency fund analysis response
 */
export interface EmergencyFundResponse {
    data: EmergencyFundData;
    success: boolean;
    message: string;
}

/** What the user owned through a year; data is null when nothing was recorded by its end */
export interface YearlyWorthResponse {
    data: YearlyWorthData | null;
    success: boolean;
    message: string;
}

/**
 * Yearly spending heatmap response
 */
export interface HeatmapResponse {
    data: DailySpendingData[];
    success: boolean;
    message: string;
}

// ================================================================================================
//                                   Budget Responses
// ================================================================================================

export interface BudgetRowResponse {
    name: string;
    amount: number;
    actual_amount: number | null;
    difference_pct: number | null;
    category_ids?: number[];
    tags?: number[];
    fund_ids?: string[];
    include_in_total: boolean;
}

export type IncomeRowResponse = BudgetRowResponse;
export type ExpenseRowResponse = BudgetRowResponse;
export type SavingsRowResponse = BudgetRowResponse;
export type InvestmentRowResponse = BudgetRowResponse;

export interface BudgetSummaryResponse {
    total_income: number;
    total_expense: number;
    total_savings: number;
    total_investments: number;
    remaining_budget: number;
    /** Real totals for the whole month by category type, planned or not. */
    actual_income?: number | null;
    actual_expense?: number | null;
    actual_savings?: number | null;
    actual_investments?: number | null;
    /** Withdrawn from savings funds; kept out of actual_income. */
    actual_from_funds?: number | null;
    actual_remaining?: number | null;
}

/** A category with activity this month that no plan row covers ("Not in plan"). */
export interface UnplannedRowResponse {
    category_id: number;
    name: string;
    group: 'income' | 'expense' | 'saving' | 'investment';
    /** Signed like a plan row's actual: spending is positive. */
    actual_amount: number;
    transaction_count: number;
}

/** One recurring occurrence in the budget's month ("Fixed (from Recurring)"). */
export interface FixedRowResponse {
    recurring_id: string;
    name: string;
    group: 'income' | 'expense' | 'saving' | 'investment';
    occurrence_date: string;
    /** Positive, in base currency. */
    planned_amount: number;
    actual_amount: number | null;
    /** done: linked to a transaction; due: its date or window has passed; upcoming: still ahead. */
    status: 'done' | 'due' | 'upcoming';
    approximate: boolean;
    /** The template's amount, only when a one-off amount replaces it in planned_amount. */
    usual_amount?: number | null;
}

export interface BudgetResponse {
    summary: BudgetSummaryResponse;
    income_rows: IncomeRowResponse[];
    expense_rows: ExpenseRowResponse[];
    savings_rows: SavingsRowResponse[];
    investment_rows: InvestmentRowResponse[];
    unplanned_rows?: UnplannedRowResponse[];
    /** With recurring matching on; their transactions are left out of the rows' actuals. */
    fixed_rows?: FixedRowResponse[];
    fixed_overrides?: FixedOverride[];
    success: boolean;
    message: string;
}
/**
 * Budget success response (create/update/delete)
 */
export interface BudgetSuccessResponse {
    success: boolean;
    message: string;
}

// ================================================================================================
//                                   Recurring Responses
// ================================================================================================

export interface RecurringResponse {
    data: Recurring[];
    count: number;
    summary: RecurringSummary;
    success: boolean;
    message: string;
}

export interface RecurringNotificationsResponse {
    data: RecurringNotification[];
    count: number;
    /** Occurrences matching couldn't decide on (feature flag recurring_matching). */
    suggestions?: RecurringSuggestion[];
    /** Occurrences linked automatically by this request: templates' next_date changed. */
    matched_now?: number;
    success: boolean;
    message: string;
}

export interface RecurringCandidatesResponse {
    data: RecurringCandidate[];
    window_start: string;
    window_end: string;
    success: boolean;
    message: string;
}

export interface RecurringLinkResponse {
    success: boolean;
    message: string;
    next_date: string | null;
    suggested_keyword: string | null;
}

export interface RecurringSuccessResponse {
    success: boolean;
    message: string;
    data?: Recurring[];
}

// ================================================================================================
//                                   Net Worth Responses
// ================================================================================================

export interface NetWorthResponse {
    data: NetWorthTimeline;
    success: boolean;
    message: string;
}

// ================================================================================================
//                                   Health Check Response
// ================================================================================================

/**
 * Health check response
 */
export interface HealthResponse {
    status: string;
    message?: string;
}

// ================================================================================================
//                                   Dividend Calculator Responses
// ================================================================================================

/**
 * Dividend portfolio GET response
 */
export interface DividendPortfolioResponse {
    data: DividendCalculationResult;
    success: boolean;
    message: string;
}

/**
 * Dividend portfolio create/update/delete response
 */
export interface DividendPortfolioSuccessResponse {
    success: boolean;
    message: string;
}

// ================================================================================================
//                                   Feature Flags
// ================================================================================================

/**
 * Every active feature, with the calling user's enabled state.
 * Features with no row for the user are reported disabled rather than omitted.
 */
/**
 * Years the user has transactions in, newest first (always includes the current year).
 */
export interface TransactionYearsResponse {
    success: boolean;
    message: string;
    years: number[];
}

export interface FeatureFlagsResponse {
    data: FeatureFlag[];
    count: number;
    success: boolean;
    message: string;
}

// ================================================================================================
//                                   Screenshot Import
// ================================================================================================

/**
 * Screenshot extraction response
 */
export interface ExtractionResponse {
    success: boolean;
    message: string;
    data: ExtractionData | null;
}

// ================================================================================================
//                                   Trading212 Integration
// ================================================================================================

export interface T212ConnectionResponse {
    data: T212Connection;
    success: boolean;
    message: string;
}

/** POST/DELETE /trading212/connection and POST /trading212/sync. */
export interface T212ConnectionSuccessResponse {
    success: boolean;
    message: string;
    data: T212Connection | null;
}

// ================================================================================================
//                                   Statement Import
// ================================================================================================

export interface StatementPreviewResponse {
    success: boolean;
    message: string;
    data: StatementPreviewData;
}

export interface StatementCommitResponse {
    success: boolean;
    message: string;
    data: StatementCommitData;
}

export interface ImportBatchesResponse {
    success: boolean;
    message: string;
    data: ImportBatchData[];
}

export interface ImportBatchDeleteResponse {
    success: boolean;
    message: string;
    data: { transactions_deleted: number };
}

/**
 * A pending OAuth authorization (an app such as Claude asking to connect), for /oauth/consent.
 * Mirrors backend `OAuthAuthorizationResponse`. When the user already approved this app, only
 * `redirect_url` is set: go there without asking.
 */
export interface OAuthAuthorizationResponse {
    redirect_url: string | null;
    authorization_id: string | null;
    client_name: string | null;
    client_uri: string | null;
    client_logo_uri: string | null;
    redirect_uri: string | null;
    scopes: string[];
}

/** Where to send the user after approving or denying. Mirrors backend `OAuthConsentResponse`. */
export interface OAuthConsentResponse {
    redirect_url: string;
}
