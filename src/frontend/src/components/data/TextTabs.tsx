import { cn } from '@/lib/utils';

interface TextTabsProps<T extends string> {
  /** Accessible name of the group. */
  label: string;
  options: { value: NoInfer<T>; label: string }[];
  value: T;
  onChange: (value: NoInfer<T>) => void;
  className?: string;
}

/** A choice of view as underlined text, the way the rest of the app does it. */
export function TextTabs<T extends string>({ label, options, value, onChange, className }: TextTabsProps<T>) {
  return (
    <div role="group" aria-label={label} className={cn('flex flex-wrap gap-x-6 text-[0.9375rem]', className)}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(option.value)}
            className={cn(
              'min-h-11 whitespace-nowrap rounded-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              selected ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <span className={cn('border-b-2 pb-[0.1875rem]', selected ? 'border-primary' : 'border-transparent')}>{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}
