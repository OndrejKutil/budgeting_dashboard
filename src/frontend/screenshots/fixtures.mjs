// Fake API for the screenshot run: every request the app makes to the backend is answered here,
// so screenshots need no backend, no login and no secrets, and only change when the UI changes.
//
// The data is generated from a fixed seed and a fixed "today" (config.mjs), so it is identical on
// every run. Totals and charts are computed from the generated transactions, so the numbers on
// different pages agree with each other.
//
// When a page calls an endpoint that isn't handled here, the request still succeeds (empty data)
// and capture.mjs prints it as "unmocked", so it's easy to see what to add.

import { TODAY } from './config.mjs';

const USER_ID = '00000000-0000-4000-8000-000000000001';
const CREATED = '2025-01-02T09:00:00Z';
const ok = (extra) => ({ success: true, message: 'OK', ...extra });

// ---------------------------------------------------------------- reference data

const CATEGORIES = [
  [1, 'Salary', 'income', 'Income'],
  [2, 'Side projects', 'income', 'Income'],
  [3, 'Rent', 'expense', 'Core'],
  [4, 'Utilities', 'expense', 'Core'],
  [5, 'Groceries', 'expense', 'Necessary'],
  [6, 'Transport', 'expense', 'Necessary'],
  [7, 'Health', 'expense', 'Necessary'],
  [8, 'Restaurants', 'expense', 'Fun'],
  [9, 'Entertainment', 'expense', 'Fun'],
  [10, 'Shopping', 'expense', 'Fun'],
  [11, 'Subscriptions', 'expense', 'Fun'],
  [12, 'Emergency fund', 'saving', 'Future'],
  [13, 'Travel fund', 'saving', 'Future'],
  [14, 'ETF investing', 'investment', 'Future'],
  [15, 'Transfer', 'transfer', null],
  [16, 'Savings Funds Withdrawal', 'income', 'Income'],
].map(([id, name, type, spending]) => ({
  categories_id_pk: id, category_name: name, type, is_active: true, spending_type: spending, created_at: CREATED,
}));
const catById = new Map(CATEGORIES.map((c) => [c.categories_id_pk, c]));

const GROUPS = [
  ['g-daily', 'Everyday'],
  ['g-savings', 'Savings'],
  ['g-invest', 'Investing'],
].map(([id, name]) => ({ account_groups_id_pk: id, user_id_fk: USER_ID, group_name: name, created_at: CREATED }));

const ACCOUNT_DEFS = [
  ['a-main', 'Main account', 'checking', 'CZK', 'g-daily', 48250],
  ['a-cash', 'Cash', 'cash', 'CZK', 'g-daily', 2300],
  ['a-eur', 'Travel card', 'checking', 'EUR', 'g-daily', 410],
  ['a-save', 'Savings account', 'savings', 'CZK', 'g-savings', 0],
  ['a-broker', 'Broker', 'investment', 'CZK', 'g-invest', 0],
];

const FUNDS_DEF = [
  ['f-emergency', 'Emergency fund', 150000],
  ['f-travel', 'Japan trip', 60000],
  ['f-laptop', 'New laptop', 40000],
];

const TAGS = [
  [1, 'work'], [2, 'travel'], [3, 'gift'], [4, 'kids'],
].map(([id, name]) => ({ tags_id_pk: id, tag_name: name, transaction_count: 3 * id }));

const NOTES = {
  5: ['Albert', 'Lidl', 'Billa', 'Farmers market', 'Tesco'],
  6: ['Metro pass', 'Bolt', 'Train to Brno', 'Fuel'],
  7: ['Pharmacy', 'Dentist'],
  8: ['Lunch with team', 'Pho Saigon', 'Pizza night', 'Coffee'],
  9: ['Cinema', 'Concert tickets', 'Bowling'],
  10: ['Running shoes', 'IKEA', 'Books', 'Birthday gift'],
};

// Notes above whose transactions carry a tag (position in TAGS).
const TAGGED_NOTES = { 'Birthday gift': 2, 'Train to Brno': 1, Bowling: 3 };

// Notes above that name a shop become the merchant of the transaction.
const MERCHANTS = new Set(['Albert', 'Lidl', 'Billa', 'Tesco', 'Bolt', 'Pho Saigon', 'IKEA', 'Spotify', 'Netflix']);

// ---------------------------------------------------------------- generated transactions

function rng(seed) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

const pad = (n) => String(n).padStart(2, '0');
const iso = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
const daysIn = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const SHORT = MONTHS.map((m) => m.slice(0, 3));

const today = new Date(TODAY);
const TY = today.getFullYear();
const TM = today.getMonth() + 1;
const TD = today.getDate();
const TODAY_ISO = iso(TY, TM, TD);

const TX = (() => {
  const r = rng(42);
  const out = [];
  let n = 0;
  const add = (y, m, d, cat, amount, account = 'a-main', extra = {}) => {
    const date = iso(y, m, Math.min(d, daysIn(y, m)));
    if (date > TODAY_ISO) return;
    n += 1;
    const isMerchant = MERCHANTS.has(extra.notes);
    out.push({
      id_pk: `t-${String(n).padStart(4, '0')}`, user_id_fk: USER_ID, account_id_fk: account, category_id_fk: cat,
      amount: Math.round(amount), date, notes: null, created_at: `${date}T12:00:00Z`, savings_fund_id_fk: null,
      import_batch_id_fk: null, tags: [], linked_transaction_id_fk: null, linked_purchase: null, paid_from_fund_id: null,
      counted_amount: Math.round(amount), shared_parts: null, merchant: null, is_one_off: false,
      ...extra, ...(isMerchant && { merchant: extra.notes, notes: null }),
    });
  };
  for (let y = TY - 1; y <= TY; y++) {
    for (let m = 1; m <= 12; m++) {
      if (y === TY && m > TM) break;
      add(y, m, 10, 1, 62000 + (m === 12 ? 30000 : 0), 'a-main', { notes: 'Salary' });
      if (r() < 0.45) add(y, m, 20, 2, 4000 + r() * 9000, 'a-main', { notes: 'Freelance invoice', tags: [TAGS[0]] });
      add(y, m, 1, 3, -18500, 'a-main', { notes: 'Rent' });
      add(y, m, 15, 4, -2600 - r() * 1400, 'a-main', { notes: 'Electricity & internet' });
      add(y, m, 3, 11, -299, 'a-main', { notes: 'Spotify' });
      add(y, m, 12, 11, -259, 'a-main', { notes: 'Netflix' });
      const seasonal = m === 12 ? 1.6 : m === 7 || m === 8 ? 1.25 : 1;
      for (const [cat, count, lo, hi] of [[5, 9, 250, 1900], [6, 4, 60, 900], [8, 5, 150, 1100], [9, 2, 200, 1400], [10, 2, 300, 3200], [7, 1, 150, 1800]]) {
        const k = Math.round(count * (0.7 + r() * 0.6));
        for (let i = 0; i < k; i++) {
          const day = 1 + Math.floor(r() * 28);
          const notes = NOTES[cat][Math.floor(r() * NOTES[cat].length)];
          const tags = TAGGED_NOTES[notes] ? [TAGS[TAGGED_NOTES[notes]]] : [];
          add(y, m, day, cat, -(lo + r() * (hi - lo)) * seasonal, r() < 0.12 ? 'a-cash' : 'a-main', { notes, tags });
        }
      }
      add(y, m, 11, 12, -5000, 'a-save', { savings_fund_id_fk: 'f-emergency', notes: 'Monthly saving' });
      add(y, m, 11, 13, -3000, 'a-save', { savings_fund_id_fk: 'f-travel', notes: 'Japan trip' });
      if (m % 2 === 0) add(y, m, 11, 13, -2000, 'a-save', { savings_fund_id_fk: 'f-laptop', notes: 'Laptop savings' });
      add(y, m, 11, 14, -8000, 'a-broker', { notes: 'ETF purchase' });
    }
  }
  // One-offs: a payout with what was put away the same day, and a big purchase.
  add(TY, 6, 4, 2, 120000, 'a-main', { notes: 'Insurance payout', is_one_off: true });
  add(TY, 6, 4, 12, -90000, 'a-save', { notes: 'Payout to savings', is_one_off: true });
  add(TY, 8, 21, 10, -14900, 'a-main', { notes: 'New sofa', is_one_off: true });
  // A purchase paid from a fund with its withdrawal, and one that somebody owes half of.
  add(TY, TM, TD, 10, -2506, 'a-main', { merchant: 'Nandej.cz', notes: 'Ski goggles', paid_from_fund_id: 'f-travel' });
  add(TY, TM, TD, 16, 2500, 'a-main', {
    notes: 'Withdrawal for Nandej.cz', savings_fund_id_fk: 'f-travel', linked_transaction_id_fk: out.at(-1).id_pk, linked_purchase: 'Nandej.cz',
  });
  add(TY, TM, TD - 1, 8, -900, 'a-main', {
    merchant: 'Pho Saigon', notes: 'Dinner with Tomáš', counted_amount: -450,
    shared_parts: [{ person_id: 'p-1', person_name: 'Tomáš', amount: 450, open_amount: 450 }],
  });
  return out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.id_pk < b.id_pk ? 1 : -1));
})();

