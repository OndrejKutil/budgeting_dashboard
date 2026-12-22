import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { ArrowRight, ChevronLeft } from 'lucide-react';
import { Link } from 'react-router-dom';
import { parseAmount } from '@/components/budget/budget-rows';
import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useUser } from '@/contexts/user-context';
import { investmentsApi } from '@/lib/api/endpoints';
import { getErrorMessage } from '@/lib/api/client';
import type { InvestmentsData } from '@/lib/api/types';
import { notify } from '@/lib/notify';
import { planPurchase, targetsAddUp } from '@/lib/rebalance';
import { cn } from '@/lib/utils';
import { HoldingName } from './HoldingName';
import { SectionHeading } from './SectionHeading';
import { useInvestmentFormat, type InvestmentFormat } from './use-investment-format';
import type { InvestmentView } from './use-investment-view';
import { useRefreshInvestments } from './use-investments';

/** First amount and slider range, sized to what a unit of the currency buys. */
const MONEY_RANGE = {
  CZK: { start: 20_000, max: 100_000, step: 1_000 },
  other: { start: 1_000, max: 5_000, step: 50 },
};

/** 20000 → "20 000". Always spaces, which the field also reads back; a comma would be read as a decimal one. */
const groupDigits = (amount: number) => String(Math.round(amount)).replace(/\B(?=(\d{3})+$)/g, ' ');

