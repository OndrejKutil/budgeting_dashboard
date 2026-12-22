import { useState, type CSSProperties } from 'react';
import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { usePrivacyMode } from '@/contexts/privacy-context';
import { useUser } from '@/contexts/user-context';
import type { TaxHolding, TaxOverview } from '@/lib/api/types';
import { estimateSale, sliderStep } from '@/lib/investments/tax';
import { cn } from '@/lib/utils';
import { bareAmount, money } from './tax-format';

/** Drawn by hand: with the amber accent, Chrome gives its own slider an almost black track in the light theme. */
const SLIDER_CLASS = cn(
  'h-8 w-full cursor-pointer appearance-none rounded-full bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
  '[&::-webkit-slider-runnable-track]:h-2 [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:bg-[linear-gradient(to_right,hsl(var(--primary))_var(--filled),hsl(var(--foreground)/0.15)_var(--filled))]',
  '[&::-webkit-slider-thumb]:-mt-1 [&::-webkit-slider-thumb]:size-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-primary',
  '[&::-moz-range-track]:h-2 [&::-moz-range-track]:rounded-full [&::-moz-range-track]:bg-foreground/15 [&::-moz-range-progress]:h-2 [&::-moz-range-progress]:rounded-full [&::-moz-range-progress]:bg-primary',
  '[&::-moz-range-thumb]:size-4 [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-primary',
);

interface TrySaleDialogProps {
  tax: TaxOverview;
  /** The ones whose purchases are all known. */
  holdings: TaxHolding[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** How much tax selling a part of a holding today would cost. */
export function TrySaleDialog({ tax, holdings, open, onOpenChange }: TrySaleDialogProps) {
  const { t } = useUser();
  const [holdingKey, setHoldingKey] = useState(holdings[0].key);
  const holding = holdings.find((option) => option.key === holdingKey) ?? holdings[0];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-6 sm:max-w-[28.75rem]">
        <DialogHeader>
          <DialogTitle>{t('pages.investmentTax.trySale')}</DialogTitle>
          <DialogDescription className="sr-only">{t('pages.investmentTax.trySaleHint')}</DialogDescription>
        </DialogHeader>
        <Field htmlFor="tax-sale-holding" label={t('pages.investmentScenarios.holding')}>
          <Select value={holding.key} onValueChange={setHoldingKey}>
            <SelectTrigger id="tax-sale-holding"><SelectValue /></SelectTrigger>
            <SelectContent>
              {holdings.map((option) => <SelectItem key={option.key} value={option.key}>{option.ticker}</SelectItem>)}
            </SelectContent>
          </Select>
        </Field>
        {/* Keyed by holding: another one has another range, so the amount starts over. */}
        <Sale key={holding.key} tax={tax} holding={holding} />
      </DialogContent>
    </Dialog>
  );
}

function Sale({ tax, holding }: { tax: TaxOverview; holding: TaxHolding }) {
  const { t } = useUser();
  const { isPrivacyMode } = usePrivacyMode();
  const max = Math.floor(holding.value);
  const step = sliderStep(max);
  const [amount, setAmount] = useState(() => Math.round(max / 2 / step) * step);
  // What is being typed; the formatted amount comes back when the field is left.
  const [draft, setDraft] = useState<string | null>(null);

  const change = (text: string) => {
    const value = Number(text.replace(/\s/g, '').replace(',', '.'));
    if (Number.isFinite(value)) setAmount(Math.min(max, Math.max(0, value)));
  };

  const estimate = estimateSale(tax, holding, amount);
  const limit = money(tax.limit);
  const canStillSell = Math.floor(tax.limit - tax.sold);
  const january = tax.year > new Date().getFullYear()
    ? t('pages.investmentTax.januaryOf', { year: tax.year + 1 })
    : t('pages.investmentTax.january');

  let advice: string;
  if (!estimate.overLimit) {
    advice = t('pages.investmentTax.tipMore', { amount: money(Math.floor(tax.limit - estimate.sold)) });
  } else if (estimate.tax < 0.5) {
    advice = t('pages.investmentTax.overNoGain', { over: money(estimate.sold - tax.limit) });
  } else if (canStillSell < 1) {
    advice = t('pages.investmentTax.tipUsedUp', { january, limit });
  } else {
    advice = t(amount - canStillSell > tax.limit ? 'pages.investmentTax.tipParts' : 'pages.investmentTax.tipRest', {
      amount: money(canStillSell), january, limit,
    });
  }

  return (
    <>
      <div className="flex flex-col gap-3">
        <label className="block">
          <span className="text-[0.8125rem] text-muted-foreground">{t('pages.investmentTax.saleAmount')}</span>
          <input
            inputMode="numeric"
            autoComplete="off"
            value={draft ?? bareAmount(amount)}
            onFocus={() => setDraft(bareAmount(amount))}
            onChange={(event) => {
              setDraft(event.target.value);
              change(event.target.value);
            }}
            onBlur={() => setDraft(null)}
            className={cn(
              'block h-[3.75rem] w-full rounded-none border-0 border-b border-foreground/50 bg-transparent p-0 text-[2.625rem] font-light tracking-[-0.04em] tabular-nums transition-colors',
              'hover:border-foreground/70 focus-visible:border-primary focus-visible:shadow-[0_1px_0_0_hsl(var(--primary))] focus-visible:outline-none dark:border-foreground/40',
              isPrivacyMode && 'blur-[9px] focus:blur-none',
            )}
          />
        </label>
        <input
          type="range"
          aria-label={t('pages.investmentTax.amountToSell')}
          aria-valuetext={money(amount)}
          min={0}
          max={max}
          step={step}
          value={amount}
          onChange={(event) => {
            setDraft(null);
            setAmount(Number(event.target.value));
          }}
          style={{ '--filled': `${max > 0 ? (amount / max) * 100 : 0}%` } as CSSProperties}
          className={SLIDER_CLASS}
        />
      </div>
      <div aria-live="polite">
        <div className="text-sm text-muted-foreground">{t('pages.investmentTax.estimatedTax')}</div>
        <div
          className={cn(
            'whitespace-nowrap text-[3.5rem] font-light leading-[1.15] tracking-[-0.04em]',
            estimate.tax >= 0.5 ? 'text-destructive' : 'text-success',
          )}
        >
          <SensitiveValue>{bareAmount(estimate.tax)}</SensitiveValue>{' '}
          <span className="text-2xl text-muted-foreground">Kč</span>
        </div>
        <SensitiveValue className="mt-1 block text-[0.9375rem] leading-normal text-muted-foreground">{advice}</SensitiveValue>
      </div>
    </>
  );
}