const typeOf = (t) => catById.get(t.category_id_fk)?.type;
const inMonth = (t, y, m) => t.date.startsWith(`${y}-${pad(m)}-`);
const sum = (arr) => arr.reduce((a, b) => a + b, 0);
const round = (n, d = 0) => Math.round(n * 10 ** d) / 10 ** d;
const pct = (a, b) => (b ? round(((a - b) / Math.abs(b)) * 100, 1) : 0);

function totals(txs) {
  const by = (type) => sum(txs.filter((t) => typeOf(t) === type).map((t) => Math.abs(t.amount)));
  const income = by('income');
  const expense = by('expense');
  const saving = by('saving');
  const investment = by('investment');
  return {
    income, expense, saving, investment,
    profit: income - expense - investment,
    cashflow: income - expense - saving - investment,
    savingsRate: income ? round((saving / income) * 100, 1) : 0,
    investmentRate: income ? round((investment / income) * 100, 1) : 0,
  };
}

/** The totals to compare with averages; null when the period has no one-offs. */
function withoutOneOffs(txs) {
  if (!txs.some((t) => t.is_one_off)) return null;
  const { income, expense, saving, investment, profit, cashflow } = totals(txs.filter((t) => !t.is_one_off));
  return { income, expense, saving, investment, profit, net_cash_flow: cashflow };
}

function breakdown(txs, type) {
  const map = new Map();
  for (const t of txs) {
    if (typeOf(t) !== type) continue;
    const name = catById.get(t.category_id_fk).category_name;
    map.set(name, (map.get(name) ?? 0) + Math.abs(t.amount));
  }
  return [...map].map(([category, total]) => ({ category, total: round(total, 2) })).sort((a, b) => b.total - a.total);
}

const monthTx = (y, m) => TX.filter((t) => inMonth(t, y, m));
const prevMonth = (y, m) => (m === 1 ? [y - 1, 12] : [y, m - 1]);

function cumulativeExpense(y, m, upTo, oneOffs = true) {
  const days = upTo ?? daysIn(y, m);
  const txs = monthTx(y, m).filter((t) => typeOf(t) === 'expense' && (oneOffs || !t.is_one_off));
  let acc = 0;
  return Array.from({ length: days }, (_, i) => {
    acc += sum(txs.filter((t) => Number(t.date.slice(8)) === i + 1).map((t) => Math.abs(t.amount)));
    return round(acc, 2);
  });
}

function sixMonthAverage(y, m) {
  const rows = [];
  let [yy, mm] = [y, m];
  for (let i = 0; i < 6; i++) {
    [yy, mm] = prevMonth(yy, mm);
    rows.push(totals(monthTx(yy, mm).filter((t) => !t.is_one_off)));
  }
  const avg = (k) => round(sum(rows.map((r) => r[k])) / rows.length, 2);
  return { rows, avg };
}

// ---------------------------------------------------------------- balances

const balanceOf = (id) => {
  const start = ACCOUNT_DEFS.find((a) => a[0] === id)[5];
  return start + sum(TX.filter((t) => t.account_id_fk === id).map((t) => (id === 'a-save' || id === 'a-broker' ? Math.abs(t.amount) : t.amount))) * (id === 'a-main' || id === 'a-cash' ? 0.04 : 1);
};

function history30(id, balance) {
  const r = rng(id.length * 97);
  let b = balance;
  const pts = [];
  for (let i = 0; i < 30; i++) {
    const d = new Date(Date.UTC(TY, TM - 1, TD - i));
    pts.unshift({ date: d.toISOString().slice(0, 10), balance: round(b, 2) });
    b -= (r() - 0.45) * Math.max(Math.abs(balance), 1000) * 0.03;
  }
  return pts;
}

const ACCOUNTS = ACCOUNT_DEFS.map(([id, name, type, currency, group]) => {
  const balance = round(balanceOf(id), 2);
  const flow = round(sum(TX.filter((t) => t.account_id_fk === id && inMonth(t, TY, TM)).map((t) => t.amount)) * (id === 'a-save' || id === 'a-broker' ? -1 : 1), 2);
  const rate = currency === 'EUR' ? 25.2 : 1;
  return {
    accounts_id_pk: id, user_id_fk: USER_ID, account_name: name, type, currency, account_is_active: true,
    account_group_id_fk: group, current_balance: balance, current_balance_base: round(balance * rate, 2),
    net_flow_mtd: flow, net_flow_mtd_base: round(flow * rate, 2), history_30d: history30(id, balance), created_at: CREATED,
  };
});

const FUNDS = FUNDS_DEF.map(([id, name, target]) => {
  const current = sum(TX.filter((t) => t.savings_fund_id_fk === id).map((t) => Math.abs(t.amount)));
  const last30 = sum(TX.filter((t) => t.savings_fund_id_fk === id && t.date > iso(TY, TM - 1 || 12, TD)).map((t) => Math.abs(t.amount)));
  return {
    savings_funds_id_pk: id, user_id_fk: USER_ID, fund_name: name, target_amount: target, fund_is_active: true,
    current_amount: Math.min(current, target * 1.1), net_flow_30d: last30, created_at: CREATED,
  };
});

// ---------------------------------------------------------------- endpoint payloads

