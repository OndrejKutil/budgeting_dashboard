/**
 * Base Data Types
 * Core interfaces that represent backend data models.
 * These match the schemas defined in backend/schemas/base.py
 */

// ================================================================================================
//                                   Authentication Types
// ================================================================================================

/**
 * User data from Supabase Auth
 */
export interface User {
    id: string;
    email: string;
    role?: string;
    aud?: string;
    email_confirmed_at?: string;
    created_at?: string;
    updated_at?: string;
}

/**
 * Identity provider data for user authentication
 */
export interface IdentityData {
    id: string | null;
    identity_id: string | null;
    user_id: string | null;
    provider: string | null;
    identity_data: Record<string, unknown> | null;
    created_at: string | null;
    last_sign_in_at: string | null;
    updated_at: string | null;
}

/**
 * User profile data from Supabase Auth
 */
export interface ProfileData {
    id: string | null;
    aud: string | null;
    role: string | null;
    is_anonymous: boolean;
    email: string | null;
    email_confirmed_at: string | null;
    email_change_sent_at: string | null;
    new_email: string | null;
    phone: string | null;
    phone_confirmed_at: string | null;
    new_phone: string | null;
    created_at: string | null;
    updated_at: string | null;
    last_sign_in_at: string | null;
    confirmed_at: string | null;
    confirmation_sent_at: string | null;
    recovery_sent_at: string | null;
    invited_at: string | null;
    app_metadata: Record<string, unknown> | null;
    user_metadata: {
        full_name?: string;
        avatar_url?: string;
        currency?: string;
        locale?: string;
        [key: string]: unknown;
    } | null;
    identities: IdentityData[] | null;
    factors: Record<string, unknown>[] | null;
    action_link: string | null;
}

// ================================================================================================
//                                   Transaction Types
// ================================================================================================

/**
 * Transaction tag
 * Matches backend TagData schema
 */
export interface Tag {
    tags_id_pk: number;
    tag_name: string;
    /** Only the tag list fills it. */
    transaction_count?: number | null;
}

/** What one person owes the user for one transaction. */
export interface SharedPart {
    person_id: string;
    person_name: string;
    amount: number;
    /** What of it isn't paid back yet. */
    open_amount: number;
}

/**
 * Individual transaction record
 * Matches backend TransactionData schema
 */
export interface Transaction {
    id_pk: string;
    user_id_fk: string | null;
    account_id_fk: string;
    category_id_fk: number;
    amount: number;
    date: string;
    notes: string | null;
    created_at: string | null;
    savings_fund_id_fk: string | null;
    import_batch_id_fk?: string | null;
    tags?: Tag[];
    /** Who was paid, apart from the note. */
    merchant?: string | null;
    /** On a fund withdrawal: the purchase it paid for. */
    linked_transaction_id_fk?: string | null;
    /** On a fund withdrawal: the merchant (or note) of the purchase it paid for. */
    linked_purchase?: string | null;
    /** On a purchase: the fund whose withdrawal paid for it. */
    paid_from_fund_id?: string | null;
    /** The user's own part (amount without what others owe or paid back). */
    counted_amount?: number | null;
    shared_parts?: SharedPart[] | null;
    /** Marked by the user: counts in totals, left out of averages, rates and comparisons. */
    is_one_off?: boolean;
}

// ================================================================================================
//                                   Category Types
// ================================================================================================

/**
 * Category type enum values
 */
export type CategoryType = 'expense' | 'income' | 'transfer' | 'saving' | 'investment' | 'exclude';

/**
 * Spending type enum values for expense categorization
 */
export type SpendingType = 'Core' | 'Necessary' | 'Fun' | 'Future' | 'Income';

/**
 * Category data
 * Matches backend CategoryData schema
 */
export interface Category {
    categories_id_pk: number;
    category_name: string;
    type: CategoryType;
    is_active: boolean | null;
    spending_type: SpendingType | null;
    /** Lucide icon name; null = chosen from the name (lib/category-icons). */
    icon?: string | null;
    created_at: string | null;
}

/**
 * Category insight for analytics
 */
export interface CategoryInsight {
    name: string;
    /** Category id, for linking to its transactions; null if unknown. */
    category_id: number | null;
    total: number;
    share_of_total: number;
}

/**
 * Category breakdown for charts
 */
export interface CategoryBreakdownData {
    category: string;
    total: number;
}

