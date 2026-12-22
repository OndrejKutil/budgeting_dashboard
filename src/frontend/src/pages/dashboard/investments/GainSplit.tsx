import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { useUser } from '@/contexts/user-context';
import type { T212GainSplit } from '@/lib/api/types';
import { cn } from '@/lib/utils';
import { SectionHeading } from './SectionHeading';
import { toneOf } from './helpers';
import { useInvestmentFormat } from './use-investment-format';

interface Part {
  key: string;
  label: string;
  value: number | null;
  hint?: string;
}

export function GainSplit({ split, currency }: { split: T212GainSplit | null; currency: string }) {
  const { t } = useUser();
  const format = useInvestmentFormat(currency);

  const parts: Part[] = split
    ? [
        { key: 'price', label: t('pages.investments.gainPrice'), value: split.price },
        { key: 'fx', label: t('pages.investments.gainFx'), value: split.fx },
        // These two only take up a row when there is something in them.
        ...(split.realized !== null && Math.abs(split.realized) >= 0.5
          ? [{ key: 'realized', label: t('pages.investments.gainRealized'), value: split.realized }]
          : []),
        { key: 'interest', label: t('pages.investments.gainInterest'), value: split.interest },
        { key: 'fees', label: t('pages.investments.gainFees'), value: split.fees },
        ...(Math.abs(split.other) >= 0.5
          ? [{ key: 'other', label: t('pages.investments.gainOther'), value: split.other, hint: t('pages.investments.gainOtherHint') }]
          : []),
      ]
    : [];

  return (
    <section aria-labelledby="invest-gain">
      <SectionHeading id="invest-gain" note={t('pages.investments.allTime')}>
        {t('pages.investments.gainSplitTitle')}
      </SectionHeading>
      {split ? (
        <dl className="text-[0.875rem]">
          {parts.map((part) => (
            <div key={part.key} className="flex items-baseline justify-between gap-4 border-b border-border py-3">
              <dt className="text-muted-foreground">
                {part.label}
                {part.hint && <span className="block text-[0.8125rem]">{part.hint}</span>}
              </dt>
              {part.value === null ? (
                <dd className="text-muted-foreground">{t('pages.investments.gainFxPending')}</dd>
              ) : (
                <dd className={cn('whitespace-nowrap tabular-nums', toneOf(Math.abs(part.value) < 0.5 ? 0 : part.value))}>
                  <SensitiveValue>{format.signedMoney(part.value)}</SensitiveValue>
                </dd>
              )}
            </div>
          ))}
          <div className="flex items-baseline justify-between gap-4 border-b border-border py-3 font-medium">
            <dt>{t('pages.investments.totalGain')}</dt>
            <dd className="whitespace-nowrap tabular-nums">
              <SensitiveValue>{format.signedMoney(split.total)}</SensitiveValue>
            </dd>
          </div>
        </dl>
      ) : (
        <p className="py-3 text-[0.875rem] text-muted-foreground">{t('pages.investments.gainPending')}</p>
      )}
    </section>
  );
}