function summary(params) {
  const start = params.get('start_date') ?? iso(TY, TM, 1);
  const end = params.get('end_date') ?? TODAY_ISO;
  const txs = TX.filter((t) => t.date >= start && t.date <= end);
  const cur = totals(txs);
  const [py, pm] = prevMonth(Number(start.slice(0, 4)), Number(start.slice(5, 7)));
  const prev = totals(monthTx(py, pm));
  const exp = breakdown(txs, 'expense');
  const y = Number(start.slice(0, 4));
  const m = Number(start.slice(5, 7));
  const { rows, avg } = sixMonthAverage(y, m);
  const avgCurve = Array.from({ length: daysIn(y, m) }, (_, i) => {
    let [yy, mm] = [y, m];
    const vals = [];
    for (let k = 0; k < 6; k++) {
      [yy, mm] = prevMonth(yy, mm);
      const c = cumulativeExpense(yy, mm, undefined, false);
      vals.push(c[Math.min(i, c.length - 1)]);
    }
    return round(sum(vals) / vals.length, 2);
  });
  const upTo = y === TY && m === TM ? TD : daysIn(y, m);
  return ok({
    data: {
      total_income: cur.income, total_expense: cur.expense, total_saving: cur.saving, total_investment: cur.investment,
      profit: cur.profit, net_cash_flow: cur.cashflow,
      comparison: {
        income_delta: cur.income - prev.income, income_delta_pct: pct(cur.income, prev.income),
        expense_delta: cur.expense - prev.expense, expense_delta_pct: pct(cur.expense, prev.expense),
        saving_delta_pct: pct(cur.saving, prev.saving), investment_delta_pct: pct(cur.investment, prev.investment),
        profit_delta_pct: pct(cur.profit, prev.profit), cashflow_delta_pct: pct(cur.cashflow, prev.cashflow),
      },
      savings_rate: cur.savingsRate, investment_rate: cur.investmentRate,
      expense_categories: exp.map((c) => ({ name: c.category, category_id: CATEGORIES.find((k) => k.category_name === c.category)?.categories_id_pk ?? null, total: c.total, share_of_total: round((c.total / (cur.expense || 1)) * 100, 1) })),
      daily_cumulative_expense: cumulativeExpense(y, m, upTo),
      average_daily_cumulative_expense: avgCurve,
      six_month_average: {
        months_counted: rows.length, income: avg('income'), expense: avg('expense'), saving: avg('saving'),
        investment: avg('investment'), profit: avg('profit'), net_cash_flow: avg('cashflow'),
      },
      without_one_offs: withoutOneOffs(txs),
    },
  });
}

function monthly(params) {
  const y = Number(params.get('year') ?? TY);
  const m = Number(params.get('month') ?? TM);
  const txs = monthTx(y, m);
  const cur = totals(txs);
  const [py, pm] = prevMonth(y, m);
  const prev = totals(monthTx(py, pm));
  const exp = breakdown(txs, 'expense');
  const { avg } = sixMonthAverage(y, m);
  const elapsed = y === TY && m === TM ? TD : daysIn(y, m);
  const heat = Array.from({ length: daysIn(y, m) }, (_, i) => ({
    day: iso(y, m, i + 1),
    amount: round(sum(txs.filter((t) => typeOf(t) === 'expense' && Number(t.date.slice(8)) === i + 1).map((t) => Math.abs(t.amount))), 2),
  }));
  const isWeekend = (d) => [0, 6].includes(new Date(`${d}T12:00:00Z`).getUTCDay());
  const wk = heat.slice(0, elapsed).filter((h) => !isWeekend(h.day));
  const we = heat.slice(0, elapsed).filter((h) => isWeekend(h.day));
  const spend = (s) => round(sum(txs.filter((t) => typeOf(t) === 'expense' && catById.get(t.category_id_fk).spending_type === s).map((t) => Math.abs(t.amount))), 2);
  const top3 = exp.slice(0, 3);
  const d = (k1, k2) => ({ [`${k1}_delta`]: round(cur[k2] - prev[k2], 2), [`${k1}_delta_pct`]: pct(cur[k2], prev[k2]) });
  return ok({
    data: {
      year: y, month: m, month_name: MONTHS[m - 1],
      income: cur.income, expenses: cur.expense, savings: cur.saving, investments: cur.investment,
      profit: cur.profit, cashflow: cur.cashflow, savings_rate: cur.savingsRate, investment_rate: cur.investmentRate,
      run_rate: {
        average_daily_spend: round(cur.expense / elapsed, 2), projected_month_end_expenses: round((cur.expense / elapsed) * daysIn(y, m), 2),
        days_elapsed: elapsed, days_remaining: daysIn(y, m) - elapsed,
      },
      day_split: {
        average_weekday_spend: round(sum(wk.map((h) => h.amount)) / (wk.length || 1), 2),
        average_weekend_spend: round(sum(we.map((h) => h.amount)) / (we.length || 1), 2),
      },
      category_concentration: { top_3_share_pct: round((sum(top3.map((c) => c.total)) / (cur.expense || 1)) * 100, 1), top_3_categories: top3 },
      comparison: { ...d('income', 'income'), ...d('expenses', 'expense'), ...d('savings', 'saving'), ...d('investments', 'investment'), ...d('profit', 'profit'), ...d('cashflow', 'cashflow') },
      without_one_offs: withoutOneOffs(txs),
      six_month_average: {
        months_counted: 6, income: avg('income'), expenses: avg('expense'), savings: avg('saving'), investments: avg('investment'),
        profit: avg('profit'), cashflow: avg('cashflow'), savings_rate: avg('savingsRate'),
      },
      daily_spending_heatmap: heat,
      income_breakdown: breakdown(txs, 'income'), expenses_breakdown: exp,
      saving_breakdown: breakdown(txs, 'saving'), investment_breakdown: breakdown(txs, 'investment'),
      spending_type_breakdown: ['Core', 'Necessary', 'Fun'].map((type) => ({ type, amount: spend(type) })),
    },
  });
}

/** A simple stand-in for the backend's forecast: what the last six months spent after this day. */
function forecast(params) {
  const y = Number(params.get('year'));
  const m = Number(params.get('month'));
  if (y !== TY || m !== TM) return ok({ data: null });
  const last = daysIn(y, m);
  const past = [];
  let [yy, mm] = [y, m];
  for (let i = 0; i < 6; i++) {
    [yy, mm] = prevMonth(yy, mm);
    past.push(monthTx(yy, mm).filter((t) => typeOf(t) === 'expense'));
  }
  const now = monthTx(y, m).filter((t) => typeOf(t) === 'expense');
  const total = (txs) => sum(txs.map((t) => Math.abs(t.amount)));
  const after = (txs, from, to = 31) => txs.filter((t) => Number(t.date.slice(8)) > from && Number(t.date.slice(8)) <= to);
  const categories = CATEGORIES.filter((c) => c.type === 'expense').map((c) => {
    const of = (txs) => txs.filter((t) => t.category_id_fk === c.categories_id_pk);
    const spent = total(of(now));
    const rest = past.map((txs) => total(after(of(txs), TD))).sort((a, b) => a - b);
    const mean = sum(rest) / rest.length;
    const kind = rest[5] === 0 ? 'done' : 'range';
    return {
      category: c.category_name, spent, expected: round(spent + mean, 2), low: round(spent + rest[1], 2),
      high: round(spent + Math.max(mean, rest[4]), 2), usual: round(total(past.flatMap(of)) / past.length, 2), kind,
    };
  }).sort((a, b) => b.expected - a.expected);
  const spent = total(now);
  const daily = Array.from({ length: last - TD + 1 }, (_, i) => total(past.flatMap((txs) => after(txs, TD, TD + i))) / past.length);
  const usual = Array.from({ length: last }, (_, i) => round(total(past.flatMap((txs) => after(txs, 0, i + 1))) / past.length, 2));
  const spread = (share) => daily.map((v, i) => round(spent + v + share * Math.sqrt(i / (last - TD)), 2));
  const expected = daily.map((v) => round(spent + v, 2));
  const low = spread(-2100);
  const high = spread(2900);
  return ok({
    data: {
      year: y, month: m, day: TD, beats_average: true,
      backtest: {
        months: 12,
        days: [[5, 3300, 4400], [10, 2700, 4200], [15, 2100, 3900], [20, 1500, 3500], [25, 900, 2800]].map(([day, miss, average_miss]) => ({
          day, miss, average_miss, run_rate_miss: 9000, in_range: 0.8,
        })),
      },
      forecast: {
        spent, expected: expected.at(-1), low: low.at(-1), high: high.at(-1), usual: usual.at(-1),
        daily_spent: cumulativeExpense(y, m, TD), daily_expected: expected,
        daily_low: low.map((v) => Math.max(spent, v)), daily_high: high, daily_usual: usual, categories,
      },
    },
  });
}