// ================================================================================================
//                                   Account Types
// ================================================================================================

/**
 * Account data
 * Matches backend AccountData schema
 */
export interface Account {
    accounts_id_pk: string;
    user_id_fk: string | null;
    account_name: string;
    type: string;
    currency: string | null;
    account_is_active?: boolean;
    account_group_id_fk: string | null;
    current_balance: number | null;
    current_balance_base?: number | null;
    net_flow_mtd: number | null;
    net_flow_mtd_base?: number | null;
    history_30d?: { date: string; balance: number }[];
    created_at: string | null;
}

/**
 * Account group -- a user-defined label tying together several accounts
 * (e.g. one bank account held in multiple currencies).
 * Matches backend AccountGroupData schema
 */
export interface AccountGroup {
    account_groups_id_pk: string;
    user_id_fk: string | null;
    group_name: string;
    created_at: string | null;
}

// ================================================================================================
//                                   Savings Fund Types
// ================================================================================================

/**
 * Savings fund data
 * Matches backend SavingsFundsData schema
 */
export interface SavingsFund {
    savings_funds_id_pk: string;
    user_id_fk: string;
    fund_name: string;
    target_amount: number;
    fund_is_active?: boolean;
    current_amount?: number;
    net_flow_30d?: number;
    created_at: string | null;
}

// ================================================================================================
//                                   Summary/Dashboard Types
// ================================================================================================

/**
 * Period comparison metrics for dashboard
 * Matches backend PeriodComparison schema
 */
export interface PeriodComparison {
    income_delta: number;
    income_delta_pct: number;
    expense_delta: number;
    expense_delta_pct: number;
    saving_delta_pct: number;
    investment_delta_pct: number;
    profit_delta_pct: number;
    cashflow_delta_pct: number;
}

/**
 * Average monthly totals over the (up to) six months before the requested month.
 * Matches backend SixMonthAverage schema
 */
export interface SixMonthAverage {
    months_counted: number;
    income: number;
    expense: number;
    saving: number;
    investment: number;
    profit: number;
    net_cash_flow: number;
}

/**
 * Dashboard summary data
 * Matches backend SummaryData schema
 */
export interface SummaryData {
    total_income: number;
    total_expense: number;
    total_saving: number;
    total_investment: number;
    profit: number;
    net_cash_flow: number;
    comparison: PeriodComparison;
    savings_rate: number;
    investment_rate: number;
    /** All expense categories of the period, largest first. */
    expense_categories: CategoryInsight[];
    /** Cumulative expenses by day of month (index 0 = day 1); ends today for the current month. */
    daily_cumulative_expense: number[];
    /** Average cumulative expenses over the previous six months, one value per day of the month. Empty without history. */
    average_daily_cumulative_expense: number[];
    /** Null without history. One-offs are left out. */
    six_month_average: SixMonthAverage | null;
    /** The totals without one-offs, for comparing with the average; null when there are none. */
    without_one_offs: TotalsWithoutOneOffs | null;
}

/** A period's totals without the transactions marked as one-offs. */
export interface TotalsWithoutOneOffs {
    income: number;
    expense: number;
    saving: number;
    investment: number;
    profit: number;
    net_cash_flow: number;
}

// ================================================================================================
//                                   Monthly Analytics Types
// ================================================================================================

/**
 * Daily spending data for heatmap
 */
export interface DailySpendingData {
    day: string;
    amount: number;
}

/**
 * Spending type breakdown data
 */
export interface SpendingTypeBreakdownData {
    type: string;
    amount: number;
}

/**
 * Run rate forecast data
 */
export interface RunRateForecast {
    average_daily_spend: number;
    projected_month_end_expenses: number;
    days_elapsed: number;
    days_remaining: number;
}

/**
 * Expected spending of one expense category at the end of the month. `kind`: nothing more to
 * come, a known amount still to come, an estimate with a range, or (too little history) the
 * plain average.
 */
export interface ForecastCategory {
    category: string;
    spent: number;
    expected: number;
    low: number;
    high: number;
    usual: number;
    kind: 'done' | 'fixed' | 'range' | 'average';
}

/**
 * Expected spending by the end of the month. The daily series are running totals: spent for days
 * 1..today, expected/low/high from today to the last day, usual for every day.
 */