export function WhatToBuy({ data, view }: { data: InvestmentsData; view: InvestmentView }) {
  const { t } = useUser();
  const format = useInvestmentFormat(data.currency);
  const range = data.currency === 'CZK' ? MONEY_RANGE.CZK : MONEY_RANGE.other;
  const [moneyText, setMoneyText] = useState(groupDigits(range.start));
  const newMoney = Math.max(0, parseAmount(moneyText) || 0);

  const { texts, targets, setText, save } = useTargets(data);
  const empty = texts.every((text) => text.trim() === '');
  const valid = targets.every((target) => target >= 0 && target <= 100);
  const usable = valid && targetsAddUp(targets);
  const plan = usable
    ? planPurchase(data.holdings.map((holding, index) => ({ value: holding.value, target: targets[index] })), newMoney)
    : null;

  let problem: string | null = null;
  if (!valid) problem = t('pages.investments.targetsInvalid');
  else if (!empty && !usable) {
    problem = t('pages.investments.targetsSum', { percent: format.target(targets.reduce((sum, target) => sum + target, 0)) });
  }

  return (
    <div>
      <Link
        to={view.linkTo('holdings')}
        className="inline-flex items-center gap-1.5 rounded-sm text-[0.875rem] text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        {t('pages.investments.tabHoldings')}
      </Link>

      <div className="mt-6 grid gap-x-14 gap-y-8 lg:grid-cols-[minmax(0,23.5rem)_minmax(0,1fr)]">
        <section aria-labelledby="invest-buy">
          <SectionHeading id="invest-buy" line={false}>
            {t('pages.investments.whatToBuyNext')}
          </SectionHeading>
          <p className="mt-1.5 text-[0.875rem] leading-normal text-muted-foreground">{t('pages.investments.whatToBuyDescription')}</p>

          <Label htmlFor="invest-new-money" className="mt-6 block text-[0.8125rem] font-normal text-muted-foreground">
            {t('pages.investments.newMoney', { currency: format.symbol })}
          </Label>
          <Input
            id="invest-new-money"
            inputMode="decimal"
            autoComplete="off"
            className="h-14 text-[2.625rem] font-light tracking-[-0.04em] tabular-nums md:text-[2.625rem]"
            value={moneyText}
            onBlur={() => setMoneyText(groupDigits(newMoney))}
            onChange={(event) => setMoneyText(event.target.value)}
          />
          <input
            type="range"
            className="mt-5 h-8 w-full cursor-pointer accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={t('pages.investments.newMoneySlider')}
            min={0}
            max={range.max}
            step={range.step}
            value={Math.min(newMoney, range.max)}
            onChange={(event) => setMoneyText(groupDigits(Number(event.target.value)))}
          />

          <div className="mt-5 border-t border-border pt-3.5">
            {plan ? (
              <>
                <p className="text-[0.8125rem] text-muted-foreground">{t('pages.investments.distance')}</p>
                <p className="flex items-center gap-2 text-[1.625rem] font-light tracking-[-0.02em] tabular-nums">
                  {format.percent(plan.distanceBefore / 100)}
                  <ArrowRight className="h-5 w-5" aria-hidden="true" />
                  <span className={cn(plan.distanceAfter < plan.distanceBefore && 'text-success')}>
                    {format.percent(plan.distanceAfter / 100)}
                  </span>
                </p>
                <p className="mt-0.5 text-[0.8125rem] text-muted-foreground">
                  <FullAmount amount={plan.fullAmount} newMoney={newMoney} format={format} />
                </p>
              </>
            ) : (
              <p className="text-[0.875rem] text-muted-foreground">{t('pages.investments.setTargets')}</p>
            )}
          </div>
        </section>

        <div className="min-w-0 lg:pt-2">
          <Table aria-label={t('pages.investments.whatToBuyTable')} className="table-fixed [&_tr:last-child]:border-b">
            <TableHeader>
              <TableRow>
                <TableHead className="w-[28%] px-1.5 sm:w-[36%] sm:px-3">{t('pages.investments.holding')}</TableHead>
                <TableHead className="w-[17%] px-1.5 sm:w-[15%] sm:px-3">{t('pages.investments.now')}</TableHead>
                <TableHead className="w-[15%] px-1.5 sm:px-3">{t('pages.investments.targetColumn')}</TableHead>
                <TableHead className="w-[17%] px-1.5 sm:w-[15%] sm:px-3">{t('pages.investments.after')}</TableHead>
                <TableHead className="px-1.5 text-right sm:px-3">{t('pages.investments.buy')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.holdings.map((holding, index) => (
                <TableRow key={holding.key}>
                  <TableCell className="px-1.5 sm:px-3">
                    <HoldingName holding={holding} />
                  </TableCell>
                  <TableCell className="px-1.5 sm:px-3">
                    <SensitiveValue>
                      {format.percent(data.total_value > 0 ? holding.value / data.total_value : 0)}
                    </SensitiveValue>
                  </TableCell>
                  <TableCell className="px-1.5 sm:px-3">
                      <Input
                        className="h-8 max-w-[3.5rem] text-base tabular-nums md:text-[0.875rem]"
                        inputMode="decimal"
                        autoComplete="off"
                        aria-label={t('pages.investments.targetFor', { name: holding.ticker })}
                        aria-invalid={!(targets[index] >= 0 && targets[index] <= 100) || undefined}
                        value={texts[index]}
                        placeholder="%"
                        onChange={(event) => setText(holding.key, event.target.value)}
                        onBlur={save}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') save();
                        }}
                      />
                  </TableCell>
                  <TableCell className="px-1.5 sm:px-3">
                    {plan ? <SensitiveValue>{format.percent(plan.after[index] / 100)}</SensitiveValue> : '–'}
                  </TableCell>
                  <TableCell className="whitespace-nowrap px-1.5 text-right sm:px-3 sm:text-[1rem]">
                    {plan && plan.buy[index] >= 1 ? (
                      <SensitiveValue>{format.money(plan.buy[index])}</SensitiveValue>
                    ) : (
                      <span className="text-muted-foreground">–</span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {problem && (
            <p role="alert" className="mt-4 text-[0.8125rem] text-destructive">
              {problem}
            </p>
          )}
          <p className="mt-4 text-[0.8125rem] text-muted-foreground">
            {t(data.t212.connected ? 'pages.investments.targetsNoteT212' : 'pages.investments.targetsNoteOther')}
          </p>
        </div>
      </div>
    </div>
  );
}

function FullAmount({ amount, newMoney, format }: { amount: number | null; newMoney: number; format: InvestmentFormat }) {
  const { t } = useUser();
  if (amount === null) return t('pages.investments.zeroTarget');
  if (amount <= newMoney + 0.5) return t('pages.investments.exactlyThere');
  return <SensitiveValue>{t('pages.investments.fullAmount', { amount: format.money(amount) })}</SensitiveValue>;
}

const parseTarget = (text: string) => parseAmount(text.replace('%', ''));

/** The target fields: typed text over the saved values, saved together once they can be used. */
function useTargets(data: InvestmentsData) {
  const { t } = useUser();
  const format = useInvestmentFormat(data.currency);
  const refresh = useRefreshInvestments();
  const [typed, setTyped] = useState<Record<string, string>>({});

  const texts = data.holdings.map(
    (holding) => typed[holding.key] ?? (holding.target_pct === null ? '' : format.target(holding.target_pct)),
  );
  const targets = texts.map(parseTarget);

  const update = useMutation({
    mutationFn: investmentsApi.updateSettings,
    onSuccess: refresh,
    onError: (error) => {
      notify.error(t('pages.investments.targetsFailed'), { description: getErrorMessage(error, t('common.unknownError')) });
    },
  });

  const save = () => {
    // A finished "30" reads "30%", like the saved ones.
    setTyped((current) =>
      Object.fromEntries(
        Object.entries(current).map(([key, text]) => {
          const target = parseTarget(text);
          return [key, text.trim() === '' || !(target >= 0 && target <= 100) ? text : format.target(target)];
        }),
      ),
    );
    const cleared = texts.every((text) => text.trim() === '');
    if (!cleared && !(targets.every((target) => target >= 0 && target <= 100) && targetsAddUp(targets))) return;
    const next = data.holdings.map((holding, index) => ({ key: holding.key, target_pct: cleared ? null : targets[index] }));
    if (next.every((setting, index) => setting.target_pct === data.holdings[index].target_pct)) return;
    update.mutate(next);
  };

  return {
    texts,
    targets,
    setText: (key: string, text: string) => setTyped((current) => ({ ...current, [key]: text })),
    save,
  };
}