function yearly(params) {
  const y = Number(params.get('year') ?? TY);
  const months = Array.from({ length: y === TY ? TM : 12 }, (_, i) => i + 1);
  const everything = params.get('include_one_offs') === 'true';
  const counts = (t) => everything || !t.is_one_off;
  const per = months.map((m) => { const txs = monthTx(y, m).filter(counts); return { m, t: totals(txs), txs }; });
  const all = totals(per.flatMap((p) => p.txs));
  const spend = (txs, s) => sum(txs.filter((t) => typeOf(t) === 'expense' && catById.get(t.category_id_fk).spending_type === s).map((t) => Math.abs(t.amount)));
  const core = per.map((p) => round(spend(p.txs, 'Core'), 2));
  const necessary = per.map((p) => round(spend(p.txs, 'Necessary'), 2));
  const fun = per.map((p) => round(spend(p.txs, 'Fun'), 2));
  const future = per.map((p) => round(p.t.saving + p.t.investment, 2));
  const best = (arr) => { const i = arr.indexOf(Math.max(...arr)); return { month: SHORT[months[i] - 1], value: arr[i] }; };
  const yearTx = TX.filter((t) => t.date.startsWith(`${y}-`) && counts(t));
  const until = y === TY ? iso(y - 1, TM, TD) : iso(y - 1, 12, 31);
  const beforeTx = TX.filter((t) => t.date.startsWith(`${y - 1}-`) && t.date <= until && counts(t));
  const before = totals(beforeTx);
  const change = (key) => ({ previous: before[key], change: round(all[key] - before[key], 2), change_pct: before[key] > 0 ? round((all[key] / before[key] - 1) * 100, 1) : null });
  const spent = (txs, category) => round(sum(txs.filter((t) => t.category_id_fk === category.categories_id_pk).map((t) => -t.amount)), 2);
  const categories = CATEGORIES.filter((c) => c.type === 'expense')
    .map((c) => ({ category_id: c.categories_id_pk, name: c.category_name, total: spent(yearTx, c), previous: beforeTx.length ? spent(beforeTx, c) : null }))
    .sort((a, b) => b.total - a.total);
  // Rows of [key, amount] added up, the largest first.
  const ranked = (rows) => {
    const byKey = new Map();
    for (const [key, amount] of rows) { const e = byKey.get(key) ?? { total: 0, count: 0 }; e.total = round(e.total - amount, 2); e.count += 1; byKey.set(key, e); }
    return [...byKey].sort((a, b) => b[1].total - a[1].total);
  };
  const expenses = yearTx.filter((t) => typeOf(t) === 'expense');
  const rec = (type) => Object.fromEntries(breakdown(yearTx, type).map((c) => [c.category, c.total]));
  const coreCats = Object.fromEntries(breakdown(yearTx.filter((t) => ['Core', 'Necessary'].includes(catById.get(t.category_id_fk).spending_type)), 'expense').map((c) => [c.category, c.total]));
  const totalCore = sum(core); const totalNec = sum(necessary); const totalFun = sum(fun); const totalFuture = sum(future);
  const all3 = totalCore + totalNec + totalFun + totalFuture || 1;
  return ok({
    data: {
      year: y, total_income: all.income, total_expense: all.expense, total_saving: all.saving, total_investment: all.investment,
      total_core_expense: totalCore, total_necessary_expense: totalNec, total_fun_expense: totalFun, total_future_expense: totalFuture,
      profit: all.profit, net_cash_flow: all.cashflow, savings_rate: all.savingsRate, investment_rate: all.investmentRate,
      highlights: {
        highest_cashflow_month: best(per.map((p) => p.t.cashflow)),
        highest_expense_month: best(per.map((p) => p.t.expense)),
        highest_savings_rate_month: best(per.map((p) => p.t.savingsRate)),
        most_saved_month: best(per.map((p) => p.t.saving)),
      },
      trend_directions: {
        income_trend: { direction: 'stable', avg_monthly_change_pct: 1.2 },
        savings_rate_trend: { direction: 'growing', avg_monthly_change_pct: 2.8 },
        core_expense_trend: { direction: 'declining', avg_monthly_change_pct: -1.4 },
      },
      includes_one_offs: everything,
      one_off_count: TX.filter((t) => t.date.startsWith(`${y}-`) && t.is_one_off).length,
      comparison: beforeTx.length ? {
        year: y - 1, until, income: change('income'), expense: change('expense'), saving: change('saving'),
        investment: change('investment'), profit: change('profit'), net_cash_flow: change('cashflow'),
      } : null,
      categories,
      tags: ranked(expenses.flatMap((t) => t.tags.map((tag) => [tag.tags_id_pk, t.amount])))
        .map(([id, e]) => ({ tag_id: id, name: TAGS.find((tag) => tag.tags_id_pk === id).tag_name, ...e })),
      top_merchants: ranked(expenses.filter((t) => t.merchant).map((t) => [t.merchant, t.amount])).slice(0, 6).map(([name, e]) => ({ name, ...e })),
      spending_balance: { core_share_pct: round((totalCore / all3) * 100, 1), necessary_share_pct: round((totalNec / all3) * 100, 1), fun_share_pct: round((totalFun / all3) * 100, 1), future_share_pct: round((totalFuture / all3) * 100, 1) },
      months: months.map((m) => SHORT[m - 1]),
      monthly_income: per.map((p) => p.t.income), monthly_expense: per.map((p) => p.t.expense),
      monthly_saving: per.map((p) => p.t.saving), monthly_investment: per.map((p) => p.t.investment),
      monthly_core_expense: core, monthly_necessary_expense: necessary, monthly_fun_expense: fun, monthly_future_expense: future,
      monthly_savings_rate: per.map((p) => p.t.savingsRate), monthly_investment_rate: per.map((p) => p.t.investmentRate),
      by_category: rec('expense'), core_categories: coreCats, income_by_category: rec('income'),
      expense_by_category: rec('expense'), saving_by_category: rec('saving'), investment_by_category: rec('investment'),
    },
  });
}

function emergency(params) {
  const y = Number(params.get('year') ?? TY);
  // The current year is averaged over the last twelve finished months, a past one whole.
  const monthsBack = (m) => (TY - Number(m.slice(0, 4))) * 12 + TM - Number(m.slice(5, 7));
  const counted = (d) => (y === TY ? monthsBack(d) >= 1 && monthsBack(d) <= 12 : d.startsWith(`${y}-`));
  const txs = TX.filter((t) => counted(t.date) && typeOf(t) === 'expense');
  const months = new Set(txs.map((t) => t.date.slice(0, 7))).size || 1;
  const core = txs.filter((t) => catById.get(t.category_id_fk).spending_type === 'Core');
  const coreNec = txs.filter((t) => ['Core', 'Necessary'].includes(catById.get(t.category_id_fk).spending_type));
  const tot = (a) => round(sum(a.map((t) => Math.abs(t.amount))), 2);
  const avg = (a) => round(tot(a) / months, 2);
  return ok({
    data: {
      year: y, months_analyzed: months,
      average_monthly_core_expenses: avg(core), total_core_expenses: tot(core),
      three_month_core_target: avg(core) * 3, six_month_core_target: avg(core) * 6,
      core_category_breakdown: Object.fromEntries(breakdown(core, 'expense').map((c) => [c.category, c.total])),
      average_monthly_core_necessary: avg(coreNec), total_core_necessary: tot(coreNec),
      three_month_core_necessary_target: avg(coreNec) * 3, six_month_core_necessary_target: avg(coreNec) * 6,
      average_monthly_all_expenses: avg(txs), total_all_expenses: tot(txs),
      three_month_all_target: avg(txs) * 3, six_month_all_target: avg(txs) * 6,
      current_savings_amount: FUNDS[0].current_amount,
    },
  });
}