export interface SpendingForecast {
    spent: number;
    expected: number;
    low: number;
    high: number;
    usual: number;
    daily_spent: number[];
    daily_expected: number[];
    daily_low: number[];
    daily_high: number[];
    daily_usual: number[];
    categories: ForecastCategory[];
}

/**
 * Average misses of past months' totals when forecasting on this day of the month
 */
export interface ForecastBacktestDay {
    day: number;
    miss: number;
    average_miss: number;
    run_rate_miss: number;
    in_range: number;
}

/**
 * Spending forecast for the current month. `forecast` is null when it would not have beaten the
 * plain average on the user's own past months.
 */
export interface SpendingForecastData {
    year: number;
    month: number;
    day: number;
    beats_average: boolean;
    backtest: { months: number; days: ForecastBacktestDay[] };
    forecast: SpendingForecast | null;
}

/**
 * Weekday vs weekend spending split
 */
export interface DaySplit {
    average_weekday_spend: number;
    average_weekend_spend: number;
}

/**
 * Category concentration insights
 */
export interface CategoryConcentration {
    top_3_share_pct: number;
    top_3_categories: CategoryBreakdownData[];
}

/**
 * Monthly period comparison
 * Matches backend MonthlyPeriodComparison schema
 */
export interface MonthlyPeriodComparison {
    income_delta: number;
    income_delta_pct: number;
    expenses_delta: number;
    expenses_delta_pct: number;
    savings_delta: number;
    savings_delta_pct: number;
    investments_delta: number;
    investments_delta_pct: number;
    profit_delta: number;
    profit_delta_pct: number;
    cashflow_delta: number;
    cashflow_delta_pct: number;
}

/**
 * Average monthly totals over the (up to) six months before the requested month
 * Matches backend MonthlySixMonthAverage schema
 */
export interface MonthlySixMonthAverage {
    months_counted: number;
    income: number;
    expenses: number;
    savings: number;
    investments: number;
    profit: number;
    cashflow: number;
    /** Percent of income; null when none of the counted months had income */
    savings_rate: number | null;
}

/**
 * Monthly analytics data
 * Matches backend MonthlyAnalyticsData schema
 */
export interface MonthlyAnalytics {
    year: number;
    month: number;
    month_name: string;
    income: number;
    expenses: number;
    savings: number;
    investments: number;
    profit: number;
    cashflow: number;
    savings_rate: number;
    investment_rate: number;
    run_rate: RunRateForecast;
    day_split: DaySplit;
    category_concentration: CategoryConcentration;
    comparison: MonthlyPeriodComparison;
    /** One-offs are left out. */
    six_month_average: MonthlySixMonthAverage | null;
    /** The totals without one-offs, for comparing with the average; null when there are none. */
    without_one_offs: TotalsWithoutOneOffs | null;
    daily_spending_heatmap: DailySpendingData[];
    income_breakdown: CategoryBreakdownData[];
    expenses_breakdown: CategoryBreakdownData[];
    saving_breakdown: CategoryBreakdownData[];
    investment_breakdown: CategoryBreakdownData[];
    spending_type_breakdown: SpendingTypeBreakdownData[];
}

// ================================================================================================
//                                   Yearly Analytics Types
// ================================================================================================

/**
 * Month metric for highlights
 */
export interface MonthMetric {
    month: string;
    value: number;
}

/**
 * Yearly highlights data
 */
export interface YearlyHighlights {
    highest_cashflow_month: MonthMetric;
    highest_expense_month: MonthMetric;
    highest_savings_rate_month: MonthMetric;
    most_saved_month: MonthMetric;
}

/** One yearly figure against the same part of the year before. */
export interface YearlyChange {
    previous: number;
    change: number;
    /** Null when the figure before was zero or negative. */
    change_pct: number | null;
}

/** The year against the same days of the year before (both up to today for the current year). */
export interface YearlyComparison {
    year: number;
    /** Last day compared, in the year before; it starts on January 1. */
    until: string;
    income: YearlyChange;
    expense: YearlyChange;
    saving: YearlyChange;
    investment: YearlyChange;
    profit: YearlyChange;
    net_cash_flow: YearlyChange;
}

/** What one expense category cost this year and in the same part of the year before. */
export interface YearlyCategory {
    category_id: number | null;
    name: string;
    total: number;
    /** Null when the years can't be compared. */
    previous: number | null;
}

export interface YearlyTag {
    tag_id: number;
    name: string;
    total: number;
    count: number;
}

export interface YearlyMerchant {
    name: string;
    total: number;
    count: number;
}

