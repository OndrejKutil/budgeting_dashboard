import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useUser } from '@/contexts/user-context';
import type { IndexKey } from '@/lib/api/types';
import type { Strategy } from '@/lib/investments/backtest';
import { INDEX_KEYS } from '@/lib/investments/indexes';

interface StrategyDialogProps {
  strategy: Strategy;
  isNew: boolean;
  /** Indexes with past prices; the others can't be chosen. */
  available: IndexKey[];
  onSave: (strategy: Strategy) => void;
  /** Missing when it is the only strategy. */
  onRemove?: () => void;
  onClose: () => void;
}

const toNumber = (text: string) => Number(text.replace(',', '.').replace('%', '').trim() || 0);

export function StrategyDialog({ strategy, isNew, available, onSave, onRemove, onClose }: StrategyDialogProps) {
  const { t, formatNumber } = useUser();
  const [schedule, setSchedule] = useState(strategy.schedule);
  const [shares, setShares] = useState<Partial<Record<IndexKey, string>>>(() =>
    Object.fromEntries(Object.entries(strategy.mix).map(([key, share]) => [key, String(share)])));
  const [submitted, setSubmitted] = useState(false);

  const numbers = INDEX_KEYS.map((key) => ({ key, share: toNumber(shares[key] ?? '') }));
  const total = numbers.reduce((sum, { share }) => sum + share, 0);
  const valid = numbers.every(({ share }) => share >= 0) && Math.abs(total - 100) < 0.001;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    if (!valid) return;
    onSave({ ...strategy, schedule, mix: Object.fromEntries(numbers.filter(({ share }) => share > 0).map(({ key, share }) => [key, share])) });
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form onSubmit={submit} className="grid gap-5" noValidate>
          <DialogHeader>
            <DialogTitle>{t(isNew ? 'pages.investmentScenarios.addStrategy' : 'pages.investmentScenarios.editStrategy')}</DialogTitle>
            <DialogDescription>{t('pages.investmentScenarios.mixHint')}</DialogDescription>
          </DialogHeader>
          <Field htmlFor="strategy-when" label={t('pages.investmentScenarios.when')}>
            <Select value={schedule} onValueChange={(value) => setSchedule(value as Strategy['schedule'])}>
              <SelectTrigger id="strategy-when">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="monthly">{t('pages.investmentScenarios.whenMonthly')}</SelectItem>
                <SelectItem value="start">{t('pages.investmentScenarios.whenStart')}</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <fieldset>
            <legend className="text-sm font-medium">{t('pages.investmentScenarios.mix')}</legend>
            {INDEX_KEYS.map((key) => {
              const name = t(`pages.investmentScenarios.index_${key}`);
              return (
                <div key={key} className="flex items-center justify-between gap-4 text-[0.9375rem]">
                  <label htmlFor={`strategy-${key}`} className={available.includes(key) ? undefined : 'text-muted-foreground'}>{name}</label>
                  <span className="flex items-center gap-2 text-muted-foreground">
                    <Input
                      id={`strategy-${key}`}
                      aria-label={t('pages.investmentScenarios.shareOf', { name })}
                      inputMode="decimal"
                      placeholder="0"
                      value={shares[key] ?? ''}
                      disabled={!available.includes(key)}
                      onChange={(event) => setShares({ ...shares, [key]: event.target.value })}
                      aria-invalid={submitted && !valid}
                      className="w-16 text-right tabular-nums text-foreground"
                    />
                    %
                  </span>
                </div>
              );
            })}
            {submitted && !valid && (
              <p role="alert" className="mt-3 text-sm text-destructive">
                {t('pages.investmentScenarios.mixTotal', {
                  percent: Number.isFinite(total) ? formatNumber(total / 100, { style: 'percent', maximumFractionDigits: 1 }) : '?',
                })}
              </p>
            )}
          </fieldset>
          <DialogFooter className="gap-2">
            {onRemove && (
              <Button type="button" variant="ghost" className="text-destructive sm:mr-auto" onClick={onRemove}>
                {t('pages.investmentScenarios.removeStrategy')}
              </Button>
            )}
            <Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit">{t('common.save')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