function heatmap(params) {
  const y = Number(params.get('year') ?? TY);
  const map = new Map();
  for (const t of TX) if (t.date.startsWith(`${y}-`) && typeOf(t) === 'expense') map.set(t.date, (map.get(t.date) ?? 0) + Math.abs(t.amount));
  return ok({ data: [...map].sort().map(([day, amount]) => ({ day, amount: round(amount, 2) })) });
}

// Made-up balances that only move with the generated transactions, plus the one-off of the year.
function yearlyWorth(params) {
  const y = Number(params.get('year') ?? TY);
  if (y < TY - 1) return ok({ data: null });
  const dates = [iso(y - 1, 12, 31)];
  for (let m = 1; m <= 12; m++) for (let d = 1; d <= daysIn(y, m); d++) if (iso(y, m, d) <= TODAY_ISO) dates.push(iso(y, m, d));
  const at = (date, opening, own) => round(opening + sum(TX.filter((t) => t.date <= date && own(t)).map((t) => (own === invested ? -t.amount : t.amount))), 2);
  const invested = (t) => typeOf(t) === 'investment';
  const kept = (t) => ['income', 'expense', 'investment'].includes(typeOf(t));
  const oneOff = TX.find((t) => t.is_one_off && typeOf(t) === 'income' && t.date.startsWith(`${y}-`));
  return ok({
    data: {
      year: y, currency: 'CZK', dates, cash: dates.map((d) => at(d, 60000, kept)), investments: dates.map((d) => at(d, 20000, invested)),
      starts_known: true, has_investments: true,
      largest_one_off: oneOff ? { label: oneOff.notes, amount: oneOff.amount, date: oneOff.date } : null,
    },
  });
}

function transactions(params) {
  let txs = TX;
  const f = (k) => params.get(k);
  if (f('start_date')) txs = txs.filter((t) => t.date >= f('start_date'));
  if (f('end_date')) txs = txs.filter((t) => t.date <= f('end_date'));
  if (f('account_id')) txs = txs.filter((t) => f('account_id').split(',').includes(t.account_id_fk));
  if (f('category_id')) txs = txs.filter((t) => f('category_id').split(',').map(Number).includes(t.category_id_fk));
  if (f('savings_fund_id')) txs = txs.filter((t) => t.savings_fund_id_fk === f('savings_fund_id'));
  if (f('category_type')) txs = txs.filter((t) => f('category_type').split(',').includes(typeOf(t)));
  if (f('one_off')) txs = txs.filter((t) => t.is_one_off === (f('one_off') === 'true'));
  if (f('search')) txs = txs.filter((t) => `${t.merchant ?? ''} ${t.notes ?? ''}`.toLowerCase().includes(f('search').toLowerCase()));
  if (f('merchant')) txs = txs.filter((t) => f('merchant').split(',').map(decodeURIComponent).includes(t.merchant));
  const offset = Number(f('offset') ?? 0);
  const limit = Number(f('limit') ?? 100);
  return { txs, page: txs.slice(offset, offset + limit) };
}

function merchant(params) {
  const name = params.get('name');
  const rows = TX.filter((t) => t.merchant === name && t.amount < 0);
  const of = (y) => rows.filter((t) => t.date.startsWith(`${y}-`));
  const spent = (txs) => -sum(txs.map((t) => t.counted_amount));
  const average = (txs) => (txs.length ? round(spent(txs) / txs.length, 2) : null);
  const year = of(TY);
  const expenses = sum(TX.filter((t) => t.date.startsWith(`${TY}-`) && typeOf(t) === 'expense').map((t) => -t.counted_amount));
  return ok({
    data: {
      name, year: TY, usual_category: catById.get(rows[0]?.category_id_fk)?.category_name ?? null,
      spent: year.length ? {
        total: spent(year), share: round((spent(year) / expenses) * 100, 1), count: year.length,
        per_month: round(year.length / TM, 2), average: average(year), average_last_year: average(of(TY - 1)),
      } : null,
      received: null, invested: null, net: null,
      months: Array.from({ length: TM }, (_, i) => ({ month: i + 1, spent: spent(year.filter((t) => inMonth(t, TY, i + 1))), received: 0, invested: 0 })),
      latest: rows.slice(0, 4).map((transaction) => ({ kind: 'spent', transaction })),
      aliases: name === 'Billa' ? ['BILLA PRAHA 6', 'Billa Prague 6, Prague'] : [],
    },
    base_currency: 'CZK',
  });
}

const OLD_NOTES = [
  ['Billa Prague 6, Prague', 'Billa', null, 14],
  ['Alza - phone case', 'Alza', 'phone case', 1],
  ['Alza - keyboard + cables', 'Alza', 'keyboard + cables', 1],
  ['Nandej.cz Ski goggles', 'Nandej.cz', 'Ski goggles', 1],
  ['Costa Cafe Hradcanska', 'Costa Coffee', 'Hradcanska', 3],
  ['gift for grandma', null, 'gift for grandma', 1],
].map(([note, merchantName, newNote, count]) => ({ note, merchant: merchantName, new_note: newNote, count }));

const RECURRING = [
  ['r-salary', 'a-main', 1, null, 62000, 'monthly', 10, 'Salary', true],
  ['r-rent', 'a-main', 3, null, -18500, 'monthly', 1, 'Rent', true],
  ['r-power', 'a-main', 4, null, -3100, 'monthly', 15, 'Electricity & internet', false],
  ['r-spotify', 'a-main', 11, null, -299, 'monthly', 3, 'Spotify', true],
  ['r-netflix', 'a-main', 11, null, -259, 'monthly', 12, 'Netflix', true],
  ['r-emergency', 'a-save', 12, 'f-emergency', -5000, 'monthly', 11, 'Monthly saving', true],
  ['r-etf', 'a-broker', 14, null, -8000, 'monthly', 11, 'ETF purchase', true],
  ['r-insurance', 'a-main', 7, null, -4800, 'yearly', 5, 'Health insurance', false],
].map(([id, account, cat, fund, amount, cadence, day, notes, auto]) => {
  const next = day > TD ? iso(TY, TM, day) : TM === 12 ? iso(TY + 1, 1, day) : iso(TY, TM + 1, day);
  return {
    recurring_id_pk: id, user_id_fk: USER_ID, account_id_fk: account, category_id_fk: cat, savings_fund_id_fk: fund,
    amount, cadence, next_date: cadence === 'yearly' ? iso(TY + 1, 1, day) : next, notes, is_active: true, auto_post: auto,
    amount_mode: auto ? 'exact' : 'approximate', date_mode: auto ? 'exact' : 'window', date_window_days: auto ? null : 3,
    match_keyword: null, created_at: CREATED, updated_at: CREATED,
  };
});