/**
 * What the user owned on each day of a year. The first day is December 31 of the year before,
 * or the day of the first transaction when that is later.
 */
export interface YearlyWorthData {
    year: number;
    currency: string;
    dates: string[];
    /** All accounts together, savings funds included. */
    cash: number[];
    /** Null before the first known value. */
    investments: (number | null)[];
    /** The first day covers everything, so last minus first is the change over the year. */
    starts_known: boolean;
    has_investments: boolean;
    /** Signed: a positive amount is money in. */
    largest_one_off: { label: string; amount: number; date: string } | null;
}

/**
 * Single trend direction metric
 */
export interface TrendDirectionItem {
    direction: 'growing' | 'stable' | 'declining';
    avg_monthly_change_pct: number;
}

/**
 * Trend direction metrics
 */
export interface TrendDirectionMetrics {
    income_trend: TrendDirectionItem;
    savings_rate_trend: TrendDirectionItem;
    core_expense_trend: TrendDirectionItem;
}

/**
 * Yearly spending balance breakdown
 */
export interface YearlySpendingBalance {
    core_share_pct: number;
    necessary_share_pct: number;
    fun_share_pct: number;
    future_share_pct: number;
}

/**
 * Yearly analytics data
 * Matches backend YearlyAnalyticsData schema
 */
export interface YearlyAnalyticsData {
    year: number;
    total_income: number;
    total_expense: number;
    total_saving: number;
    total_investment: number;
    total_core_expense: number;
    total_necessary_expense: number;
    total_fun_expense: number;
    total_future_expense: number;
    profit: number;
    net_cash_flow: number;
    savings_rate: number;
    investment_rate: number;
    highlights: YearlyHighlights;
    trend_directions: TrendDirectionMetrics;
    spending_balance: YearlySpendingBalance;
    /** Whether one-offs count in the figures here. */
    includes_one_offs: boolean;
    one_off_count: number;
    /** Null when the year before wasn't recorded from its start. */
    comparison: YearlyComparison | null;
    /** Expense categories of either year, the largest first. */
    categories: YearlyCategory[];
    /** Spending by tag, the largest first. */
    tags: YearlyTag[];
    top_merchants: YearlyMerchant[];
    months: string[];
    monthly_income: number[];
    monthly_expense: number[];
    monthly_saving: number[];
    monthly_investment: number[];
    monthly_core_expense: number[];
    monthly_necessary_expense: number[];
    monthly_fun_expense: number[];
    monthly_future_expense: number[];
    monthly_savings_rate: number[];
    monthly_investment_rate: number[];
    by_category: Record<string, number>;
    core_categories: Record<string, number>;
    income_by_category: Record<string, number>;
    expense_by_category: Record<string, number>;
    saving_by_category: Record<string, number>;
    investment_by_category: Record<string, number>;
}

// ================================================================================================
//                                   Emergency Fund Types
// ================================================================================================

/**
 * Emergency fund analysis data
 * Matches backend EmergencyFundData schema
 */
export interface EmergencyFundData {
    year: number;

    // Core Expenses
    average_monthly_core_expenses: number;
    total_core_expenses: number;
    three_month_core_target: number;
    six_month_core_target: number;
    core_category_breakdown: Record<string, number>;

    // Core + Necessary Expenses
    average_monthly_core_necessary: number;
    total_core_necessary: number;
    three_month_core_necessary_target: number;
    six_month_core_necessary_target: number;

    // All Expenses (excluding Future)
    average_monthly_all_expenses: number;
    total_all_expenses: number;
    three_month_all_target: number;
    six_month_all_target: number;

    // Current State
    current_savings_amount: number;
    months_analyzed: number;
}

// ================================================================================================
//                                   Recurring Transaction Types
// ================================================================================================

export type RecurringCadence = 'weekly' | 'biweekly' | 'monthly' | 'quarterly' | 'yearly';

export interface Recurring {
    recurring_id_pk: string;
    user_id_fk: string | null;
    account_id_fk: string;
    category_id_fk: number;
    savings_fund_id_fk: string | null;
    amount: number;
    cadence: RecurringCadence;
    next_date: string;
    notes: string | null;
    is_active: boolean | null;
    /** Posted automatically by the daily job when due (see fct_recurring_postings). */
    auto_post: boolean;
    /** 'approximate': the amount is an estimate; the template is matched, never posted. Absent before the migration. */
    amount_mode?: RecurringAmountMode;
    /** 'window': next_date ± date_window_days; 'month': any day of next_date's month. */
    date_mode?: RecurringDateMode;
    date_window_days?: number | null;
    /** Text looked for in a transaction's notes when matching. */
    match_keyword?: string | null;
    created_at: string | null;
    updated_at: string | null;
}

