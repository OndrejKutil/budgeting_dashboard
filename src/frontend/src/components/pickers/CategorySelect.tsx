import { useEffect, useRef, useState, type AriaAttributes, type KeyboardEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Command as CommandPrimitive } from 'cmdk';
import { ChevronLeft, Loader2, Plus } from 'lucide-react';

import { CategoryIcon } from '@/components/CategoryIcon';
import { TextTabs } from '@/components/data/TextTabs';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Picker } from '@/components/ui/picker';
import { useUser } from '@/contexts/user-context';
import { getErrorMessage } from '@/lib/api/client';
import { categoriesApi } from '@/lib/api/endpoints/categories';
import type { Category } from '@/lib/api/types';
import { CATEGORY_ICONS, categoryIconName } from '@/lib/category-icons';
import { notify } from '@/lib/notify';
import { cn } from '@/lib/utils';
import { FieldTrigger, Panel, PanelAction, PanelList, pickedClass } from './parts';

/** The tabs, in order; `other` holds the system types. */
const TABS = ['expense', 'income', 'saving', 'investment', 'other'] as const;
type Tab = (typeof TABS)[number];
const tabOf = (type: string): Tab => (TABS as readonly string[]).includes(type) ? (type as Tab) : 'other';

const SPENDING = ['Core', 'Necessary', 'Fun', 'Future'] as const;
const fold = (text: string) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase();

interface CategorySelectProps extends Pick<AriaAttributes, 'aria-invalid' | 'aria-describedby'> {
  id: string;
  value: string;
  onValueChange: (value: string) => void;
  categories: Category[];
  placeholder: string;
  /** Only these types can be picked or created; all by default. */
  types?: string[];
}

export function CategorySelect({ id, value, onValueChange, categories, placeholder, types, ...aria }: CategorySelectProps) {
  const { t } = useUser();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<Tab>('expense');
  const [creating, setCreating] = useState(false);

  const selected = categories.find((c) => String(c.categories_id_pk) === value);
  const offered = categories
    .filter((c) => (c.is_active !== false || String(c.categories_id_pk) === value) && (!types || types.includes(c.type)))
    .sort((a, b) => a.category_name.localeCompare(b.category_name));
  const creatable = TABS.filter((key) => key !== 'other' && (!types || types.includes(key)));
  const tabs = TABS.filter((key) => creatable.includes(key) || offered.some((c) => tabOf(c.type) === key));
  const shownTab = tabs.includes(tab) ? tab : tabs[0];
  const needle = fold(query.trim());
  const shown = offered.filter((c) => (needle ? fold(c.category_name).includes(needle) : tabOf(c.type) === shownTab));

  const tabLabel: Record<Tab, string> = {
    expense: t('types.expense'),
    income: t('types.income'),
    saving: t('types.saving'),
    investment: t('types.investment'),
    other: t('pages.transactions.pickerOther'),
  };

  const change = (next: boolean) => {
    setOpen(next);
    if (!next) return;
    setQuery('');
    setCreating(false);
    setTab(selected ? tabOf(selected.type) : 'expense');
  };

  const pick = (categoryId: string) => {
    onValueChange(categoryId);
    setOpen(false);
  };

  // A new category is picked once the list holds it, so the caller's handler knows its type.
  const [created, setCreated] = useState<string | null>(null);
  const pickRef = useRef(pick);
  pickRef.current = pick;
  useEffect(() => {
    if (!created || !categories.some((c) => String(c.categories_id_pk) === created)) return;
    setCreated(null);
    pickRef.current(created);
  }, [created, categories]);

  return (
    <Picker
      open={open}
      onOpenChange={change}
      title={t('common.category')}
      trigger={
        <FieldTrigger id={id} open={open} placeholder={placeholder} {...aria}>
          {selected?.category_name}
        </FieldTrigger>
      }
    >
      {creating ? (
        <NewCategory
          name={query.trim()}
          type={shownTab !== 'other' && creatable.includes(shownTab) ? shownTab : creatable[0]}
          types={creatable}
          typeLabels={tabLabel}
          onBack={() => setCreating(false)}
          onCreated={setCreated}
        />
      ) : (
        <Panel
          label={t('common.category')}
          start={value || undefined}
          search={{ value: query, onChange: setQuery, placeholder: t('pages.transactions.pickerSearch') }}
        >
          {!needle && tabs.length > 1 && (
            <TextTabs
              label={t('common.type')}
              options={tabs.map((key) => ({ value: key, label: tabLabel[key] }))}
              value={shownTab}
              onChange={setTab}
              className="shrink-0 flex-nowrap gap-x-5 overflow-x-auto border-b border-border px-1 text-sm"
            />
          )}
          <PanelList className="h-[16rem] shrink">
            {shown.length === 0 && (
              <p className="px-2 py-3 text-sm text-muted-foreground">{t('pages.transactions.pickerNothing')}</p>
            )}
            <div className="grid grid-cols-3 gap-2">
              {shown.map((category) => {
                const key = String(category.categories_id_pk);
                return (
                  <CommandPrimitive.Item
                    key={key}
                    value={key}
                    onSelect={() => pick(key)}
                    aria-current={key === value || undefined}
                    className={cn(
                      'flex min-h-[4.75rem] cursor-pointer select-none flex-col items-center justify-center gap-1.5 rounded-2xl border border-transparent bg-foreground/[0.04] p-1.5 text-center text-[0.8125rem] leading-tight data-[selected=true]:bg-foreground/[0.1]',
                      key === value && cn('border-primary', pickedClass),
                    )}
                  >
                    <CategoryIcon category={category} size={1.75} className="!bg-transparent !text-foreground" />
                    <span className="line-clamp-2 break-words">{category.category_name}</span>
                  </CommandPrimitive.Item>
                );
              })}
            </div>
          </PanelList>
          {creatable.length > 0 && (
            <PanelAction icon={<Plus className="h-[1.125rem] w-[1.125rem] shrink-0" aria-hidden="true" />} onSelect={() => setCreating(true)}>
              {needle && shown.length === 0
                ? t('pages.transactions.pickerCreateNamed', { name: query.trim() })
                : t('pages.transactions.pickerNewCategory')}
            </PanelAction>
          )}
        </Panel>
      )}
    </Picker>
  );
}

