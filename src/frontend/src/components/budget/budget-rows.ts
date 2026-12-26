import type { BudgetPlan, BudgetPlanRow, FixedOverride } from '@/lib/api/types/requests';
import type { BudgetResponse, BudgetRowResponse, FixedRowResponse, UnplannedRowResponse } from '@/lib/api/types/responses';
import { formatMoney, formatMoneyWhole } from '@/lib/currency';

export const BUDGET_GROUPS = ['income', 'expense', 'saving', 'investment'] as const;
export type BudgetGroup = (typeof BUDGET_GROUPS)[number];

export interface LocalBudgetRow {
    id: string; // client-only, stable across reorders (React key + dnd id)
    group: BudgetGroup;
    name: string;
    amount: string; // raw input text; parsed on save so "12,5" or "" don't fight the cursor
    include_in_total: boolean;
    category_ids: number[];
    tags: number[];
    fund_ids: string[];
    actual: number | null;
    diff: number | null;
}

export type RowsByGroup = Record<BudgetGroup, LocalBudgetRow[]>;

export const emptyRows = (): RowsByGroup => ({ income: [], expense: [], saving: [], investment: [] });

let idCounter = 0;
export const newRowId = () => `row-${Date.now()}-${idCounter++}`;

export const createEmptyRow = (group: BudgetGroup): LocalBudgetRow => ({
    id: newRowId(),
    group,
    name: '',
    amount: '',
    include_in_total: true,
    category_ids: [],
    tags: [],
    fund_ids: [],
    actual: null,
    diff: null,
});

const RESPONSE_KEYS: Record<BudgetGroup, keyof Pick<BudgetResponse, 'income_rows' | 'expense_rows' | 'savings_rows' | 'investment_rows'>> = {
    income: 'income_rows',
    expense: 'expense_rows',
    saving: 'savings_rows',
    investment: 'investment_rows',
};

// Backend Decimals arrive as JSON strings ("1234.50") despite the number typing; coerce so sums don't concatenate.
const toNumber = (v: number | string | null | undefined): number | null => {
    if (v == null) return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
};

const fromResponseRow = (r: BudgetRowResponse, group: BudgetGroup): LocalBudgetRow => ({
    id: newRowId(),
    group,
    name: r.name,
    amount: String(r.amount),
    include_in_total: r.include_in_total,
    category_ids: r.category_ids ?? [],
    tags: r.tags ?? [],
    fund_ids: r.fund_ids ?? [],
    actual: toNumber(r.actual_amount),
    diff: toNumber(r.difference_pct),
});

export const rowsFromResponse = (bd: BudgetResponse): RowsByGroup => {
    const rows = emptyRows();
    for (const g of BUDGET_GROUPS) rows[g] = (bd[RESPONSE_KEYS[g]] ?? []).map(r => fromResponseRow(r, g));
    return rows;
};

/** Copy a plan into fresh rows (new ids, no actuals) — for "copy from previous month". */
export const cloneRowsForNewMonth = (bd: BudgetResponse): RowsByGroup => {
    const rows = rowsFromResponse(bd);
    for (const g of BUDGET_GROUPS) rows[g] = rows[g].map(r => ({ ...r, actual: null, diff: null }));
    return rows;
};

export const countRows = (rows: RowsByGroup) => BUDGET_GROUPS.reduce((n, g) => n + rows[g].length, 0);

/** Accepts "1 234,50" as well as "1234.5". Empty → 0. Garbage → NaN. */
export const parseAmount = (raw: string): number => {
    const s = raw.replace(/\s/g, '').replace(',', '.');
    if (s === '') return 0;
    return Number(s);
};

const isBlankDraft = (r: LocalBudgetRow) =>
    r.name.trim() === '' && parseAmount(r.amount) === 0
    && r.category_ids.length === 0 && r.tags.length === 0 && r.fund_ids.length === 0;

/** Mirrors backend BudgetPlanRow validation: name 1..255 chars, amount >= 0. */
export const isRowInvalid = (r: LocalBudgetRow) => {
    if (isBlankDraft(r)) return false;
    const amount = parseAmount(r.amount);
    return r.name.trim() === '' || r.name.length > 255 || !Number.isFinite(amount) || amount < 0;
};

export interface BuiltPlan {
    plan: BudgetPlan;
    json: string;
    /** Local ids of the rows sent, per group, in order — the server echoes rows back in this order. */
    sentIds: Record<BudgetGroup, string[]>;
    invalidCount: number;
}

