import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertCircle, Users, X } from 'lucide-react';
import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { useUser } from '@/contexts/user-context';
import { fieldAria } from '@/hooks/use-form-errors';
import { sharedCostsApi } from '@/lib/api/endpoints';
import { cn } from '@/lib/utils';
import { SHARED_OVERVIEW_KEY, debtText, matchingPeople, sameName } from '../shared-costs/helpers';
import { PersonAvatar } from '../shared-costs/PersonAvatar';
import { PersonChips } from '../shared-costs/PersonChips';
import { currencySymbol } from './helpers';
import { newPart, partsTotal, splitEvenly, type SharedPartDraft } from './shared-parts';

interface Props {
  /** Null while the switch is off. */
  parts: SharedPartDraft[] | null;
  onChange: (parts: SharedPartDraft[] | null) => void;
  /** The whole expense, as a positive number. */
  total: number;
  currency: string | undefined;
  error?: string;
}

/** "Someone owes me part of this": the switch, then who owes how much. */
export function SharedPartsSection({ parts, onChange, total, currency, error }: Props) {
  const { t, currency: userCurrency } = useUser();
  const on = parts !== null;
  const { data } = useQuery({ queryKey: SHARED_OVERVIEW_KEY, queryFn: sharedCostsApi.getOverview, enabled: on });
  const people = data?.people ?? [];
  // The row just added gets the focus, so the name can be typed right away.
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [typingKey, setTypingKey] = useState<string | null>(null);
  const names = useRef<Record<string, HTMLInputElement | null>>({});
  useEffect(() => {
    if (focusKey) names.current[focusKey]?.focus();
  }, [focusKey]);

  const add = () => {
    const part = newPart();
    onChange([...(parts ?? []), part]);
    setFocusKey(part.key);
  };
  const update = (key: string, change: Partial<SharedPartDraft>) =>
    onChange((parts ?? []).map((part) => (part.key === key ? { ...part, ...change } : part)));
  const remove = (key: string) => {
    const rest = (parts ?? []).filter((part) => part.key !== key);
    onChange(rest.length > 0 ? rest : null);
  };

  const money = currency ?? userCurrency;
  const link = 'min-h-11 rounded-sm text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50';

  return (
    <div className="border-y border-foreground/[0.12]">
      <div className="flex items-center gap-3.5 py-3">
        <Users className={cn('h-[1.1875rem] w-[1.1875rem] shrink-0', on ? 'text-primary' : 'text-muted-foreground')} strokeWidth={1.75} aria-hidden="true" />
        <label htmlFor="shared-switch" className="min-w-0 flex-1 cursor-pointer">
          <span className="block text-[0.9375rem]">{t('pages.sharedCosts.switchTitle')}</span>
          <span className="block text-[0.8125rem] text-muted-foreground">{t('pages.sharedCosts.switchHint')}</span>
        </label>
        <Switch id="shared-switch" checked={on} onCheckedChange={(checked) => (checked ? add() : onChange(null))} />
      </div>

      {parts && (
        <div className="pb-4 pl-[2.0625rem]">
          <ul>
            {parts.map((part) => {
              const others = people.filter((person) => !parts.some((other) => other.key !== part.key && sameName(other.name, person.person_name)));
              const known = people.some((person) => sameName(person.person_name, part.name));
              const name = part.name.trim() || t('pages.sharedCosts.person');
              return (
                <li key={part.key} className="border-b border-foreground/[0.12] py-2">
                  <div className="flex items-center gap-3">
                    <PersonAvatar name={part.name} className="h-[1.875rem] w-[1.875rem] text-[0.6875rem]" />
                    {part.personId ? (
                      <span className="min-w-0 flex-1 truncate text-[0.9375rem]">{part.name}</span>
                    ) : (
                      <Input
                        ref={(element) => { names.current[part.key] = element; }}
                        aria-label={t('pages.sharedCosts.person')}
                        placeholder={t('pages.sharedCosts.personPlaceholder')}
                        autoComplete="off"
                        maxLength={80}
                        className="h-9 min-w-0 flex-1 border-transparent dark:border-transparent"
                        value={part.name}
                        onFocus={() => setTypingKey(part.key)}
                        onBlur={() => setTypingKey(null)}
                        onChange={(event) => update(part.key, { name: event.target.value })}
                        {...fieldAria('shared-parts', error)}
                      />
                    )}
                    <Input
                      aria-label={t('pages.sharedCosts.partOfPerson', { name })}
                      inputMode="decimal"
                      autoComplete="off"
                      placeholder="0"
                      className="h-9 w-20 shrink-0 border-transparent dark:border-transparent text-right tabular-nums"
                      value={part.amount}
                      onChange={(event) => update(part.key, { amount: event.target.value })}
                      {...fieldAria('shared-parts', error)}
                    />
                    <span className="shrink-0 text-sm text-muted-foreground" aria-hidden="true">{currencySymbol(money)}</span>
                    <button
                      type="button"
                      aria-label={t('pages.sharedCosts.removePerson', { name })}
                      onClick={() => remove(part.key)}
                      className="-mr-2 flex h-9 w-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                  {!part.personId && typingKey === part.key && !known && (
                    <div className="pb-1 pl-[2.625rem]">
                      <PersonChips
                        people={matchingPeople(others, part.name)}
                        onPick={(person) => update(part.key, { personId: person.person_id, name: person.person_name })}
                      />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {error && (
            <p id="shared-parts-error" role="alert" className="flex items-start gap-1.5 pt-2 text-xs text-destructive">
              <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </p>
          )}
          <div className="flex flex-wrap gap-x-[1.125rem] pt-1.5 text-sm">
            <button type="button" className={link} onClick={add}>{t('pages.sharedCosts.addPerson')}</button>
            <button type="button" className={link} disabled={total <= 0} onClick={() => onChange(splitEvenly(parts, total))}>
              {t('pages.sharedCosts.splitEvenly')}
            </button>
          </div>
          <p className="flex items-baseline justify-between gap-4 pt-1.5 text-[0.9375rem]">
            {t('pages.sharedCosts.yourPart')}
            <span className="tabular-nums">
              <SensitiveValue>{debtText(Math.max(0, Math.round((total - partsTotal(parts)) * 100) / 100), money)}</SensitiveValue>
            </span>
          </p>
          <p className="pt-1.5 text-[0.8125rem] text-muted-foreground">{t('pages.sharedCosts.partHint')}</p>
        </div>
      )}
    </div>
  );
}