interface NewCategoryProps {
  name: string;
  type: Tab;
  types: Tab[];
  typeLabels: Record<Tab, string>;
  onBack: () => void;
  onCreated: (categoryId: string) => void;
}

function NewCategory({ name: startName, type: startType, types, typeLabels, onBack, onCreated }: NewCategoryProps) {
  const { t } = useUser();
  const queryClient = useQueryClient();
  const [name, setName] = useState(startName);
  const [type, setType] = useState<Tab>(startType);
  const [spending, setSpending] = useState<(typeof SPENDING)[number]>('Core');
  const [icon, setIcon] = useState<string | null>(null);
  const shownIcon = icon ?? categoryIconName({ category_name: name, type });

  const mutation = useMutation({
    mutationFn: categoriesApi.create,
    onSuccess: async (response) => {
      const made = response.data?.[0];
      await queryClient.invalidateQueries({ queryKey: ['categories'] });
      if (made) onCreated(String(made.categories_id_pk));
    },
    onError: (error) => notify.error(t('common.error'), { description: getErrorMessage(error, t('pages.categories.createFailed')) }),
  });

  const save = () => {
    if (!name.trim() || mutation.isPending) return;
    mutation.mutate({
      category_name: name.trim(),
      type,
      spending_type: type === 'expense' ? spending : type === 'income' ? 'Income' : 'Future',
      icon,
    });
  };
  // Not a <form>: its submit would travel up to the form the picker sits in.
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    save();
  };

  const spendingLabel = { Core: t('types.core'), Necessary: t('types.necessary'), Fun: t('types.fun'), Future: t('types.future') };

  return (
    <div
      className="flex max-h-[min(32rem,var(--radix-popover-content-available-height,75vh))] flex-col gap-3 overflow-y-auto p-4"
      onWheel={(event) => event.stopPropagation()}
      onTouchMove={(event) => event.stopPropagation()}
    >
      <button
        type="button"
        onClick={onBack}
        className="flex min-h-11 items-center gap-2 self-start rounded-sm text-[1.0625rem] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ChevronLeft className="h-[1.125rem] w-[1.125rem]" aria-hidden="true" />
        {t('pages.transactions.pickerNewCategory')}
      </button>
      <label className="grid gap-1 text-[0.8125rem] text-muted-foreground">
        {t('pages.transactions.pickerName')}
        <Input data-cell="" autoFocus value={name} onChange={(event) => setName(event.target.value)} onKeyDown={onKeyDown} className="text-foreground" />
      </label>
      {types.length > 1 && (
        <TextTabs
          label={t('common.type')}
          options={types.map((key) => ({ value: key, label: typeLabels[key] }))}
          value={type}
          onChange={setType}
          className="gap-x-5 border-b border-border text-sm"
        />
      )}
      {type === 'expense' && (
        <TextTabs
          label={t('pages.categories.spendingType')}
          options={SPENDING.map((key) => ({ value: key, label: spendingLabel[key] }))}
          value={spending}
          onChange={setSpending}
          className="gap-x-5 border-b border-border text-sm"
        />
      )}
      <div role="group" aria-label={t('pages.categories.icon')} className="grid h-[9.5rem] min-h-[5.75rem] grid-cols-6 gap-2 overflow-y-auto p-0.5">
        {Object.entries(CATEGORY_ICONS).map(([key, Icon]) => (
          <button
            key={key}
            type="button"
            aria-label={key.replace(/-/g, ' ')}
            aria-pressed={key === shownIcon}
            onClick={() => setIcon(key)}
            className={cn(
              'grid h-11 place-items-center rounded-xl border border-transparent bg-foreground/[0.05] hover:bg-foreground/[0.1] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              key === shownIcon && 'border-primary',
            )}
          >
            <Icon className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
          </button>
        ))}
      </div>
      <Button type="button" onClick={save} disabled={!name.trim() || mutation.isPending} className="h-11 shrink-0">
        {mutation.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
        {t('pages.transactions.pickerCreateAndPick')}
      </Button>
    </div>
  );
}
