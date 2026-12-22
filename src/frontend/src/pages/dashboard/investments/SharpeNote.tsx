import { useState } from 'react';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useUser } from '@/contexts/user-context';
import { fieldAria } from '@/hooks/use-form-errors';
import type { InvestmentPerformance } from '@/lib/api/types';
import { useInvestmentFormat } from './use-investment-format';
import type { PerformanceSettings } from './use-investments';

// The backend accepts −5 % to 50 %.
const MIN_RATE = -0.05;
const MAX_RATE = 0.5;

const asPercent = (rate: number) => String(Math.round(rate * 10000) / 100);

/** The Sharpe ratio; opens what it means and the risk-free rate it is measured against. */
export function SharpeNote({ history, settings }: { history: InvestmentPerformance; settings: PerformanceSettings }) {
  const { t } = useUser();
  const format = useInvestmentFormat(history.currency);
  const { riskFreeRate, setRiskFreeRate } = settings;
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);

  const save = () => {
    if (draft === null) return;
    const text = draft.trim().replace(',', '.').replace('−', '-');
    const rate = text === '' ? null : Number(text) / 100;
    if (rate !== null && !(rate >= MIN_RATE && rate <= MAX_RATE)) {
      setInvalid(true);
      return;
    }
    setDraft(null);
    if (rate !== riskFreeRate) setRiskFreeRate(rate);
  };

  return (
    <Popover onOpenChange={(open) => !open && save()}>
      <PopoverTrigger className="rounded-sm underline decoration-dotted decoration-foreground/40 underline-offset-4 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {t('pages.investments.sharpe', { value: history.sharpe === null ? '–' : format.ratio(history.sharpe) })}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 space-y-4">
        <p className="text-[0.8125rem] text-muted-foreground">{t('pages.investments.sharpeHint')}</p>
        <Field
          htmlFor="invest-risk-free"
          label={t('pages.investments.riskFreeRate')}
          error={invalid ? t('pages.investments.riskFreeInvalid') : undefined}
          hint={t('pages.investments.riskFreeHint', { currency: history.currency })}
        >
          <Input
            id="invest-risk-free"
            inputMode="decimal"
            autoComplete="off"
            value={draft ?? (riskFreeRate === null ? '' : asPercent(riskFreeRate))}
            placeholder={asPercent(history.risk_free_rate)}
            {...fieldAria('invest-risk-free', invalid ? 'invalid' : undefined)}
            onChange={(event) => {
              setDraft(event.target.value);
              setInvalid(false);
            }}
            onBlur={save}
            onKeyDown={(event) => {
              if (event.key === 'Enter') save();
            }}
          />
        </Field>
      </PopoverContent>
    </Popover>
  );
}