export type RecurringAmountMode = 'exact' | 'approximate';
export type RecurringDateMode = 'exact' | 'window' | 'month';

/** An occurrence the daily job posted, or matching linked to a transaction, not yet dismissed. */
export interface RecurringNotification {
    posting_id: string;
    recurring_id: string;
    transaction_id: string;
    occurrence_date: string;
    posted_at: string;
    /** The posted transaction as it is now, tags included (same shape as a transactions-list row). */
    transaction: Transaction;
    /** 'auto': posted by the daily job; 'matched': an existing transaction linked. */
    source?: 'auto' | 'manual' | 'matched';
    template_name?: string | null;
}

/** A transaction that could be a template's occurrence, with what it matched on. */
export interface RecurringCandidate {
    transaction: Transaction;
    score: number;
    category_match: boolean;
    keyword_match: boolean;
    amount_match: boolean;
    account_match: boolean;
}

/** An occurrence with several plausible transactions: the user picks one. */
export interface RecurringSuggestion {
    recurring_id: string;
    template_name: string;
    occurrence_date: string;
    expected_amount: number;
    candidates: RecurringCandidate[];
}

export interface RecurringSummary {
    /** Net: incoming minus outgoing, per month. */
    monthly_total: number;
    monthly_income?: number;
    monthly_expense?: number;
    annual_total: number;
    base_currency: string;
}

// ================================================================================================
//                                   Net Worth Types
// ================================================================================================

/**
 * The latest Trading212 portfolio value folded into the net-worth headline.
 * Matches backend InvestmentContribution schema.
 */
export interface InvestmentContribution {
    total_value: number;
    synced_at: string;
    is_stale: boolean;
}

export interface NetWorthTimeline {
    dates: string[];
    net_worth: number[];
    base_currency: string;
    investments: InvestmentContribution | null;
}

// ================================================================================================
//                                   UI Helper Types
// ================================================================================================

/**
 * Generic menu option for dropdowns/selects
 */
export interface MenuOption {
    name: string;
    value: string;
}

// ================================================================================================
//                                   Dividend Calculator Types
// ================================================================================================

/**
 * Dividend yield frequency
 */
export type DividendYieldFrequency = 'annual' | 'quarterly' | 'monthly';

/**
 * A single stock row in the dividend portfolio
 * Matches backend DividendStockRow schema
 */
export interface DividendStockRow {
    ticker: string;
    weight_pct: number;
    dividend_yield: number;
    yield_frequency: DividendYieldFrequency;
}

/**
 * Computed dividend calculation result returned from backend GET
 * Matches backend DividendCalculationResult schema
 */
export interface DividendCalculationResult {
    weighted_avg_yield: number;
    annual_income: number;
    monthly_income: number;
    portfolio_value: number;
    rows: DividendStockRow[];
}

// ================================================================================================
//                                   Feature Flags
// ================================================================================================

/**
 * A single feature and whether it is enabled for the current user
 * Matches backend FeatureFlagData schema
 */
export interface FeatureFlag {
    feature_key: string;
    feature_name: string;
    feature_description: string | null;
    is_enabled: boolean;
}

// ================================================================================================
//                                   Screenshot Import
// ================================================================================================

/**
 * Where a draft field's value came from.
 * Matches backend FieldSource enum — drives the per-field provenance badges in the review UI.
 */
export type FieldSource = 'rule' | 'model' | 'default' | 'none';

/**
 * One proposed transaction extracted from a screenshot.
 * Nothing here is final: the category is a best guess. `notes` is only filled when the user's
 * instruction asked for a label.
 * Matches backend DraftTransactionData schema
 */
export interface DraftTransaction {
    amount: number | null;
    currency: string | null;
    date: string | null;
    account_id_fk: string | null;
    category_id_fk: number | null;
    merchant: string | null;
    notes: string | null;
    savings_fund_id_fk: string | null;
    /** IDs of the user's existing tags */
    tags: number[];
    /** Tags the user asked for that don't exist yet -- created by the client at import time */
    new_tag_names: string[];
    confidence: number;
    field_sources: Partial<Record<keyof DraftTransaction, FieldSource>>;
    warnings: string[];
}

