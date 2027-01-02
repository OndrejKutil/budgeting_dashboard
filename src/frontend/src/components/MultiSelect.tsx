/**
 * The picker for filters that accept more than one value: a panel like the other pickers, with a
 * search, ticks and a Clear at the bottom.
 *
 * Empty selection means "no filter", which is why the trigger says "All accounts" rather
 * than "0 selected": nothing picked is the unfiltered state, not an empty result.
 */

import { Check, ChevronDown } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Command as CommandPrimitive } from 'cmdk';

import { Panel, PanelAction, PanelList, groupClass, rowClass } from '@/components/pickers/parts';
import { Picker } from '@/components/ui/picker';
import { useUser } from '@/contexts/user-context';
import { fieldLine } from '@/components/ui/field-line';
import { cn } from '@/lib/utils';

export interface MultiSelectOption {
  value: string;
  label: string;
  /**
   * Trigger text when this is the only pick, where the option's group header is no longer
   * on screen to disambiguate it — "November 2025" rather than a bare "November".
   */
  triggerLabel?: string;
  /** Muted text trailing the label — an account balance, say. */
  hint?: ReactNode;
}

export interface MultiSelectGroup {
  key: string;
  /** Omit on a lone group to render the options without a header. */
  label?: string;
  options: MultiSelectOption[];
}

interface MultiSelectProps {
  groups: MultiSelectGroup[];
  selected: string[];
  onChange: (values: string[]) => void;
  /** Trigger text when nothing is selected, e.g. "All accounts". */
  allLabel: string;
  className?: string;
  id?: string;
  /**
   * `field` matches SelectTrigger (label-over-a-line). `quiet` is the filter-bar look: plain
   * text with a chevron, brighter with an amber underline while a value is picked.
   */
  variant?: 'field' | 'quiet';
  /** Trigger text when nothing is selected but the control is still doing something (e.g. "All of 2026"). */
  idleLabel?: string;
  /** Actions pinned above the options, e.g. quick date ranges. They close the menu. */
  quickActions?: { key: string; label: string; onSelect: () => void }[];
  /** Accessible name for the trigger; falls back to the visible text. */
  ariaLabel?: string;
  /** A way from the options to editing them, shown in the same panel. */
  manage?: { label: string; render: (back: () => void) => ReactNode };
}

const TRIGGER_FIELD = cn('flex h-[42px] w-full items-center justify-between gap-2 py-0 text-left text-base md:text-[15px]', fieldLine);
const TRIGGER_QUIET =
  'inline-flex items-center gap-1 whitespace-nowrap rounded-sm py-2 text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

