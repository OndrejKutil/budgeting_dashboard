import { useId, useMemo, useState, type KeyboardEvent } from 'react';

import { Input } from '@/components/ui/input';
import { useUser } from '@/contexts/user-context';
import type { DescriptionIndexEntry } from '@/lib/api/types';
import { searchDescriptions } from '@/lib/merchant';
import { cn } from '@/lib/utils';

interface DescriptionFieldProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
  index: DescriptionIndexEntry[];
  placeholder?: string;
  maxLength?: number;
  'aria-invalid'?: true;
  'aria-describedby'?: string;
}

/**
 * The merchant (or note) input with your own past ones listed under it as you type (an ARIA
 * combobox). Arrow keys move, Enter or a tap picks, Escape closes. Matching runs on the device
 * against the description index, so the list appears with no wait.
 */
export function DescriptionField({ id, value, onChange, index, ...inputProps }: DescriptionFieldProps) {
  const { formatNumber } = useUser();
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const options = useMemo(() => (open ? searchDescriptions(index, value) : []), [index, value, open]);
  const expanded = open && options.length > 0;

  const pick = (entry: DescriptionIndexEntry) => {
    onChange(entry.text);
    setOpen(false);
    setActive(-1);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!expanded) {
      if (event.key === 'ArrowDown' && value) {
        setOpen(true);
        event.preventDefault();
      }
      return;
    }
    if (event.key === 'ArrowDown') {
      setActive((current) => (current + 1) % options.length);
      event.preventDefault();
    } else if (event.key === 'ArrowUp') {
      setActive((current) => (current <= 0 ? options.length - 1 : current - 1));
      event.preventDefault();
    } else if (event.key === 'Enter' && active >= 0) {
      pick(options[active]);
      event.preventDefault();
    } else if (event.key === 'Escape') {
      // Close the list only; a second Escape closes the dialog as usual.
      setOpen(false);
      event.preventDefault();
      event.stopPropagation();
    }
  };

  return (
    <div className="relative">
      <Input
        id={id}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={expanded ? listId : undefined}
        aria-activedescendant={expanded && active >= 0 ? `${listId}-${active}` : undefined}
        autoComplete="off"
        {...inputProps}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onKeyDown={onKeyDown}
        onBlur={() => setOpen(false)}
      />
      {expanded && (
        <ul
          id={listId}
          role="listbox"
          className="absolute inset-x-0 top-full z-50 mt-1 max-h-64 overflow-y-auto rounded-xl border border-border bg-popover py-1 text-sm text-popover-foreground shadow-lg"
        >
          {options.map((entry, i) => (
            <li
              key={entry.key}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              // mousedown, not click: picking must happen before the input's blur closes the list.
              onMouseDown={(event) => {
                event.preventDefault();
                pick(entry);
              }}
              onMouseEnter={() => setActive(i)}
              className={cn(
                'flex cursor-pointer items-baseline justify-between gap-3 px-3 py-2',
                i === active && 'bg-foreground/[0.06]',
              )}
            >
              <span className="truncate">{entry.text}</span>
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                {formatNumber(entry.count)}×
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
