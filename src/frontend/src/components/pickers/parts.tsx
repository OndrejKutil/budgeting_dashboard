/**
 * What the pickers share: a field-line button that opens a panel (a sheet on a phone), with an
 * optional search, rows the arrow keys move through, and an action at the bottom. The calendar's
 * sibling; both open through `Picker`.
 */

import { forwardRef, type ButtonHTMLAttributes, type ReactNode, type KeyboardEvent, type Ref } from 'react';
import { Command as CommandPrimitive } from 'cmdk';
import { ChevronDown, Search } from 'lucide-react';

import { fieldLine } from '@/components/ui/field-line';
import { isTouchScreen } from '@/lib/touch';
import { cn } from '@/lib/utils';

interface FieldTriggerProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  open: boolean;
  placeholder: string;
}

export const FieldTrigger = forwardRef(function FieldTrigger(
  { open, placeholder, children, className, ...props }: FieldTriggerProps,
  ref: Ref<HTMLButtonElement>,
) {
  return (
    <button
      ref={ref}
      type="button"
      className={cn(
        'flex h-[2.625rem] w-full items-center justify-between gap-2 py-0 text-left text-base md:text-[0.9375rem]',
        fieldLine,
        open && 'border-primary dark:border-primary',
        className,
      )}
      {...props}
    >
      <span className={cn('min-w-0 truncate', !children && 'text-muted-foreground dark:text-muted-foreground/80')}>
        {children || placeholder}
      </span>
      <ChevronDown className="h-4 w-4 shrink-0 opacity-60" aria-hidden="true" />
    </button>
  );
});

interface PanelProps {
  label: string;
  children: ReactNode;
  /** The row the keyboard starts on: the picked one. */
  start?: string;
  /** Present when the list can be searched. */
  search?: { value: string; onChange: (value: string) => void; placeholder: string };
  /** Take the focus when shown again inside an already open picker (not on touch screens). */
  refocus?: boolean;
  onKeyDown?: (event: KeyboardEvent) => void;
}

export function Panel({ label, children, start, search, refocus, onKeyDown }: PanelProps) {
  // `data-cell` is what Picker focuses on opening. A touch screen gets the panel, not the search, so
  // the keyboard doesn't cover the choices before you ask for it. Not `useIsMobile`: it is still
  // false on the first render, which is when the focus is given.
  const touch = isTouchScreen();
  const focusHere = { 'data-cell': '', tabIndex: 0 } as const;

  return (
    <CommandPrimitive
      label={label}
      shouldFilter={false}
      loop
      defaultValue={start}
      onKeyDown={onKeyDown}
      {...(!search || touch ? focusHere : {})}
      // The panel is outside the dialog it belongs to, whose scroll lock would swallow scrolling.
      onWheel={(event) => event.stopPropagation()}
      onTouchMove={(event) => event.stopPropagation()}
      className="flex max-h-[min(30rem,var(--radix-popover-content-available-height,70vh))] flex-col gap-2 p-3 outline-none"
    >
      {search && (
        <label className="flex h-11 shrink-0 items-center gap-2.5 rounded-full bg-foreground/[0.06] px-4 text-muted-foreground">
          <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
          <CommandPrimitive.Input
            value={search.value}
            onValueChange={search.onChange}
            placeholder={search.placeholder}
            className="min-w-0 flex-1 bg-transparent text-base text-foreground outline-none placeholder:text-muted-foreground md:text-sm"
            {...(touch ? {} : focusHere)}
            autoFocus={refocus && !touch}
          />
        </label>
      )}
      {children}
    </CommandPrimitive>
  );
}

export function PanelList({ children, className }: { children: ReactNode; className?: string }) {
  return <CommandPrimitive.List className={cn('min-h-0 overflow-y-auto overscroll-contain', className)}>{children}</CommandPrimitive.List>;
}

export const groupClass =
  '[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:text-muted-foreground';

export const rowClass =
  'flex min-h-[3.25rem] cursor-pointer select-none items-center gap-3 rounded-2xl px-2 py-1.5 text-[0.9375rem] data-[selected=true]:bg-foreground/[0.08]';

export const pickedClass = 'bg-primary/[0.12] data-[selected=true]:bg-primary/[0.18]';

/** "New account" and friends, reached with the arrows like any row. */
export function PanelAction({
  icon,
  children,
  onSelect,
  value = 'panel-action',
  className,
}: {
  icon?: ReactNode;
  children: ReactNode;
  onSelect: () => void;
  /** Distinct per action when a panel has two. */
  value?: string;
  className?: string;
}) {
  return (
    <CommandPrimitive.Item
      value={value}
      onSelect={onSelect}
      className={cn(
        'flex min-h-11 shrink-0 cursor-pointer select-none items-center gap-2.5 rounded-2xl px-2 text-[0.9375rem] text-primary data-[selected=true]:bg-foreground/[0.08]',
        className,
      )}
    >
      {icon}
      <span className="min-w-0 truncate">{children}</span>
    </CommandPrimitive.Item>
  );
}