/**
 * Why a screenshot produced no drafts, reported by the vision model itself
 * Matches backend NoTransactionsReason enum
 *
 * Each value needs a matching `pages.screenshotImport.reason.<value>` key in every language;
 * without one the UI falls back to the generic empty state.
 */
export type NoTransactionsReason =
    | 'unreadable'
    | 'not_a_transaction_screenshot'
    | 'only_grouped_notifications'
    | 'no_transactions_visible';

/**
 * Result of one screenshot extraction, plus how it was produced
 * Matches backend ExtractionData schema
 */
export interface ExtractionData {
    drafts: DraftTransaction[];
    inference_model: string | null;
    inference_called: boolean;
    rules_hit: number;
    raw_text: string | null;
    /** Only set when drafts is empty — null whenever anything was extracted */
    reason: NoTransactionsReason | null;
}

// ================================================================================================
//                                   Trading212 Integration
// ================================================================================================

/** Matches backend T212SyncStatus enum. null means no sync has been attempted yet. */
export type T212SyncStatus = 'ok' | 'auth_failed' | 'rate_limited' | 'error' | null;

/**
 * GET /trading212/connection. Never includes the key/secret, not even masked.
 * Matches backend T212ConnectionData schema.
 */
export interface T212Connection {
    connected: boolean;
    last_synced_at: string | null;
    last_sync_status: T212SyncStatus;
    account_currency: string | null;
}

/** A fixed range, or a past calendar year such as '2025'. */
export type T212HistorySpan = '7d' | '1m' | '3m' | 'ytd' | '1y' | 'all' | `${number}`;

/** One day of the Performance chart. Matches backend T212MetricsPoint. */
export interface T212MetricsPoint {
    date: string;
    value: number;
    /** Time-weighted growth of 100 invested on the span's first day. */
    twr_index: number;
    /** The benchmark rebased to 100; null where it has no price yet. */
    benchmark_index: number | null;
}

/** Where the all-time gain came from. Matches backend T212GainSplit. */
export interface T212GainSplit {
    price: number;
    /** Null until positions are synced from T212's newer positions endpoint. */
    fx: number | null;
    realized: number | null;
    interest: number;
    fees: number;
    other: number;
    total: number;
}

export interface T212IncomeMonth {
    /** YYYY-MM */
    month: string;
    interest: number;
    /** Negative: money paid. */
    fees: number;
}

export interface T212BenchmarkOption {
    key: string;
    name: string;
    symbol: string;
}

/** GET /trading212/metrics. Returns are fractions (0.05 = 5 %). Matches backend T212MetricsData. */
export interface T212Metrics {
    currency: string;
    span: T212HistorySpan;
    start_date: string | null;
    end_date: string | null;
    /** First day with a value snapshot. */
    tracking_since: string | null;
    /** Past calendar years with value history, newest first. */
    years: number[];
    value: number | null;
    net_deposits: number | null;
    total_gain: number | null;
    xirr_all_time: number | null;
    twr: number | null;
    /** Only for spans of a year or longer. */
    twr_annualized: number | null;
    span_days: number;
    period_gain: number | null;
    max_drawdown: number | null;
    volatility: number | null;
    sharpe: number | null;
    risk_free_rate: number;
    risk_samples: number;
    risk_reliable: boolean;
    benchmark_key: string | null;
    benchmark_return: number | null;
    benchmarks: T212BenchmarkOption[];
    gain_split: T212GainSplit | null;
    income: T212IncomeMonth[];
    interest_total: number;
    fees_total: number;
    series: T212MetricsPoint[];
}

// ================================================================================================
//                                   Statement Import (CSV / XLSX)
// ================================================================================================

/** Mirrors backend StatementMapping: which columns of a bank export mean what. */
export interface StatementMapping {
    date_column: string;
    /** strptime pattern; null = auto-detect. */
    date_format: string | null;
    amount_column: string | null;
    debit_column: string | null;
    credit_column: string | null;
    decimal_separator: ',' | '.';
    currency_column: string | null;
    merchant_columns: string[];
    message_columns: string[];
    own_account_column: string | null;
}

/** A recognised bank export format. */
export interface StatementPresetData {
    key: string;
    name: string;
}