/**
 * Turn local rows into the API payload. Untouched blank rows (just added via "Add row") are
 * skipped silently so they don't block saving; any other invalid row blocks the whole save,
 * because dropping it would delete a previously saved line from the server.
 */
export const buildPlan = (rows: RowsByGroup, fixedOverrides?: FixedOverride[]): BuiltPlan => {
    const out: BudgetPlanRow[] = [];
    const sentIds: Record<BudgetGroup, string[]> = { income: [], expense: [], saving: [], investment: [] };
    let invalidCount = 0;

    for (const g of BUDGET_GROUPS) {
        for (const r of rows[g]) {
            if (isBlankDraft(r)) continue;
            if (isRowInvalid(r)) { invalidCount++; continue; }
            out.push({
                group: g,
                name: r.name.trim(),
                amount: parseAmount(r.amount),
                include_in_total: r.include_in_total,
                category_ids: r.category_ids,
                tags: r.tags,
                fund_ids: r.fund_ids,
            });
            sentIds[g].push(r.id);
        }
    }

    const plan: BudgetPlan = { rows: out, fixed_overrides: fixedOverrides };
    return { plan, json: JSON.stringify(plan), sentIds, invalidCount };
};

/** The rows just sent, in the response shape — written to the query cache so returning to a month mid-save shows them. */
export const snapshotResponseRows = (rows: RowsByGroup, sentIds: Record<BudgetGroup, string[]>) => {
    const out = {} as Pick<BudgetResponse, 'income_rows' | 'expense_rows' | 'savings_rows' | 'investment_rows'>;
    for (const g of BUDGET_GROUPS) {
        const sent = new Set(sentIds[g]);
        out[RESPONSE_KEYS[g]] = rows[g].filter(r => sent.has(r.id)).map(r => ({
            name: r.name.trim(),
            amount: parseAmount(r.amount),
            actual_amount: r.actual,
            difference_pct: r.diff,
            category_ids: r.category_ids,
            tags: r.tags,
            fund_ids: r.fund_ids,
            include_in_total: r.include_in_total,
        }));
    }
    return out;
};

/** Patch server-computed actuals onto local rows without touching anything the user may be editing. */
export const mergeActuals = (rows: RowsByGroup, fresh: BudgetResponse, sentIds: Record<BudgetGroup, string[]>): RowsByGroup => {
    const next = { ...rows };
    for (const g of BUDGET_GROUPS) {
        const serverRows = fresh[RESPONSE_KEYS[g]] ?? [];
        const byId = new Map<string, BudgetRowResponse>();
        sentIds[g].forEach((id, i) => { if (serverRows[i]) byId.set(id, serverRows[i]); });
        next[g] = rows[g].map(r => {
            const s = byId.get(r.id);
            return s ? { ...r, actual: toNumber(s.actual_amount), diff: toNumber(s.difference_pct) } : r;
        });
    }
    return next;
};

/** Whole amounts when there are no cents to show ("9 500 Kč"), full precision otherwise. */
export const budgetMoney = (value: number, currency: string) =>
    Math.abs(value - Math.round(value)) < 0.005 ? formatMoneyWhole(value, currency) : formatMoney(value, currency);

/** Actual minus plan for a row (display only; the server's percentage is untouched). Null without an actual. */
export const rowDelta = (r: LocalBudgetRow): number | null => {
    if (r.actual == null) return null;
    // An empty or invalid plan has no difference to show.
    const planned = parseAmount(r.amount);
    if (r.amount.trim() === '' || !Number.isFinite(planned)) return null;
    return r.actual - planned;
};

// ---- "Not in plan" ---------------------------------------------------------------------

/** Real activity in a category no plan row covers. Read-only; "Add to plan" turns it into a row. */
export interface UnplannedRow {
    categoryId: number;
    name: string;
    group: BudgetGroup;
    actual: number;
    count: number;
}

export const unplannedFromResponse = (bd: BudgetResponse | undefined): RowsOf<UnplannedRow> => {
    const out: RowsOf<UnplannedRow> = { income: [], expense: [], saving: [], investment: [] };
    for (const u of (bd?.unplanned_rows ?? []) as UnplannedRowResponse[]) {
        if (!(BUDGET_GROUPS as readonly string[]).includes(u.group)) continue;
        out[u.group].push({
            categoryId: u.category_id,
            name: u.name,
            group: u.group,
            actual: toNumber(u.actual_amount) ?? 0,
            count: u.transaction_count,
        });
    }
    return out;
};

export type RowsOf<T> = Record<BudgetGroup, T[]>;