function budget(params) {
  const y = Number(params.get('year') ?? TY);
  const m = Number(params.get('month') ?? TM);
  const txs = monthTx(y, m);
  const actual = (ids) => round(sum(txs.filter((t) => ids.includes(t.category_id_fk)).map((t) => Math.abs(t.amount))), 2);
  const row = (name, amount, ids, extra = {}) => {
    const a = actual(ids);
    return { name, amount, actual_amount: a, difference_pct: amount ? round(((a - amount) / amount) * 100, 1) : null, category_ids: ids, tags: [], fund_ids: [], include_in_total: true, ...extra };
  };
  const income = [row('Salary', 62000, [1]), row('Side projects', 5000, [2])];
  const expense = [row('Rent', 18500, [3]), row('Utilities', 3200, [4]), row('Groceries', 7500, [5]), row('Transport', 1800, [6]), row('Eating out', 3000, [8]), row('Fun & shopping', 4500, [9, 10, 11])];
  const savings = [row('Emergency fund', 5000, [12], { fund_ids: ['f-emergency'] }), row('Japan trip', 3000, [13], { fund_ids: ['f-travel'] })];
  const invest = [row('ETF investing', 8000, [14])];
  const tot = (rows, k) => round(sum(rows.map((r) => r[k] ?? 0)), 2);
  const [ti, te, ts, tv] = [income, expense, savings, invest].map((r) => tot(r, 'amount'));
  const [ai, ae, as, av] = [income, expense, savings, invest].map((r) => tot(r, 'actual_amount'));
  return ok({
    summary: {
      total_income: ti, total_expense: te, total_savings: ts, total_investments: tv, remaining_budget: ti - te - ts - tv,
      actual_income: ai, actual_expense: ae, actual_savings: as, actual_investments: av,
      actual_from_funds: 2500, actual_remaining: round(ai + 2500 - ae - as - av, 2),
    },
    income_rows: income, expense_rows: expense, savings_rows: savings, investment_rows: invest,
    unplanned_rows: [{ category_id: 7, name: 'Health', group: 'expense', actual_amount: actual([7]), transaction_count: txs.filter((t) => t.category_id_fk === 7).length }].filter((r) => r.actual_amount > 0),
    fixed_rows: RECURRING.filter((r) => r.cadence === 'monthly').map((r) => {
      const day = Number(r.next_date.slice(8));
      const done = y < TY || (y === TY && m < TM) || (y === TY && m === TM && day <= TD);
      const grp = { income: 'income', saving: 'saving', investment: 'investment' }[catById.get(r.category_id_fk).type] ?? 'expense';
      return {
        recurring_id: r.recurring_id_pk, name: r.notes, group: grp, occurrence_date: iso(y, m, day), planned_amount: Math.abs(r.amount),
        actual_amount: done ? Math.abs(r.amount) : null, status: done ? 'done' : day - TD <= 3 && m === TM ? 'due' : 'upcoming', approximate: r.amount_mode === 'approximate',
      };
    }),
  });
}

function netWorth() {
  const dates = [];
  const values = [];
  const end = sum(ACCOUNTS.map((a) => a.current_balance_base));
  for (let i = 365; i >= 0; i -= 7) {
    const d = new Date(Date.UTC(TY, TM - 1, TD - i));
    dates.push(d.toISOString().slice(0, 10));
    values.push(round(end * (0.55 + 0.45 * ((365 - i) / 365)) + Math.sin(i / 20) * 6000, 2));
  }
  return ok({ data: { dates, net_worth: values, base_currency: 'CZK', investments: { total_value: 214500, synced_at: `${TODAY_ISO}T07:30:00Z`, is_stale: false } } });
}

const PROFILE = {
  id: USER_ID, aud: 'authenticated', role: 'authenticated', is_anonymous: false, email: 'alex@example.com',
  email_confirmed_at: CREATED, email_change_sent_at: null, new_email: null, phone: null, phone_confirmed_at: null, new_phone: null,
  created_at: CREATED, updated_at: CREATED, last_sign_in_at: `${TODAY_ISO}T08:00:00Z`, confirmed_at: CREATED,
  confirmation_sent_at: null, recovery_sent_at: null, invited_at: null, app_metadata: { provider: 'email' },
  user_metadata: { full_name: 'Alex Novak', currency: 'CZK', locale: 'en-US' },
  identities: [], factors: [], action_link: null,
};

const FEATURES = ['screenshot_import', 'statement_import', 't212_integration', 'recurring_matching', 'market_data'].map((key) => ({
  feature_key: key, feature_name: key, feature_description: null, is_enabled: true,
}));

// [ticker, quantity, avg price, current price, quote currency]; prices in the quote currency.
// key, name, pieces, value, paid, index it moves like, target %
const HOLDINGS = [
  ['t212:CSPX', 'iShares Core S&P 500', 9, 119160, 106650, 'sp500', 30],
  ['t212:VWCE', 'Vanguard FTSE All-World', 42, 111510, 97020, 'all_world', 40],
  ['t212:EUNL', 'iShares Core MSCI World', 18, 41220, 37440, 'world', 15],
  ['t212:AAPL', 'Apple', 6, 30125, 25861, 'sp500', 5],
  ['t212:IWDA', 'iShares Core MSCI World', 11, 25630, 23650, 'world', 5],
  ['manual:h-cez', 'ČEZ', 20, 20240, 21600, 'europe', 5],
].map(([key, name, quantity, value, cost, movesLike, target]) => ({
  key, source: key.split(':')[0], name, ticker: key === 'manual:h-cez' ? 'CEZ' : key.split(':')[1], isin: null, quantity,
  price: round(value / quantity, 2), value, cost, gain: value - cost, gain_pct: ((value - cost) / cost) * 100,
  moves_like: movesLike, target_pct: target,
}));

// ---------------------------------------------------------------- shared costs

const PEOPLE = [
  ['p-tomas', 'Tomáš Novák'], ['p-klara', 'Klára'], ['p-petr', 'Petr'], ['p-jana', 'Jana'], ['p-martin', 'Martin'], ['p-eva', 'Eva'],
].map(([person_id, person_name]) => ({ person_id, person_name }));

const openCost = (id, person, direction, amount, date, label, notes, category, paid) => ({
  shared_cost_id: id, person, direction, currency: 'CZK', amount, open_amount: amount, cost_date: date, label, notes,
  category_id: category, transaction_id: paid ? `tx-${id}` : null, transaction_amount: paid,
});
const OPEN_COSTS = [
  openCost('s-1', 'p-tomas', 'owed_to_me', 450, iso(TY, TM, 11), 'Pho Saigon', 'Dinner', 8, 900),
  openCost('s-2', 'p-tomas', 'owed_to_me', 250, iso(TY, TM, 9), 'Cinema', 'Two tickets', 9, 500),
  openCost('s-3', 'p-klara', 'owed_to_me', 1150, iso(TY, TM - 1, 28), 'Train to Brno', null, 6, 2300),
  openCost('s-4', 'p-petr', 'i_owe', 320, iso(TY, TM, 3), 'Taxi home', null, null, null),
];

function sharedBalances() {
  return PEOPLE.flatMap((person) => {
    const costs = OPEN_COSTS.filter((c) => c.person === person.person_id);
    if (costs.length === 0) return [];
    return [{
      ...person, direction: costs[0].direction, currency: 'CZK', open_amount: sum(costs.map((c) => c.open_amount)),
      cost_count: costs.length, oldest_date: costs.map((c) => c.cost_date).sort()[0], label: costs.length === 1 ? costs[0].label : '',
    }];
  });
}

