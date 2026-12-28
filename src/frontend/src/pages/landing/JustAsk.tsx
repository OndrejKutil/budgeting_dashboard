import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import { cashFlow, expenses, formatKc, SAMPLE_MONTH, spent } from './sample-data';
import { bigTitle, section, textLink } from './styles';

const LUNCH = 185;

const Question = ({ children }: { children: ReactNode }) => (
  <p className="max-w-[min(30rem,85%)] self-end rounded-[1.375rem] rounded-br-md bg-foreground/[0.14] px-[1.375rem] py-4 [&:not(:first-child)]:mt-4">{children}</p>
);
const Answer = ({ children, className }: { children: ReactNode; className?: string }) => (
  <div className={cn('max-w-[min(30rem,85%)] rounded-[1.375rem] rounded-bl-md bg-foreground/[0.05] px-[1.375rem] py-4', className)}>{children}</div>
);

export function JustAsk() {
  return (
    <section
      aria-labelledby="landing-ask"
      className={cn(section, 'grid gap-x-[4.5rem] gap-y-6 py-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:items-start lg:pb-[7.5rem] lg:pt-24')}
    >
      <div>
        <h2 id="landing-ask" className={bigTitle}>Or just ask</h2>
        <p className="mt-4 max-w-[24rem] text-pretty text-[1.125rem] text-muted-foreground">
          Works with Claude, ChatGPT and other AI apps. It sees your data only after you allow it.
        </p>
        <Link to="/ai" className={cn(textLink, 'mt-2')}>How to connect your assistant</Link>
      </div>

      <div className="flex min-w-0 flex-col items-start gap-3.5 text-[1.0625rem] leading-snug lg:text-[1.125rem]">
        <Question>What did I spend on eating out in {SAMPLE_MONTH.name}?</Question>
        <Answer>
          {formatKc(expenses['Eating out'])}, about {Math.round((expenses['Eating out'] / spent) * 100)} % of everything you spent.
        </Answer>
        <Question>Add lunch for {formatKc(LUNCH)}, paid today from my main account.</Question>
        <Answer className="w-[25rem]">
          Added.
          <div className="mt-3 flex items-center gap-3.5 border-t border-foreground/10 pt-3.5">
            <Check className="h-[1.375rem] w-[1.375rem] shrink-0 text-primary" aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <b className="block font-medium">Lunch</b>
              <span className="text-[0.9375rem] text-muted-foreground">Eating out, main account</span>
            </span>
            <span className="whitespace-nowrap">−{formatKc(LUNCH)}</span>
          </div>
        </Answer>
        <Question>How much is left this month?</Question>
        <Answer>{formatKc(cashFlow - LUNCH)}, after everything you saved.</Answer>
      </div>
    </section>
  );
}
