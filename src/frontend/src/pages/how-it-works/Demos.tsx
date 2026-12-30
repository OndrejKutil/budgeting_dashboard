import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/**
 * The looping pictures on How it works, drawn in code with made-up figures. The loops are in
 * index.css (`hiw-*`); with reduced motion every part simply shows its finished state.
 */

function Card({ label, title, children }: { label: string; title: string; children: ReactNode }) {
  return (
    <div role="img" aria-label={label} className="rounded-2xl border border-border p-6">
      <div aria-hidden="true" className="space-y-4">
        <p className="text-[0.8125rem] text-muted-foreground">{title}</p>
        {children}
      </div>
    </div>
  );
}

function Value({ step, label, value }: { step: string; label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="min-h-[2.25rem] border-b border-foreground/20 py-1.5 text-[0.9375rem]">
        <span className={cn('block', step)}>{value}</span>
      </p>
    </div>
  );
}

export function RecordDemo() {
  return (
    <Card title="Add transaction" label="Adding a payment: 420 Kč at Billa, category Groceries. It then appears in the list.">
      <p className="hiw-in-1 text-4xl font-light tracking-[-0.03em] tabular-nums">−420 Kč</p>
      <Value step="hiw-in-2" label="Merchant" value="Billa" />
      <Value step="hiw-in-3" label="Category" value="Groceries" />
      <div className="hiw-in-4 flex justify-between gap-4 border-b border-border py-2 text-[0.9375rem]">
        <span>
          Billa
          <span className="block text-[0.8125rem] text-muted-foreground">Today · Groceries · Main account</span>
        </span>
        <span className="whitespace-nowrap tabular-nums">−420 Kč</span>
      </div>
    </Card>
  );
}

export function SaveDemo() {
  return (
    <Card
      title="Add transaction, from your everyday account"
      label="Saving 5 000 Kč: pick a Saving category and the Emergency fund. The fund grows and it counts as saved this month."
    >
      <p className="hiw-in-1 text-4xl font-light tracking-[-0.03em] tabular-nums">−5 000 Kč</p>
      <Value step="hiw-in-2" label="Category" value="Monthly Saving (a Saving category)" />
      <Value step="hiw-in-3" label="Savings Fund" value="Emergency fund" />
      <div className="flex justify-between gap-4 text-[0.9375rem]">
        <span>Emergency fund</span>
        <span className="hiw-in-4 tabular-nums text-success">+5 000 Kč</span>
      </div>
      <div className="h-[3px] bg-border">
        <div className="hiw-fund h-full bg-success" />
      </div>
      <p className="hiw-in-5 text-[0.8125rem] text-muted-foreground">Counts as saved this month.</p>
    </Card>
  );
}

/** One month as a waterfall. `left` and `width` are percent of the income of 30 000. */
const MONTH = [
  { label: 'Income', sub: 'What you earned', amount: '30 000 Kč', left: 0, width: 100, color: 'bg-[hsl(var(--chart-income))]' },
  { label: '− Expenses', sub: 'What you spent', amount: '18 000 Kč', left: 40, width: 60, color: 'bg-[hsl(var(--chart-expense))]' },
  { label: '− Investments', sub: 'Sent to investing', amount: '3 000 Kč', left: 30, width: 10, color: 'bg-[hsl(var(--chart-investment))]' },
  { label: '= Profit', sub: 'Before savings', amount: '9 000 Kč', left: 0, width: 30, color: 'bg-foreground' },
  { label: '− Saved', sub: '5 000 into funds, 2 000 taken out', amount: '3 000 Kč', left: 20, width: 10, color: 'bg-[hsl(var(--chart-savings))]' },
  { label: '= Cash flow', sub: 'Change in everyday money', amount: '6 000 Kč', left: 0, width: 20, color: 'bg-foreground' },
];

/** The running total above the bars: one stage for each bar, shown as the bar appears. */
const STAGES = [
  { label: 'Income', value: '30 000 Kč', sub: 'Everything you earned' },
  { label: 'After expenses', value: '12 000 Kč', sub: '− 18 000 spent' },
  { label: 'After investments', value: '9 000 Kč', sub: '− 3 000 invested' },
  { label: '= Profit', value: '9 000 Kč', sub: 'What is left before savings' },
  { label: 'After saving', value: '6 000 Kč', sub: '− 3 000 saved' },
  { label: '= Cash flow', value: '6 000 Kč', sub: 'Change in your everyday money' },
];

export function ExampleMonth() {
  return (
    <>
      {/* Decorative: the list below holds the same figures for screen readers. */}
      <div aria-hidden="true" className="mt-5 grid">
        {STAGES.map((stage, index) => (
          <div key={stage.label} className={cn('[grid-area:1/1]', `hiw-count-${index + 1}`)}>
            <p className="text-sm text-primary-text">{stage.label}</p>
            <p className="text-[3rem] font-light leading-tight tracking-[-0.035em] tabular-nums sm:text-[3.5rem]">{stage.value}</p>
            <p className="text-sm text-muted-foreground">{stage.sub}</p>
          </div>
        ))}
      </div>
      <ul className="mb-5 mt-4">
        {MONTH.map((row, index) => (
          <li
            key={row.label}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-5 gap-y-2 border-b border-border py-3 sm:grid-cols-[14rem_minmax(0,1fr)_6rem]"
          >
            <div>
              <p>{row.label}</p>
              <p className="text-[0.8125rem] text-muted-foreground">{row.sub}</p>
            </div>
            <div aria-hidden="true" className="relative order-last col-span-2 h-[1.375rem] sm:order-none sm:col-span-1">
              <div
                className={cn('absolute inset-y-0 origin-left rounded', `hiw-bar-${index + 1}`, row.color)}
                style={{ left: `${row.left}%`, width: `${row.width}%` }}
              />
            </div>
            <p className="whitespace-nowrap text-right text-[0.9375rem] tabular-nums">{row.amount}</p>
          </li>
        ))}
      </ul>
    </>
  );
}
