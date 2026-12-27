/**
 * API Request Types
 * Interfaces for request payloads sent to the API.
 * These match the request schemas defined in backend/schemas/requests.py
 */

import type { StatementMapping } from './base';

// ================================================================================================
//                                   Authentication Requests
// ================================================================================================

/**
 * Login request payload
 */
export interface LoginRequest {
    email: string;
    password: string;
}

/**
 * Register request payload
 */
export interface RegisterRequest {
    email: string;
    password: string;
    full_name?: string;
}

// ================================================================================================
//                                   Profile Requests
// ================================================================================================

/**
 * Update profile request payload
 */
export interface UpdateProfileRequest {
    full_name?: string;
    currency?: string;
    locale?: string;
    /** Benchmark key for the Trading 212 Performance tab. */
    t212_benchmark?: string;
    /** Yearly risk-free rate as a fraction; null clears it back to the currency's default. */
    t212_risk_free_rate?: number | null;
}

/**
 * Account deletion confirmation payload.
 *
 * Deletion is irreversible, so it needs proof of identity beyond the ambient JWT. Accounts with
 * an email/password identity send `password`; OAuth-only accounts have no password and instead
 * type their own email address into `email_confirmation`. The backend decides which one it
 * requires from the user's linked identities.
 */
export interface DeleteAccountRequest {
    password?: string;
    email_confirmation?: string;
}

// ================================================================================================
//                                   Transaction Requests
// ================================================================================================

/** One person's part of an expense: someone on the list, or a new name. */
export interface SharedPartRequest {
    person_id?: string;
    person_name?: string;
    amount: number;
}

/**
 * Create transaction request payload
 */
export interface CreateTransactionRequest {
    account_id_fk: string;
    category_id_fk: number;
    amount: number;
    date: string;
    merchant?: string | null;
    notes?: string | null;
    savings_fund_id_fk?: string | null;
    tags?: number[];
    /** Pays for this purchase from a fund: saved together with it as its own withdrawal. */
    fund_withdrawal?: { savings_fund_id_fk: string; amount: number; notes: string | null };
    /** Left out keeps the current parts; an empty list removes them. */
    shared_parts?: SharedPartRequest[];
    /** Leaves it out of averages, rates and comparisons. */
    is_one_off?: boolean;
}

/**
 * Update transaction request payload
 */
export interface UpdateTransactionRequest {
    account_id_fk?: string;
    category_id_fk?: number;
    amount?: number;
    date?: string;
    merchant?: string | null;
    notes?: string | null;
    savings_fund_id_fk?: string | null;
    tags?: number[];
    /** Left out keeps the current parts; an empty list removes them. */
    shared_parts?: SharedPartRequest[];
    /** Leaves it out of averages, rates and comparisons. */
    is_one_off?: boolean;
}

// ================================================================================================
//                                   Tag Requests
// ================================================================================================

export interface CreateTagRequest {
    tag_name: string;
}

export interface UpdateTagRequest {
    tag_name: string;
}

// ================================================================================================
//                                   Account Requests
// ================================================================================================

/**
 * Create account request payload
 */
export interface CreateAccountRequest {
    account_name: string;
    type: string;
    currency?: string;
    current_balance?: number;
    account_group_id_fk?: string | null;
}

/**
 * Update account request payload
 */
export interface UpdateAccountRequest {
    account_name?: string;
    type?: string;
    currency?: string;
    current_balance?: number;
    account_is_active?: boolean;
    account_group_id_fk?: string | null;
}

/**
 * Create/rename account group request payload
 */
export interface CreateAccountGroupRequest {
    group_name: string;
}

// ================================================================================================
//                                   Category Requests
// ================================================================================================

/**
 * Create category request payload
 */
export interface CreateCategoryRequest {
    category_name: string;
    type: string;
    spending_type: string;
    is_active?: boolean;
    /** Lucide icon name; null/omitted = chosen from the name. */
    icon?: string | null;
}

/**
 * Update category request payload
 */
export interface UpdateCategoryRequest {
    category_name?: string;
    type?: string;
    spending_type?: string;
    is_active?: boolean;
    /** Lucide icon name; null resets to the name-based default. */
    icon?: string | null;
}