export function MultiSelect({
  groups,
  selected,
  onChange,
  allLabel,
  className,
  id,
  variant = 'field',
  idleLabel,
  quickActions,
  ariaLabel,
  manage,
}: MultiSelectProps) {
  const { t } = useUser();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [managing, setManaging] = useState(false);

  const options = groups.flatMap(group => group.options);
  const chosen = new Set(selected);

  const toggle = (value: string) => {
    const next = chosen.has(value)
      ? selected.filter(v => v !== value)
      : [...selected, value];
    onChange(next);
  };

  // One pick reads better as its own name than as "1 selected"; past that the names stop
  // fitting in a filter-grid cell and a count is the only honest summary.
  const onlyPick = selected.length === 1 ? options.find(o => o.value === selected[0]) : undefined;
  const triggerLabel =
    selected.length === 0
      ? (idleLabel ?? allLabel)
      : selected.length === 1
        ? (onlyPick ? (onlyPick.triggerLabel ?? onlyPick.label) : allLabel)
        : t('common.countSelected', { count: selected.length });

  const needle = query.trim().toLocaleLowerCase();

  return (
    <Picker
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setManaging(false);
        if (next) setQuery('');
      }}
      title={ariaLabel ?? allLabel}
      trigger={
          <button
            type="button"
            id={id}
            aria-label={ariaLabel ? `${ariaLabel}: ${triggerLabel}` : undefined}
            className={cn(
              variant === 'quiet' ? TRIGGER_QUIET : TRIGGER_FIELD,
              variant === 'quiet' && selected.length > 0 && 'text-foreground',
              className,
            )}
          >
            {/* The quiet variant draws its amber underline as a border: text-decoration does not
                reach into an inline-flex trigger, and a border is not clipped by `truncate`. */}
            <span
              className={cn(
                'truncate',
                variant === 'field' && selected.length === 0 && 'text-muted-foreground dark:text-muted-foreground/80',
                // Mirrored space above the underline keeps the text centred on the chevron and the row.
                variant === 'quiet' && 'max-w-[12rem] border-y-2 border-t-transparent py-[3px]',
                variant === 'quiet' && (selected.length > 0 ? 'border-b-primary' : 'border-b-transparent'),
              )}
            >
              {triggerLabel}
            </span>
            <ChevronDown className={cn('shrink-0 opacity-60', variant === 'quiet' ? 'h-3.5 w-3.5' : 'h-4 w-4')} aria-hidden="true" />
          </button>
      }
    >
      {managing && manage ? (
        manage.render(() => setManaging(false))
      ) : (
      <Panel
        label={ariaLabel ?? allLabel}
        search={options.length > 6 ? { value: query, onChange: setQuery, placeholder: t('pages.transactions.pickerSearch') } : undefined}
      >
        {!needle && quickActions && (
          <div className="flex shrink-0 flex-wrap gap-2">
            {quickActions.map(action => (
              <button
                key={action.key}
                type="button"
                onClick={() => {
                  action.onSelect();
                  setOpen(false);
                }}
                className="min-h-10 rounded-full border border-border px-3.5 text-sm transition-colors hover:bg-foreground/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {action.label}
              </button>
            ))}
          </div>
        )}
        <PanelList>
          {groups.map(group => {
            const shown = group.options.filter(option => `${option.label} ${group.label ?? ''}`.toLocaleLowerCase().includes(needle));
            if (!shown.length) return null;
            return (
              <CommandPrimitive.Group key={group.key} heading={group.label} className={groupClass}>
                {shown.map(option => {
                  const ticked = chosen.has(option.value);
                  return (
                    <CommandPrimitive.Item
                      key={option.value}
                      value={option.value}
                      // Stays open, so several can be ticked.
                      onSelect={() => toggle(option.value)}
                      aria-checked={ticked}
                      className={cn(rowClass, 'min-h-11')}
                    >
                      <span
                        className={cn(
                          'grid h-[1.125rem] w-[1.125rem] shrink-0 place-items-center rounded-md border',
                          ticked ? 'border-primary bg-primary text-primary-foreground' : 'border-foreground/35',
                        )}
                        aria-hidden="true"
                      >
                        {ticked && <Check className="h-3.5 w-3.5" />}
                      </span>
                      <span className="min-w-0 flex-1 truncate">{option.label}</span>
                      {option.hint}
                    </CommandPrimitive.Item>
                  );
                })}
              </CommandPrimitive.Group>
            );
          })}
        </PanelList>
        {manage && (
          <PanelAction value="manage" onSelect={() => setManaging(true)}>
            {manage.label}
          </PanelAction>
        )}
        <div className="flex shrink-0 items-center justify-between gap-3 border-t border-border px-2 pt-1 text-sm">
          <span className="text-muted-foreground">
            {selected.length ? t('pages.transactions.pickerPicked', { count: selected.length }) : allLabel}
          </span>
          <button
            type="button"
            onClick={() => onChange([])}
            disabled={selected.length === 0}
            className="min-h-11 rounded-sm text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
          >
            {t('pages.transactions.pickerClear')}
          </button>
        </div>
      </Panel>
      )}
    </Picker>
  );
}