const SHARED_OVERVIEW = {
  people: PEOPLE,
  totals: [{ currency: 'CZK', owed_to_me: 1850, people_owing: 2, i_owe: 320, people_owed: 1, paid_back_recently: 2400 }],
  balances: sharedBalances(),
  settled: PEOPLE.slice(3),
  last_settled_on: iso(TY, TM, 2),
};

const sharedPerson = (person) => ({
  ...person,
  balances: sharedBalances().filter((b) => b.person_id === person.person_id),
  open_costs: OPEN_COSTS.filter((c) => c.person === person.person_id),
  history: person.person_id === 'p-tomas' ? [
    { payback_id: 'b-1', direction: 'received', currency: 'CZK', amount: 380, paid_on: iso(TY, TM - 1, 20), transaction_id: 't-1', account_name: 'Main account', labels: ['Bowling'] },
    { payback_id: 'b-2', direction: 'received', currency: 'CZK', amount: 600, paid_on: iso(TY, TM - 2, 14), transaction_id: null, account_name: null, labels: ['Groceries', 'Fuel'] },
  ] : [],
});

const PAYMENT_DETAILS = { iban: 'CZ6508000000192000145399', payee_name: 'Demo User' };

function paymentRequest(person) {
  const amount = sharedBalances().find((b) => b.person_id === person.person_id)?.open_amount ?? 0;
  const labels = OPEN_COSTS.filter((c) => c.person === person.person_id).map((c) => c.label).join(', ');
  return {
    ...person, amount, currency: 'CZK', payment_message: labels, payment_details: PAYMENT_DETAILS,
    spayd: `SPD*1.0*ACC:${PAYMENT_DETAILS.iban}*AM:${amount.toFixed(2)}*CC:CZK*MSG:${labels.toUpperCase()}`,
  };
}

/** Tomáš paying everything back at once: the only suggestion there is. */
function paybackSuggestions(params) {
  const costs = OPEN_COSTS.filter((c) => c.person === 'p-tomas');
  return Number(params.get('amount')) === 700 ? [{ ...PEOPLE[0], currency: 'CZK', amount: 700, costs }] : [];
}

const taxLot = (bought_on, tax_free_from, quantity, unit_cost) =>
  ({ bought_on, tax_free_from, tax_free: tax_free_from <= TODAY_ISO, quantity, unit_cost });
const TAX_OVERVIEW = {
  year: TY, limit: 100000, tax_rate: 0.15, sold: 38400, gain: 4100, taxed_gain: 0, purchases: 'complete',
  next_tax_free: [
    { date: '2026-11-09', ticker: 'VWCE', quantity: 10, value: 26550 },
    { date: '2027-01-17', ticker: 'CSPX', quantity: 3, value: 39720 },
    { date: '2027-06-13', ticker: 'VWCE', quantity: 12, value: 31860 },
  ],
  holdings: [
    {
      key: 't212:VWCEd_EQ', ticker: 'VWCE', name: 'Vanguard FTSE All-World (Acc)', price: 2655, value: 111510, purchases: 'complete',
      lots: [
        taxLot('2023-02-08', '2026-02-11', 12, 1950), taxLot('2023-11-06', '2026-11-09', 10, 2200),
        taxLot('2024-06-10', '2027-06-13', 12, 2450), taxLot('2025-05-12', '2028-05-15', 8, 2777.5),
      ],
    },
    {
      key: 't212:CSPXl_EQ', ticker: 'CSPX', name: 'iShares Core S&P 500 (Acc)', price: 13240, value: 39720, purchases: 'complete',
      lots: [taxLot('2024-01-12', '2027-01-17', 3, 11200)],
    },
  ],
  t212: { available: true, connected: true, orders_error: null, reading: false },
};

// ---------------------------------------------------------------- router

/** Returns the JSON body for a request, or undefined when the endpoint isn't mocked. */
// Month-end levels of six made-up indexes that mostly move together, with dips in 2020 and 2022.
function indexHistory() {
  const random = rng(41);
  const normal = () => Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random());
  // key: [monthly growth, own ups and downs, falls in 2008, 2020 and 2022, months back to even]
  const indexes = {
    all_world: [0.0062, 0.006, [0.5838, 0.27, 0.18], [70, 8.1, 14.2]],
    world: [0.0066, 0.005, [0.5746, 0.27, 0.17], [70, 7.9, 13.6]],
    sp500: [0.0085, 0.009, [0.5491, 0.26, 0.18], [54, 6.2, 15.1]],
    europe: [0.0042, 0.014, [0.6299, 0.31, 0.22], [78, 12.4, 14.8]],
    emerging: [0.0033, 0.024, [0.6525, 0.26, 0.24], [120, 9.5, 31.0]],
    pacific: [0.0038, 0.015, [0.5488, 0.24, 0.2], [80, 8.8, 20.3]],
  };
  const months = Array.from({ length: (TY - 2015) * 12 + 10 }, (_, i) => `${2015 + Math.floor(i / 12)}-${pad((i % 12) + 1)}`);
  const shared = months.map((month) => 0.032 * normal() + ({ '2020-02': -0.09, '2020-03': -0.11, '2020-04': 0.09, '2022-06': -0.07, '2022-09': -0.06 }[month] ?? 0));
  const levels = Object.fromEntries(Object.entries(indexes).map(([key, [growth, own]]) => {
    let level = 2000;
    return [key, months.map((_, i) => +(level *= 1 + growth + shared[i] + own * normal()).toFixed(3))];
  }));
  const crashes = ['2008', '2020', '2022'].map((key, i) => ({
    key, currency: i === 0 ? 'USD' : 'CZK',
    falls: Object.fromEntries(Object.entries(indexes).map(([index, [, , falls, back]]) => [index, { fall: falls[i], months_to_recover: back[i] }])),
  }));
  return { currency: 'CZK', months, levels, crashes };
}

/** Five years of made-up monthly values for the Modeling tab. */
function model() {
  const months = Array.from({ length: 61 }, (_, i) => {
    const d = new Date(Date.UTC(2021, 8 + i, 1));
    return d.toISOString().slice(0, 7);
  });
  const outcome = (seed, growth, swing, yearly, fall) => {
    const random = rng(seed);
    let value = 30000;
    const values = months.map((_, i) => (i === 0 ? value : (value *= 1 + growth + (random() - 0.5) * swing)));
    return { values: values.map(Math.round), paid: 30000, yearly_return: yearly, worst_fall: fall };
  };
  return {
    currency: 'CZK', months, monthly: false, limited_by: null, stocks: [],
    idea: outcome(7, 0.012, 0.09, 0.158, 0.27), portfolio: outcome(11, 0.009, 0.06, 0.108, 0.16),
    left_out: ['MWEQ'], all_world: outcome(13, 0.008, 0.05, 0.098, 0.15),
    savings: outcome(1, 0.00327, 0, 0.04, 0), savings_rate: 0.04,
  };
}