/**
 * Hide unplanned categories that a local row already claims outright (categories, no tags or
 * funds), so "Add to plan" takes effect before the save round-trip. Tag and fund rows only claim
 * part of a category's transactions, which only the server can tell, so they wait for the next save.
 */
export const visibleUnplanned = (unplanned: RowsOf<UnplannedRow>, rows: RowsByGroup): RowsOf<UnplannedRow> => {
    const claimed = new Set<number>();
    for (const g of BUDGET_GROUPS) {
        for (const r of rows[g]) {
            if (r.tags.length === 0 && r.fund_ids.length === 0) r.category_ids.forEach(id => claimed.add(id));
        }
    }
    const out = {} as RowsOf<UnplannedRow>;
    for (const g of BUDGET_GROUPS) out[g] = unplanned[g].filter(u => !claimed.has(u.categoryId));
    return out;
};

/** A plan row for an unplanned category, pre-filled with what was actually spent so far. */
export const rowFromUnplanned = (u: UnplannedRow): LocalBudgetRow => ({
    ...createEmptyRow(u.group),
    name: u.name,
    amount: String(Math.max(0, Math.round(u.actual))),
    category_ids: [u.categoryId],
    actual: u.actual,
});

// ---- "Fixed (from Recurring)" ----------------------------------------------------------

/** A recurring occurrence in this month. Read-only: amounts come from the Recurring page. */
export interface FixedRow {
    key: string;
    recurringId: string;
    name: string;
    date: string;
    planned: number;
    /** The recurring payment's own amount, when a one-off amount replaces it this month. */
    usual: number | null;
    actual: number | null;
    status: FixedRowResponse['status'];
    approximate: boolean;
}

export const fixedFromResponse = (bd: BudgetResponse | undefined): RowsOf<FixedRow> => {
    const out: RowsOf<FixedRow> = { income: [], expense: [], saving: [], investment: [] };
    for (const f of bd?.fixed_rows ?? []) {
        if (!(BUDGET_GROUPS as readonly string[]).includes(f.group)) continue;
        out[f.group].push({
            key: `${f.recurring_id}:${f.occurrence_date}`,
            recurringId: f.recurring_id,
            name: f.name,
            date: f.occurrence_date,
            // The recurring payment's own amount; applyFixedOverrides puts one-off amounts on top.
            planned: toNumber(f.usual_amount) ?? toNumber(f.planned_amount) ?? 0,
            usual: null,
            actual: toNumber(f.actual_amount),
            status: f.status,
            approximate: f.approximate,
        });
    }
    return out;
};

export const overridesFromResponse = (bd: BudgetResponse): FixedOverride[] =>
    (bd.fixed_overrides ?? []).map(o => ({ ...o, amount: Number(o.amount) }));

/**
 * Same rule as the backend: an override belongs to its occurrence; if the recurring payment's
 * day was changed since, it still applies when the month has only one occurrence of it.
 */
const overrideFor = (f: FixedRow, all: FixedRow[], overrides: FixedOverride[]) => {
    const mine = overrides.filter(o => o.recurring_id === f.recurringId);
    return mine.find(o => o.occurrence_date === f.date)
        ?? (all.filter(x => x.recurringId === f.recurringId).length === 1 ? mine[mine.length - 1] : undefined);
};

export const applyFixedOverrides = (fixed: RowsOf<FixedRow>, overrides: FixedOverride[]): RowsOf<FixedRow> => {
    const all = BUDGET_GROUPS.flatMap(g => fixed[g]);
    const out = {} as RowsOf<FixedRow>;
    for (const g of BUDGET_GROUPS) {
        out[g] = fixed[g].map(f => {
            const o = overrideFor(f, all, overrides);
            return o ? { ...f, planned: o.amount, usual: f.planned } : f;
        });
    }
    return out;
};

/**
 * The overrides with this occurrence set to `amount`; null (or the usual amount) removes it.
 * `all` is the month's occurrences, needed to find an override saved under an older date.
 */
export const setFixedOverride = (
    overrides: FixedOverride[], f: FixedRow, all: FixedRow[], amount: number | null,
): FixedOverride[] => {
    const old = overrideFor(f, all, overrides);
    const rest = overrides.filter(o => o !== old);
    const usual = f.usual ?? f.planned;
    if (amount == null || Math.abs(amount - usual) < 0.005) return rest;
    return [...rest, { recurring_id: f.recurringId, occurrence_date: f.date, amount }];
};

export const fixedPlanned = (rows: FixedRow[]) => rows.reduce((sum, f) => sum + f.planned, 0);
export const fixedActual = (rows: FixedRow[]) => rows.reduce((sum, f) => sum + (f.actual ?? 0), 0);