/** One parsed statement row, ready for review. Dates are YYYY-MM-DD. */
export interface StatementDraftRow {
    row_number: number;
    date: string | null;
    amount: number | null;
    merchant: string;
    merchant_key: string;
    /** The name to store; null when the text doesn't name a shop (a transfer, a cash withdrawal). */
    merchant_to_save: string | null;
    notes: string;
    category_id_fk: number | null;
    category_source: FieldSource;
    duplicate: boolean;
    warning: string | null;
    error: string | null;
    /** Money moved to / from the account holder themselves (counterparty is the holder's own name). */
    own_transfer: boolean;
}

/** Result of POST /statement-import/preview. */
export interface StatementPreviewData {
    needs_mapping: boolean;
    headers: string[];
    sample_rows: string[][];
    mapping: StatementMapping | null;
    preset: StatementPresetData | null;
    rows: StatementDraftRow[];
    date_from: string | null;
    date_to: string | null;
    currency: string | null;
    suggestions_available: boolean;
    /** The user opted out of AI suggestions; only history suggestions exist. */
    ai_skipped: boolean;
}

/** One past import (a row of fct_import_batches). */
/** How an import came in: a bank file, a screenshot, or an AI app over MCP. */
export type ImportSource = 'file' | 'screenshot' | 'ai';

/** One past import (a row of fct_import_batches), the unit of "Undo". */
export interface ImportBatchData {
    import_batch_id_pk: string;
    /** Null when the import spans accounts. */
    account_id_fk: string | null;
    source: ImportSource;
    /** For source 'ai': the app that imported it, e.g. Claude. */
    source_name: string | null;
    file_name: string | null;
    preset: string | null;
    mapping_json: Record<string, unknown> | null;
    row_count: number;
    date_from: string | null;
    date_to: string | null;
    created_at: string | null;
}

/** Result of POST /statement-import/commit. */
export interface StatementCommitData {
    batch: ImportBatchData;
    rows_written: number;
    balance_adjustment: number | null;
    /** Savings fund id -> opening amount added (non-zero ones only). */
    fund_adjustments: Record<string, number>;
}

/** One merchant (or old note) from the user's history. Matches backend DescriptionIndexEntry. */
export interface DescriptionIndexEntry {
    /** normalize_merchant() form; the client matches typed text against it. */
    key: string;
    /** Most used spelling, shown in the list and filled in. */
    text: string;
    /** False for a note from before the merchant field. */
    is_merchant: boolean;
    /** Other spellings of this merchant. */
    aliases: string[];
    count: number;
    /** YYYY-MM-DD */
    last_used: string;
    /** Category id -> recency-weighted count. */
    categories: Record<string, number>;
    /** Account id -> recency-weighted count. */
    accounts: Record<string, number>;
}

// ================================================================================================
//                                   Merchants
// ================================================================================================

/** One of the user's merchants. Matches backend MerchantData. */
export interface Merchant {
    name: string;
    count: number;
    aliases: string[];
}

export type MerchantKind = 'spent' | 'received' | 'invested';

/** One kind of money at a merchant, for the page's year. Matches backend MerchantKindFigures. */
export interface MerchantKindFigures {
    total: number;
    /** Percent of all money of this kind in the year; null when there is nothing to compare with. */
    share: number | null;
    /** Purchases, payments or transfers; refunds and withdrawals only lower the total. */
    count: number;
    per_month: number;
    average: number | null;
    average_last_year: number | null;
}

/** One merchant's page; amounts in the response's base_currency. Matches backend MerchantDetailData. */
export interface MerchantDetail {
    name: string;
    /** The year all figures are for: this one, or the last one with activity. */
    year: number;
    usual_category: string | null;
    /** A kind the merchant has nothing of in `year` is null. */
    spent: MerchantKindFigures | null;
    received: MerchantKindFigures | null;
    invested: MerchantKindFigures | null;
    /** Received minus spent; only when the merchant has both. */
    net: number | null;
    /** January up to the current month (all twelve for an earlier year). */
    months: { month: number; spent: number; received: number; invested: number }[];
    latest: { kind: MerchantKind; transaction: Transaction }[];
    aliases: string[];
}

/** An old note and what it would become. Matches backend NoteSuggestionData. */
export interface NoteSuggestion {
    note: string;
    /** Null when the note doesn't name a merchant. */
    merchant: string | null;
    new_note: string | null;
    count: number;
}
