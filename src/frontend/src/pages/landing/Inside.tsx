import { useState } from 'react';
import { cn } from '@/lib/utils';
import { section } from './styles';

/** `image` is a screenshot of the page (1040 × 900 at 1.5×) with the fake data of screenshots/fixtures.mjs. */
const PARTS = [
  { name: 'Transactions', image: 'transactions', text: 'One ledger for every account, so you stop guessing where the money went.' },
  { name: 'Budget', image: 'budget', text: 'A plan for each category with your real spending beside it, so you notice a drift before it becomes a habit.' },
  { name: 'Savings funds', image: 'funds', text: 'Money for a goal is tracked apart from spending money, so you do not spend the holiday by accident.' },
  { name: 'Recurring', image: 'recurring', text: 'Rent, salary and subscriptions post themselves, so most of the month is filled in before you open the app.' },
  { name: 'Analytics', image: 'monthly', text: 'Each month sits beside your six-month average, so you can tell a one-off from a trend, and see how long your emergency fund would last.' },
];
const src = (image: string) => `/landing/${image}.webp`;
const alt = (name: string) => `The ${name} page with sample data`;

export function Inside() {
  const [picked, setPicked] = useState(0);

  return (
    <section
      aria-labelledby="landing-inside"
      className={cn(section, 'grid gap-x-[4.5rem] py-10 lg:grid-cols-[minmax(0,4fr)_minmax(0,8fr)] lg:items-start lg:py-24')}
    >
      <div>
        <h2 id="landing-inside" className="mb-2 text-[1.0625rem] font-medium text-muted-foreground lg:mb-4">What is inside</h2>
        <ul>
          {PARTS.map((part, index) => (
            <li key={part.name}>
              <button
                type="button"
                aria-expanded={index === picked}
                onClick={() => setPicked(index)}
                className={cn(
                  'min-h-[3.25rem] rounded-md text-left text-[2.125rem] font-semibold leading-[1.1] tracking-[-0.03em] transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:min-h-16 lg:text-[2.75rem]',
                  index === picked ? 'text-foreground' : 'text-muted-foreground/75',
                )}
              >
                {part.name}
              </button>
              {index === picked && (
                <div className="pb-5 pt-1 duration-300 animate-in fade-in">
                  <p className="max-w-[24rem] text-pretty text-[1.0625rem] text-muted-foreground">{part.text}</p>
                  <img
                    src={src(part.image)}
                    alt={alt(part.name)}
                    loading="lazy"
                    className="mt-4 aspect-[7/6] w-full rounded-[1.125rem] border border-border object-cover object-left-top lg:hidden"
                  />
                </div>
              )}
            </li>
          ))}
        </ul>
      </div>

      {/* All of them stacked, so one fades into the next. */}
      <div className="hidden overflow-hidden rounded-[1.75rem] border border-border bg-[#0b0c0e] lg:grid">
        {PARTS.map((part, index) => (
          <img
            key={part.name}
            src={src(part.image)}
            alt={alt(part.name)}
            loading="lazy"
            width={1560}
            height={1350}
            aria-hidden={index !== picked}
            className={cn('w-full transition-opacity duration-300 [grid-area:1/1]', index !== picked && 'opacity-0')}
          />
        ))}
      </div>
    </section>
  );
}
