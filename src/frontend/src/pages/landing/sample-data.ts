/**
 * One invented month (January 2026) behind the whole landing page. Every total is derived from
 * the parts below, so the pictures and the sentences always reconcile.
 */
export const SAMPLE_MONTH = { name: 'January', year: 2026, days: 31 } as const;

const INCOME = { Salary: 30000, 'Side work': 2491 };
export const expenses = {
  Rent: 7200,
  Groceries: 3650,
  Utilities: 1890,
  Transport: 1450,
  'Eating out': 1280,
  'Everything else': 3209,
};
export const savings = { 'Emergency reserve': 5000, Vacation: 2975 };

const sum = (record: Record<string, number>) => Object.values(record).reduce((total, value) => total + value, 0);

export const income = sum(INCOME);
export const spent = sum(expenses);
export const saved = sum(savings);
/** No investments in the sample month. */
export const cashFlow = income - spent - saved;

/** Spending per day of the month (index 0 is the 1st): rent first, then uneven steps. */
const DAILY_SPENDING = [
  7200, 340, 0, 412, 0, 1890, 285, 0, 330, 215, 0, 540, 1150, 0, 420, 380, 0, 705, 160, 0, 1450, 310, 0, 628, 1059, 0, 275,
  520, 0, 410, 0,
];

const cumulative = (values: number[]) => {
  let running = 0;
  return values.map((value) => (running += value));
};

/** Cumulative spending, day by day. */
export const dailyCumulative = cumulative(DAILY_SPENDING);

/** Six-month average, cumulative: a smooth line from the usual rent-day jump to its month-end total. */
const AVERAGE_FIRST_DAY = 7000;
const AVERAGE_TOTAL = 20400;
export const averageCumulative = Array.from({ length: SAMPLE_MONTH.days }, (_, index) =>
  Math.round(AVERAGE_FIRST_DAY + (AVERAGE_TOTAL - AVERAGE_FIRST_DAY) * Math.pow(index / (SAMPLE_MONTH.days - 1), 0.92)),
);

/** The days a visitor can press, each with the last things paid by then. Amounts match DAILY_SPENDING. */
export const SAMPLE_DAYS = [
  {
    weekday: 'Sat',
    day: 10,
    rows: [
      { name: 'Café', note: 'Eating out, today', amount: 215 },
      { name: 'Groceries', note: 'Yesterday', amount: 330 },
      { name: 'Lunch', note: 'Eating out, Wednesday', amount: 285 },
    ],
  },
  {
    weekday: 'Tue',
    day: 20,
    rows: [
      { name: 'Pharmacy', note: 'Yesterday', amount: 160 },
      { name: 'Groceries', note: 'Sunday', amount: 705 },
      { name: 'Groceries', note: 'Friday', amount: 380 },
    ],
  },
  {
    weekday: 'Sat',
    day: 31,
    rows: [
      { name: 'Groceries', note: 'Yesterday', amount: 410 },
      { name: 'Cinema', note: 'Wednesday', amount: 520 },
      { name: 'Lunch', note: 'Eating out, Tuesday', amount: 275 },
    ],
  },
];

const NUMBER = new Intl.NumberFormat('cs-CZ');
const AXIS = new Intl.NumberFormat('cs-CZ', { notation: 'compact', maximumFractionDigits: 1 });

export const formatNumber = (value: number) => NUMBER.format(value);
/** Amount followed by "Kč", joined by a no-break space. */
export const formatKc = (value: number) => `${NUMBER.format(value)}\u00a0Kč`;
export const formatAxis = (value: number) => AXIS.format(value);
