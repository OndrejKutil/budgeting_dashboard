import { useState } from 'react';
import { ChevronDown } from 'lucide-react';

import { CategoryIcon } from '@/components/CategoryIcon';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { fieldLine } from '@/components/ui/field-line';
import { useUser } from '@/contexts/user-context';
import { CATEGORY_ICONS, categoryIconName } from '@/lib/category-icons';
import { cn } from '@/lib/utils';

interface CategoryIconPickerProps {
  id: string;
  /** The stored icon; null = chosen from the name. */
  value: string | null;
  onChange: (icon: string | null) => void;
  /** Name and type as currently typed, to preview the automatic choice. */
  categoryName: string;
  categoryType: string;
}

const label = (name: string) => name.replace(/-/g, ' ');

export function CategoryIconPicker({ id, value, onChange, categoryName, categoryType }: CategoryIconPickerProps) {
  const { t } = useUser();
  const [open, setOpen] = useState(false);
  const automatic = categoryIconName({ category_name: categoryName, type: categoryType });
  const current = value && CATEGORY_ICONS[value] ? value : null;

  const choose = (icon: string | null) => {
    onChange(icon);
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          id={id}
          type="button"
          className={cn('flex h-[2.625rem] w-full items-center gap-3 py-0 text-left text-base md:text-[0.9375rem]', fieldLine)}
        >
          <CategoryIcon category={{ category_name: categoryName, type: categoryType, icon: current }} size={1.75} />
          <span className="flex-1 truncate">
            {current ? label(current) : t('pages.categories.iconAutomatic')}
          </span>
          <ChevronDown className="h-4 w-4 shrink-0 opacity-50" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(22rem,calc(100vw-2rem))] p-3">
        <button
          type="button"
          aria-pressed={current === null}
          onClick={() => choose(null)}
          className={cn(
            'mb-2 flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left text-sm',
            'hover:bg-foreground/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            current === null && 'bg-foreground/[0.06]',
          )}
        >
          <CategoryIcon category={{ icon: automatic }} size={1.75} />
          <span>
            {t('pages.categories.iconAutomatic')}
            <span className="block text-xs text-muted-foreground">{t('pages.categories.iconAutomaticHint')}</span>
          </span>
        </button>
        <div role="group" aria-label={t('pages.categories.icon')} className="grid max-h-64 grid-cols-7 gap-1 overflow-y-auto">
          {Object.keys(CATEGORY_ICONS).map((name) => (
            <button
              key={name}
              type="button"
              title={label(name)}
              aria-label={label(name)}
              aria-pressed={current === name}
              onClick={() => choose(name)}
              className={cn(
                'flex aspect-square items-center justify-center rounded-lg',
                'hover:bg-foreground/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                current === name && 'bg-primary/15 ring-1 ring-primary/60',
              )}
            >
              <CategoryIcon category={{ icon: name }} size={2.5} className="bg-transparent text-foreground/80" />
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
