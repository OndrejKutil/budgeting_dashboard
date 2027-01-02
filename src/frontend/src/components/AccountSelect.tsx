/**
 * The one account picker used by every form and filter in the app.
 *
 * A flat alphabetical list stops being useful the moment you hold the same bank in two
 * currencies: "Revolut CZK" and "Revolut EUR" sort next to each other by luck, while
 * "IBKR USD" lands between two CZK accounts it has nothing to do with. The Accounts page
 * already solved this — groups first, then your main currency, then the foreign ones — so
 * this mirrors that shape instead of inventing a second mental model for the dropdown.
 *
 * Each row also carries its balance, because the question behind picking an account is
 * usually "which one has the money / which one did this come out of".
 *
 * Headers only appear when they earn their keep: with no groups and no foreign accounts
 * the list renders flat. "New account" at the bottom creates one without leaving the form.
 */

import { useState } from 'react';
import { Command as CommandPrimitive } from 'cmdk';
import { Check, Plus } from 'lucide-react';

import { CategoryIcon } from '@/components/CategoryIcon';
import { CreateAccountDialog } from '@/components/CreateAccountDialog';
import { FieldTrigger, Panel, PanelAction, PanelList, groupClass, pickedClass, rowClass } from '@/components/pickers/parts';
import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { Picker } from '@/components/ui/picker';
import { useUser } from '@/contexts/user-context';
import { accountLabel, useAccountSections } from '@/hooks/use-account-sections';
import type { Account } from '@/lib/api/types';
import { formatMoney } from '@/lib/currency';
import { cn } from '@/lib/utils';

/** The muted balance that trails an account in a picker, blurred under privacy mode. */
export function AccountBalance({ account }: { account: Account }) {
  const { currency: userCurrency } = useUser();
  if (account.current_balance === null || account.current_balance === undefined) return null;
  return (
    <SensitiveValue className="shrink-0 text-xs text-muted-foreground">
      {formatMoney(account.current_balance, account.currency || userCurrency)}
    </SensitiveValue>
  );
}

interface AccountSelectProps {
  value: string;
  onValueChange: (value: string) => void;
  accounts: Account[];
  placeholder: string;
  excludeIds?: string[];
  includeInactive?: boolean;
  id?: string;
  className?: string;
  disabled?: boolean;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
}

export function AccountSelect({
  value,
  onValueChange,
  accounts,
  placeholder,
  excludeIds,
  includeInactive,
  id,
  className,
  disabled,
  'aria-invalid': ariaInvalid,
  'aria-describedby': ariaDescribedBy,
}: AccountSelectProps) {
  const { t } = useUser();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const sections = useAccountSections(accounts, {
    excludeIds,
    includeInactive,
    keepIds: value ? [value] : [],
  });

  // With everything in one bucket the headers are noise.
  const showLabels = sections.length > 1;
  const count = sections.reduce((sum, section) => sum + section.items.length, 0);
  const needle = query.trim().toLocaleLowerCase();
  const selected = accounts.find(a => a.accounts_id_pk === value);

  const renderItem = (acc: Account) => {
    const picked = acc.accounts_id_pk === value;
    return (
      <CommandPrimitive.Item
        key={acc.accounts_id_pk}
        value={acc.accounts_id_pk}
        onSelect={() => {
          onValueChange(acc.accounts_id_pk);
          setOpen(false);
        }}
        aria-current={picked || undefined}
        className={cn(rowClass, picked && pickedClass)}
      >
        <CategoryIcon category={{ icon: 'wallet' }} size={2.25} />
        <span className="min-w-0 flex-1 truncate">{accountLabel(acc)}</span>
        <AccountBalance account={acc} />
        <Check className={cn('h-4 w-4 shrink-0 text-primary', !picked && 'invisible')} aria-hidden="true" />
      </CommandPrimitive.Item>
    );
  };

  return (
    <>
      <Picker
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) setQuery('');
        }}
        title={t('common.account')}
        trigger={
          <FieldTrigger
            id={id}
            open={open}
            placeholder={placeholder}
            className={className}
            disabled={disabled}
            aria-invalid={ariaInvalid}
            aria-describedby={ariaDescribedBy}
          >
            {selected ? accountLabel(selected) : null}
          </FieldTrigger>
        }
      >
        <Panel
          label={t('common.account')}
          start={value || undefined}
          search={count > 7 ? { value: query, onChange: setQuery, placeholder: t('pages.transactions.pickerSearch') } : undefined}
        >
          <PanelList>
            {sections.map(section => {
              const items = section.items.filter(a => a.account_name.toLocaleLowerCase().includes(needle));
              if (!items.length) return null;
              return (
                <CommandPrimitive.Group key={section.key} heading={showLabels ? section.label : undefined} className={groupClass}>
                  {items.map(renderItem)}
                </CommandPrimitive.Group>
              );
            })}
            <PanelAction
              icon={<Plus className="h-[1.125rem] w-[1.125rem] shrink-0" aria-hidden="true" />}
              onSelect={() => {
                setOpen(false);
                setCreating(true);
              }}
            >
              {t('pages.transactions.pickerNewAccount')}
            </PanelAction>
          </PanelList>
        </Panel>
      </Picker>
      {creating && (
        <CreateAccountDialog
          open
          onOpenChange={setCreating}
          onCreated={(accountId) => {
            setCreating(false);
            if (accountId) onValueChange(accountId);
          }}
        />
      )}
    </>
  );
}
