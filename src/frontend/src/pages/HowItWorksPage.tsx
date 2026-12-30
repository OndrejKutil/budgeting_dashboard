import { useEffect, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { PublicLayout, PublicPageTitle } from '@/components/public/PublicLayout';
import { ExampleMonth, RecordDemo, SaveDemo } from './how-it-works/Demos';

/** Each figure the app shows, with the formula the backend uses for it. */
const FIGURES = [
  {
    title: 'Income',
    description:
      'The money you actually earned in the period. Withdrawals from savings funds are left out, because they move money you already had rather than add new money.',
    formula: 'Income transactions − savings withdrawals',
  },
  {
    title: 'Expenses',
    description:
      'Spending only. Money put into savings and investment purchases are tracked separately, so they do not blur your everyday cost of living.',
    formula: 'Sum of expense transactions',
  },
  {
    title: 'Saved',
    description:
      'Your net savings movement: positive when you put more into savings funds than you took out, negative when withdrawals were higher.',
    formula: 'Savings contributions − savings withdrawals',
  },
  {
    title: 'Profit',
    description:
      'What remains of your income after expenses and investments. It is calculated before savings movements, which is why it can differ from Cash flow.',
    formula: 'Income − Expenses − Investments',
  },
  {
    title: 'Cash flow',
    description:
      'The net change in your everyday money. It includes savings movements: putting money aside lowers it, taking money out of savings raises it.',
    formula: 'Income − Expenses − Investments − Saved',
  },
];

/** The savings-fund guide, step by step. Linked from the Funds page as /how-it-works#savings-funds. */
const FUND_STEPS = [
  {
    title: 'Create a fund',
    description:
      'On the Funds page, choose Create Fund and give it a name, such as Vacation or Emergency reserve. A target amount is optional: set one to see progress towards it, or leave it at 0 for an open-ended fund.',
  },
  {
    title: 'Put money in',
    description:
      'Add a normal transaction with a category of the Saving type, the account the money leaves from, and the fund in the Savings Fund field. The account balance goes down and the fund grows by the same amount.',
  },
  {
    title: 'Take money out',
    description:
      'Add a transaction and switch the entry type to From fund. Pick the fund and the account the money goes back to. It is recorded under the Savings Funds Withdrawal category, so it does not count as new income.',
  },
  {
    title: 'Track progress',
    description:
      'Each fund shows its current amount, how close it is to its target, and how much went in or out over the last 30 days. The fund balance is simply everything put in minus everything taken out.',
  },
  {
    title: 'Retire a fund',
    description:
      'A fund can only be deleted once its balance is 0, so take the money out first. A fund with past transactions is then deactivated instead of deleted, so your history and analytics stay intact; a fund that was never used is deleted for good.',
  },
];

const FUND_TIPS = [
  'A fund is a label on your money, not a separate account. It tracks how much of your money is set aside for a purpose, even when it sits in the same bank account as everything else.',
  'Money in funds still counts towards your Liquid Cash. Moving money into or out of a fund changes account balances, but not your total.',
  'To save automatically, create a recurring template with a Saving category and a fund selected, and turn on Post automatically. Each time it is posted, the fund grows, and you get a notification you can review or ignore.',
  'Keep the Savings Funds Withdrawal and Exclude categories as they are. The app finds them by name, so renaming or deleting them breaks withdrawals and transfers.',
  'Moving money between two of your own accounts is a Transfer, not a saving. It creates two transactions in the Exclude category, which the income, expense and savings figures ignore.',
];

const SECTIONS = [
  ['accounts', 'Accounts'],
  ['transactions', 'Transactions'],
  ['save', 'Save'],
  ['plan', 'Plan'],
  ['read', 'Read the month'],
  ['figures', 'How figures are calculated'],
] as const;

const SAMPLE_ACCOUNTS = [
  { name: 'Main account', type: 'Checking', balance: '24 000 Kč' },
  { name: 'Cash', type: 'Cash', balance: '1 200 Kč' },
];

const textLink =
  'text-foreground underline decoration-foreground/30 underline-offset-4 transition-colors hover:decoration-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

function Step({ id, number, title, text, children, extra }: {
  id: string;
  number: number;
  title: string;
  text: string;
  children: ReactNode;
  extra?: ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="grid scroll-mt-8 items-center gap-x-12 gap-y-6 border-t border-border py-10 md:grid-cols-2">
      <div>
        <p className="text-sm text-primary-text">Step {number}</p>
        <h2 id={`${id}-title`} className="mt-3 text-[1.75rem] font-light leading-tight tracking-[-0.02em]">{title}</h2>
        <p className="mt-3 text-[0.9375rem] leading-relaxed text-muted-foreground">{text}</p>
        {extra}
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

function Screenshot({ name, alt }: { name: string; alt: string }) {
  return (
    <img
      src={`/landing/${name}.webp`}
      alt={alt}
      width={1040}
      height={900}
      loading="lazy"
      className="h-auto w-full rounded-2xl border border-border"
    />
  );
}

function Fold({ id, title, open, onToggle, children }: {
  id?: string;
  title: string;
  open?: boolean;
  onToggle?: (open: boolean) => void;
  children: ReactNode;
}) {
  return (
    <details
      id={id}
      open={open}
      onToggle={onToggle && ((event) => onToggle(event.currentTarget.open))}
      className="group scroll-mt-8 border-b border-border"
    >
      <summary className="flex cursor-pointer list-none items-center gap-2 py-4 text-[1.0625rem] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <ChevronRight className="h-4 w-4 transition-transform group-open:rotate-90" aria-hidden="true" />
        {title}
      </summary>
      <div className="pb-6">{children}</div>
    </details>
  );
}

export default function HowItWorksPage() {
  const [guideOpen, setGuideOpen] = useState(() => window.location.hash === '#savings-funds');

  // Lazy-loaded page: redo the browser's jump to #savings-funds once the section exists.
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (id) document.getElementById(id)?.scrollIntoView();
  }, []);

  return (
    <PublicLayout>
      <div className="max-w-[65rem]">
        <PublicPageTitle title="How it works" lead="Five steps, repeated every month. The pictures use made-up data." />

        <nav aria-label="On this page" className="mb-2 mt-7 flex flex-wrap gap-x-6 gap-y-2 text-sm">
          {SECTIONS.map(([id, label], index) => (
            <a key={id} href={`#${id}`} className={textLink}>
              {index < 5 ? `${index + 1} ${label}` : label}
            </a>
          ))}
        </nav>

        <Step
          id="accounts"
          number={1}
          title="Add your accounts"
          text="Add the accounts you spend from: bank, card, cash. Start each with what is in it today. You do not need to add a savings account."
        >
          <ul className="rounded-2xl border border-border px-5 pb-3 pt-1">
            {SAMPLE_ACCOUNTS.map((account) => (
              <li key={account.name} className="flex justify-between gap-4 border-b border-border py-3 text-[0.9375rem]">
                <span>
                  {account.name}
                  <span className="block text-[0.8125rem] text-muted-foreground">{account.type}</span>
                </span>
                <span className="whitespace-nowrap tabular-nums">{account.balance}</span>
              </li>
            ))}
          </ul>
        </Step>

        <Step
          id="transactions"
          number={2}
          title="Record what happens"
          text="Type a payment in, import a bank statement, or let rent and salary post themselves. The category decides whether it counts as income, spending, saving or investing."
        >
          <RecordDemo />
        </Step>

        <Step
          id="save"
          number={3}
          title="Save into a fund"
          text="A fund is what money is for: an emergency reserve, a holiday. The money stays part of your Liquid Cash, wherever your bank keeps it."
          extra={
            <div className="mt-5 space-y-3 border-l-2 border-primary pl-4 text-[0.9375rem] leading-relaxed text-muted-foreground">
              <p>
                <strong className="font-semibold text-foreground">Have a savings account at the bank?</strong> Do not add it and do
                not record a transfer. A transfer does not count as saving. Record the money into a fund as shown here.
              </p>
              <p>
                <strong className="font-semibold text-foreground">Spending it later?</strong> Choose From fund. It is not counted as
                new income.
              </p>
              <a href="#savings-funds" onClick={() => setGuideOpen(true)} className={`inline-block text-sm ${textLink}`}>
                The full fund guide
              </a>
            </div>
          }
        >
          <SaveDemo />
        </Step>

        <Step
          id="plan"
          number={4}
          title="Plan the month"
          text="Give each category an amount. Your real spending appears beside the plan as you record it."
        >
          <Screenshot name="budget" alt="The Budget page with sample data" />
        </Step>

        <Step
          id="read"
          number={5}
          title="Read the month"
          text="See what came in, what went out and what you kept, beside your usual month."
        >
          <Screenshot name="monthly" alt="The Monthly analytics page with sample data" />
        </Step>

        <section id="figures" aria-labelledby="figures-title" className="scroll-mt-8 border-t border-border pt-10">
          <h2 id="figures-title" className="text-[1.75rem] font-light tracking-[-0.02em]">How the figures are calculated</h2>
          <p className="mt-3 text-[0.9375rem] text-muted-foreground">One example month. Each line builds on the ones above it.</p>
          <ExampleMonth />
          <p className="mb-6 text-[0.9375rem]">Money taken out of a fund lowers Saved. It is never counted as income.</p>

          <div className="border-t border-border">
            <Fold title="The formulas in words">
              <dl className="space-y-5">
                {FIGURES.map((figure) => (
                  <div key={figure.title}>
                    <dt className="font-medium">{figure.title}</dt>
                    <dd className="mt-1 max-w-[65ch] text-[0.9375rem] leading-relaxed text-muted-foreground">
                      {figure.description}
                      <span className="mt-1.5 block font-mono text-[0.8125rem] text-foreground/85">{figure.formula}</span>
                    </dd>
                  </div>
                ))}
              </dl>
            </Fold>

            <Fold id="savings-funds" title="Savings funds, step by step" open={guideOpen} onToggle={setGuideOpen}>
              <p className="max-w-[65ch] text-[0.9375rem] leading-relaxed text-muted-foreground">
                Savings funds set money aside for a goal. They are built from ordinary transactions, so every figure above already
                accounts for them.
              </p>
              <ol className="mt-5 max-w-[65ch] list-decimal space-y-3 pl-5 text-[0.9375rem] leading-relaxed text-muted-foreground">
                {FUND_STEPS.map((step) => (
                  <li key={step.title}>
                    <span className="font-medium text-foreground">{step.title}.</span> {step.description}
                  </li>
                ))}
              </ol>
              <h3 className="mt-6 font-medium">Good to know</h3>
              <ul className="mt-3 max-w-[65ch] list-disc space-y-2 pl-5 text-[0.9375rem] leading-relaxed text-muted-foreground">
                {FUND_TIPS.map((tip) => (
                  <li key={tip}>{tip}</li>
                ))}
              </ul>
            </Fold>
          </div>
        </section>
      </div>
    </PublicLayout>
  );
}
