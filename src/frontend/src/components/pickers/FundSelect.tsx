import { useEffect, useRef, useState, type AriaAttributes, type KeyboardEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Command as CommandPrimitive } from 'cmdk';
import { Check, ChevronLeft, Loader2, Plus } from 'lucide-react';

import { CategoryIcon } from '@/components/CategoryIcon';
import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Picker } from '@/components/ui/picker';
import { useUser } from '@/contexts/user-context';
import { getErrorMessage } from '@/lib/api/client';
import { fundsApi } from '@/lib/api/endpoints/funds';
import { tokenManager } from '@/lib/api/client';
import type { SavingsFund } from '@/lib/api/types';
import { formatMoneyShort } from '@/lib/currency';
import { notify } from '@/lib/notify';
import { cn } from '@/lib/utils';
import { FieldTrigger, Panel, PanelAction, PanelList, pickedClass, rowClass } from './parts';

const NONE = 'none';

interface FundSelectProps extends Pick<AriaAttributes, 'aria-invalid' | 'aria-describedby'> {
  id: string;
  /** A fund's id, or empty for none. */
  value: string;
  onValueChange: (value: string) => void;
  funds: SavingsFund[];
  placeholder: string;
  /** Offers "None", which gives an empty value. */
  allowNone?: boolean;
  /** Offers "New fund". Off where only a fund that already holds money makes sense. */
  allowNew?: boolean;
}

export function FundSelect({ id, value, onValueChange, funds, placeholder, allowNone, allowNew, ...aria }: FundSelectProps) {
  const { t, currency } = useUser();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);

  const selected = funds.find((f) => f.savings_funds_id_pk === value);
  const active = funds
    .filter((f) => f.fund_is_active !== false || f.savings_funds_id_pk === value)
    .sort((a, b) => a.fund_name.localeCompare(b.fund_name));
  const needle = query.trim().toLocaleLowerCase();
  const shown = active.filter((f) => f.fund_name.toLocaleLowerCase().includes(needle));

  const change = (next: boolean) => {
    setOpen(next);
    if (!next) return;
    setQuery('');
    setCreating(false);
  };

  const pick = (fundId: string) => {
    onValueChange(fundId);
    setOpen(false);
  };

  const [created, setCreated] = useState<string | null>(null);
  const pickRef = useRef(pick);
  pickRef.current = pick;
  useEffect(() => {
    if (!created || !funds.some((f) => f.savings_funds_id_pk === created)) return;
    setCreated(null);
    pickRef.current(created);
  }, [created, funds]);

  return (
    <Picker
      open={open}
      onOpenChange={change}
      title={t('pages.transactions.savingsFund')}
      trigger={
        <FieldTrigger id={id} open={open} placeholder={placeholder} {...aria}>
          {selected?.fund_name ?? (allowNone && !value ? t('common.none') : undefined)}
        </FieldTrigger>
      }
    >
      {creating ? (
        <NewFund onBack={() => setCreating(false)} onCreated={setCreated} />
      ) : (
        <Panel
          label={t('pages.transactions.savingsFund')}
          start={value || (allowNone ? NONE : undefined)}
          search={active.length > 7 ? { value: query, onChange: setQuery, placeholder: t('pages.transactions.pickerSearch') } : undefined}
        >
          <PanelList>
            {shown.map((fund) => {
              const held = fund.current_amount ?? 0;
              const reached = fund.target_amount > 0 ? Math.min(100, Math.max(0, (held / fund.target_amount) * 100)) : null;
              const picked = fund.savings_funds_id_pk === value;
              return (
                <CommandPrimitive.Item
                  key={fund.savings_funds_id_pk}
                  value={fund.savings_funds_id_pk}
                  onSelect={() => pick(fund.savings_funds_id_pk)}
                  aria-current={picked || undefined}
                  className={cn(rowClass, picked && pickedClass)}
                >
                  <CategoryIcon category={{ icon: 'piggy-bank' }} size={2.25} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{fund.fund_name}</span>
                    {reached !== null && (
                      <span className="mt-1.5 block h-[3px] rounded-full bg-foreground/10" aria-hidden="true">
                        <span className="block h-full rounded-full bg-[hsl(var(--chart-savings))]" style={{ width: `${reached}%` }} />
                      </span>
                    )}
                  </span>
                  <SensitiveValue className="shrink-0 text-sm tabular-nums text-muted-foreground">
                    {formatMoneyShort(held, currency)}
                  </SensitiveValue>
                  <Check className={cn('h-4 w-4 shrink-0 text-primary', !picked && 'invisible')} aria-hidden="true" />
                </CommandPrimitive.Item>
              );
            })}
            {allowNone && !needle && (
              <CommandPrimitive.Item value={NONE} onSelect={() => pick('')} className={cn(rowClass, !value && pickedClass)}>
                <span className="flex-1">{t('common.none')}</span>
                <Check className={cn('h-4 w-4 shrink-0 text-primary', value && 'invisible')} aria-hidden="true" />
              </CommandPrimitive.Item>
            )}
            {allowNew && (
              <PanelAction icon={<Plus className="h-[1.125rem] w-[1.125rem] shrink-0" aria-hidden="true" />} onSelect={() => setCreating(true)}>
                {t('pages.transactions.pickerNewFund')}
              </PanelAction>
            )}
          </PanelList>
        </Panel>
      )}
    </Picker>
  );
}

function NewFund({ onBack, onCreated }: { onBack: () => void; onCreated: (fundId: string) => void }) {
  const { t } = useUser();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [target, setTarget] = useState('');

  const mutation = useMutation({
    mutationFn: fundsApi.create,
    onSuccess: async (response) => {
      const made = response.data?.[0];
      await queryClient.invalidateQueries({ queryKey: ['funds'] });
      if (made) onCreated(made.savings_funds_id_pk);
    },
    onError: (error) => notify.error(t('common.error'), { description: getErrorMessage(error, t('pages.funds.createFailed')) }),
  });

  const save = () => {
    const userId = tokenManager.getUserId();
    if (!name.trim() || mutation.isPending) return;
    if (!userId) return notify.error(t('common.authenticationError'), { description: t('pages.funds.userIdMissing') });
    mutation.mutate({ user_id_fk: userId, fund_name: name.trim(), target_amount: Number(target) || 0 });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    save();
  };

  return (
    <div className="grid max-h-[var(--radix-popover-content-available-height,75vh)] gap-4 overflow-y-auto p-4">
      <button
        type="button"
        onClick={onBack}
        className="flex min-h-11 items-center gap-2 justify-self-start rounded-sm text-[1.0625rem] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ChevronLeft className="h-[1.125rem] w-[1.125rem]" aria-hidden="true" />
        {t('pages.transactions.pickerNewFund')}
      </button>
      <label className="grid gap-1 text-[0.8125rem] text-muted-foreground">
        {t('pages.transactions.pickerName')}
        <Input autoFocus value={name} onChange={(event) => setName(event.target.value)} onKeyDown={onKeyDown} className="text-foreground" />
      </label>
      <label className="grid gap-1 text-[0.8125rem] text-muted-foreground">
        {t('pages.funds.targetAmount')}
        <Input
          inputMode="numeric"
          value={target}
          onChange={(event) => setTarget(event.target.value.replace(/\D/g, ''))}
          onKeyDown={onKeyDown}
          className="tabular-nums text-foreground"
        />
      </label>
      <Button type="button" onClick={save} disabled={!name.trim() || mutation.isPending} className="h-11">
        {mutation.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
        {t('pages.transactions.pickerCreateAndPick')}
      </Button>
    </div>
  );
}