export function respond(method, path, params) {
  const p = path.replace(/\/+$/, '') || '/';
  if (p === '/investments/model') return ok({ data: model() });
  if (method !== 'GET') return ok({ data: null });

  const person = PEOPLE.find((x) => p.startsWith(`/shared-costs/people/${x.person_id}`));
  if (person) return ok({ data: p.endsWith('/request') ? paymentRequest(person) : sharedPerson(person) });

  switch (p) {
    case '/health': return { status: 'ok' };
    case '/profile/me': return ok({ data: PROFILE });
    case '/features': return ok({ data: FEATURES, count: FEATURES.length });
    case '/categories': return ok({ data: CATEGORIES, count: CATEGORIES.length });
    case '/accounts': return ok({ data: ACCOUNTS });
    case '/account-groups': return ok({ data: GROUPS, count: GROUPS.length });
    case '/funds': return ok({ data: FUNDS, count: FUNDS.length });
    case '/tags': return ok({ data: TAGS, count: TAGS.length });
    case '/summary': return summary(params);
    case '/monthly/analytics': return monthly(params);
    case '/monthly/forecast': return forecast(params);
    case '/yearly/analytics': return yearly(params);
    case '/yearly/emergency-fund': return emergency(params);
    case '/yearly/heatmap': return heatmap(params);
    case '/yearly/worth': return yearlyWorth(params);
    case '/net-worth': return netWorth();
    case '/budgets': return budget(params);
    case '/transactions/years': return ok({ years: [TY, TY - 1] });
    case '/transactions/description-index': {
      // Plain lowercase stands in for normalize_merchant: the fixture notes have no diacritics or noise.
      const byKey = new Map();
      for (const tx of TX) {
        const text = tx.merchant ?? tx.notes;
        if (!text) continue;
        const key = text.toLowerCase().replace(/[^a-z]+/g, ' ').trim();
        const e = byKey.get(key) ?? { key, text, is_merchant: tx.merchant !== null, aliases: [], count: 0, last_used: tx.date, categories: {}, accounts: {} };
        e.count += 1;
        if (tx.date > e.last_used) e.last_used = tx.date;
        e.categories[tx.category_id_fk] = (e.categories[tx.category_id_fk] ?? 0) + 1;
        e.accounts[tx.account_id_fk] = (e.accounts[tx.account_id_fk] ?? 0) + 1;
        byKey.set(key, e);
      }
      return ok({ data: [...byKey.values()].sort((a, b) => b.count - a.count) });
    }
    case '/transactions': { const { txs, page } = transactions(params); return ok({ data: page, count: txs.length }); }
    case '/transactions/summary': {
      const { txs } = transactions(params);
      let day_totals = null;
      if (params.get('by_day') === 'true') {
        day_totals = {};
        for (const t of txs) if (typeOf(t) !== 'exclude') day_totals[t.date] = round((day_totals[t.date] ?? 0) + t.amount, 2);
      }
      return ok({ count: txs.length, total_amount: round(sum(txs.map((t) => t.amount)), 2), base_currency: 'CZK', day_totals });
    }
    case '/merchants': {
      const counts = new Map();
      for (const tx of TX) if (tx.merchant) counts.set(tx.merchant, (counts.get(tx.merchant) ?? 0) + 1);
      return ok({ data: [...counts].sort().map(([name, count]) => ({ name, count, aliases: [] })), count: counts.size });
    }
    case '/merchants/detail': return merchant(params);
    case '/merchants/old-notes': return ok({ data: OLD_NOTES, count: OLD_NOTES.length });
    case '/recurring': {
      const monthlyIncome = sum(RECURRING.filter((r) => r.amount > 0 && r.cadence === 'monthly').map((r) => r.amount));
      const monthlyExpense = sum(RECURRING.filter((r) => r.amount < 0 && r.cadence === 'monthly').map((r) => -r.amount)) + 400;
      return ok({ data: RECURRING, count: RECURRING.length, summary: { monthly_total: monthlyExpense, monthly_income: monthlyIncome, monthly_expense: monthlyExpense, annual_total: monthlyExpense * 12, base_currency: 'CZK' } });
    }
    case '/recurring/notifications': return ok({ data: [], count: 0, suggestions: [], matched_now: 0 });
    case '/shared-costs': return ok({ data: SHARED_OVERVIEW });
    case '/shared-costs/payment-details': return ok({ data: PAYMENT_DETAILS });
    case '/shared-costs/payback-suggestions': return ok({ data: paybackSuggestions(params) });
    case '/dividends': return ok({
      data: {
        weighted_avg_yield: 3.1, annual_income: 9145, monthly_income: 762, portfolio_value: 295000,
        rows: [
          { ticker: 'VHYL', weight_pct: 40, dividend_yield: 0.8, yield_frequency: 'quarterly' },
          { ticker: 'SCHD', weight_pct: 30, dividend_yield: 0.9, yield_frequency: 'quarterly' },
          { ticker: 'O', weight_pct: 15, dividend_yield: 0.45, yield_frequency: 'monthly' },
          { ticker: 'MSFT', weight_pct: 15, dividend_yield: 0.2, yield_frequency: 'quarterly' },
        ],
      },
    });
    case '/investments/index-history': return ok({ data: indexHistory() });
    case '/investments': return ok({
      data: {
        currency: 'CZK', total_value: sum(HOLDINGS.map((h) => h.value)), cash: 0, total_cost: sum(HOLDINGS.map((h) => h.cost)), holdings: HOLDINGS,
        t212: { available: true, connected: true, last_synced_at: `${TODAY_ISO}T07:30:00Z`, status: 'ok' },
      },
    });
    case '/investments/performance': {
      // A year with 5 000 Kč paid in every month: the portfolio ends up ~12 % against an index up ~10 %.
      const last = 365;
      const series = Array.from({ length: last + 1 }, (_, i) => {
        const date = new Date(Date.UTC(TY, TM - 1, TD - last + i)).toISOString().slice(0, 10);
        const deposits = 250000 + Math.floor((i / last) * 12) * 5000;
        return {
          date, cash: 0, net_deposits: deposits,
          value: round(deposits + 12000 + (i / last) * 25885 + Math.sin(i / 20) * 2600 * (1 - i / last), 2),
          twr_index: round(100 + (i / last) * 12.1 + Math.sin(i / 25) * 2.4 * (1 - i / last), 4),
          benchmark_index: round(100 + (i / last) * 10.4 + Math.sin(i / 40) * 1.2 * (1 - i / last), 4),
        };
      });
      const income = Array.from({ length: 6 }, (_, i) => {
        const d = new Date(Date.UTC(TY, TM - 6 + i, 1));
        return { month: d.toISOString().slice(0, 7), interest: 140 + i * 12, fees: i === 2 ? -45 : 0 };
      });
      return ok({
        data: {
          currency: 'CZK', span: '1y', start_date: series[0].date, end_date: series[last].date, tracking_since: iso(TY - 2, TM, 1), years: [TY - 1, TY - 2],
          value: 347885, net_deposits: 310000, total_gain: 37885, xirr_all_time: 0.086, twr: 0.121, twr_annualized: null,
          span_days: last, period_gain: 25885, max_drawdown: -0.078, volatility: 0.133, sharpe: 0.61, risk_free_rate: 0.04,
          risk_samples: 252, risk_reliable: true, benchmark_key: 'all_world', benchmark_return: 0.104, benchmarks: [],
          gain_split: { price: 38395, fx: -1410, realized: null, interest: 945, fees: -45, other: 0, total: 37885 },
          income, interest_total: 945, fees_total: -45, series,
        },
      });
    }
    case '/investments/tax/overview': return ok({ data: TAX_OVERVIEW });
    case '/statement-import/batches': return ok({
      data: [{ import_batch_id_pk: 'b-1', account_id_fk: 'a-main', file_name: 'statement-september.csv', preset: 'Generic CSV', mapping_json: null, row_count: 64, date_from: iso(TY, TM - 1 || 1, 1), date_to: iso(TY, TM - 1 || 1, 28), created_at: `${iso(TY, TM, 2)}T18:00:00Z` }],
    });
    default: return undefined;
  }
}

/** A JWT the app accepts as a live session: it only decodes the payload to read `exp`. */
export function fakeToken() {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: USER_ID, exp: 4102444800 })}.sig`;
}

export { USER_ID };
