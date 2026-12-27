import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';

interface OptionSwitchProps {
  id: string;
  icon: LucideIcon;
  label: string;
  hint: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  /** The option's fields, shown while it is on. */
  children?: ReactNode;
  /** Shows the fields while it is off, too. */
  open?: boolean;
}

/** A row of the add form that switches an extra on, with its fields opening below it. */
export function OptionSwitch({ id, icon: Icon, label, hint, checked, onCheckedChange, children, open = checked }: OptionSwitchProps) {
  return (
    <div className="border-t border-foreground/15">
      <div className="flex min-h-14 items-center gap-3.5">
        <Icon
          className={cn('h-[1.1875rem] w-[1.1875rem] shrink-0', checked ? 'text-primary' : 'text-muted-foreground')}
          strokeWidth={1.8}
          aria-hidden="true"
        />
        <label htmlFor={id} className="flex-1 cursor-pointer py-2 text-[0.9375rem] leading-snug text-foreground">
          {label}
          <span id={`${id}-hint`} className="block text-xs text-muted-foreground">{hint}</span>
        </label>
        <Switch
          id={id}
          checked={checked}
          onCheckedChange={onCheckedChange}
          aria-label={label}
          aria-describedby={`${id}-hint`}
        />
      </div>
      {open && children && <div className="pb-[1.125rem] pl-[2.0625rem]">{children}</div>}
    </div>
  );
}