// ================================================================================================
//                                   Savings Fund Requests
// ================================================================================================

/**
 * Create savings fund request payload
 */
export interface CreateSavingsFundRequest {
    fund_name: string;
    target_amount: number;
}

/**
 * Update savings fund request payload
 */
export interface UpdateSavingsFundRequest {
    fund_name?: string;
    target_amount?: number;
    fund_is_active?: boolean;
}

// ================================================================================================
//                                   Budget Requests
// ================================================================================================

/**
 * Schema for a single row in the budget plan JSON
 */
export interface BudgetPlanRow {
    group: string;
    name: string;
    amount: number;
    include_in_total: boolean;
    category_ids?: number[];
    tags?: number[];
    fund_ids?: string[];
}

/**
 * Schema for the entire budget plan JSON structure
 */
export interface BudgetPlan {
    rows: BudgetPlanRow[];
    /** One-off amounts for recurring payments. Left out, the month keeps the saved ones. */
    fixed_overrides?: FixedOverride[];
}

export interface FixedOverride {
    recurring_id: string;
    occurrence_date: string;
    amount: number;
}

// ================================================================================================
//                                   Recurring Requests
// ================================================================================================

export interface CreateRecurringRequest {
    account_id_fk: string;
    category_id_fk: number;
    savings_fund_id_fk?: string;
    amount: number;
    cadence: string;
    next_date: string;
    notes?: string;
    is_active?: boolean;
    auto_post?: boolean;
    amount_mode?: 'exact' | 'approximate';
    date_mode?: 'exact' | 'window' | 'month';
    date_window_days?: number | null;
    match_keyword?: string | null;
}

/** PATCH /recurring/{id}: flip switches without resending the template. */
export interface ToggleRecurringRequest {
    is_active?: boolean;
    auto_post?: boolean;
    match_keyword?: string;
}

export interface UpdateRecurringRequest {
    account_id_fk?: string;
    category_id_fk?: number;
    savings_fund_id_fk?: string;
    amount?: number;
    cadence?: string;
    next_date?: string;
    notes?: string;
    is_active?: boolean;
    auto_post?: boolean;
}

// ================================================================================================
//                                   Dividend Calculator Requests
// ================================================================================================

/**
 * A single stock row to send in a portfolio save request
 */
export interface DividendStockRowRequest {
    ticker: string;
    weight_pct: number;
    dividend_yield: number;
    yield_frequency: 'annual' | 'quarterly' | 'monthly';
}

/**
 * Request payload for creating or updating a dividend portfolio
 */
export interface DividendPortfolioRequest {
    portfolio_value: number;
    portfolio: DividendStockRowRequest[];
}

// ================================================================================================
//                                   Trading212 Integration
// ================================================================================================

/**
 * POST /trading212/connection. T212 issues a key+secret pair, not a single key (QUESTIONS.md §1).
 */
export interface T212ConnectionRequest {
    api_key: string;
    api_secret: string;
}

// ================================================================================================
//                                   Statement Import
// ================================================================================================

/** One reviewed statement row to save. */
export interface StatementCommitRow {
    date: string;
    amount: number;
    merchant: string | null;
    notes: string | null;
    category_id_fk: number;
}

/** A savings fund's balance after the file's last row, as the user states it. */
export interface StatementFundBalance {
    savings_fund_id_fk: string;
    balance: number;
}

/** POST /statement-import/commit. */
export interface StatementCommitRequest {
    account_id: string;
    file_name: string | null;
    preset: string | null;
    mapping: StatementMapping | null;
    rows: StatementCommitRow[];
    /** Account balance after the last row in the file; adds a "Starting balance" transaction. */
    closing_balance?: number | null;
    /** The file's last day (preview `date_to`), which the stated balances refer to. */
    balance_date?: string | null;
    /** Fund balances after the last row; each adds an opening transaction for that fund. */
    fund_balances?: StatementFundBalance[];
}

/** The user's answer on the OAuth consent page. Mirrors backend `OAuthConsentRequest`. */
export interface OAuthConsentRequest {
    action: 'approve' | 'deny';
}

/** One note of POST /merchants/old-notes: every transaction with it gets the merchant. */
export interface NoteChange {
    note: string;
    merchant: string;
    new_note: string | null;
}
