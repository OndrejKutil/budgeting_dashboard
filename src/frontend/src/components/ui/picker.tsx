import { type CSSProperties, type ReactElement, type ReactNode } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';

import { DialogOverlay } from '@/components/ui/dialog';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useHiddenViewportInsets } from '@/hooks/use-hidden-viewport-insets';
import { useIsMobile } from '@/hooks/use-mobile';
import { cn } from '@/lib/utils';

interface PickerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The button that opens it. */
  trigger: ReactElement;
  /** Names the panel for screen readers. */
  title: string;
  children: ReactNode;
}

// Solid, not glass: text behind a calendar would show through between the numbers.
const surface = 'border border-foreground/[0.14] bg-popover text-popover-foreground shadow-2xl outline-none dark:bg-[hsl(220_7%_11%)]';

/** Focus starts on the picked cell rather than on the first button. */
const focusCell = (event: Event) => {
  const cell = (event.currentTarget as HTMLElement | null)?.querySelector<HTMLElement>('[data-cell][tabindex="0"]');
  if (!cell) return;
  event.preventDefault();
  cell.focus({ preventScroll: true });
};

/** A calendar panel under its button, or a sheet at the bottom of the screen on a phone. */
export function Picker({ open, onOpenChange, trigger, title, children }: PickerProps) {
  const isMobile = useIsMobile();
  // The sheet stays above the on-screen keyboard, and panels size themselves to what is left.
  const hidden = useHiddenViewportInsets(open && isMobile);
  const aboveKeyboard = hidden.bottom
    ? ({
        bottom: hidden.bottom + 8,
        '--radix-popover-content-available-height': `${window.innerHeight - hidden.top - hidden.bottom - 16}px`,
      } as CSSProperties)
    : undefined;

  if (isMobile) {
    return (
      <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
        <DialogPrimitive.Trigger asChild>{trigger}</DialogPrimitive.Trigger>
        <DialogPrimitive.Portal>
          <DialogOverlay className="backdrop-blur-none" />
          <DialogPrimitive.Content
            aria-describedby={undefined}
            onOpenAutoFocus={focusCell}
            style={aboveKeyboard}
            className={cn(
              surface,
              'fixed inset-x-2 bottom-[calc(0.75rem+env(safe-area-inset-bottom,0px))] z-50 mx-auto max-w-[26rem] rounded-[1.625rem] duration-300 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:slide-out-to-bottom data-[state=open]:slide-in-from-bottom',
            )}
          >
            <DialogPrimitive.Title className="sr-only">{title}</DialogPrimitive.Title>
            {children}
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    );
  }

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={8}
        collisionPadding={8}
        aria-label={title}
        onOpenAutoFocus={focusCell}
        // `bg-none` drops the glass gradient that PopoverContent carries.
        className={cn(surface, 'w-[22.25rem] rounded-3xl !bg-none p-0 !backdrop-blur-none')}
      >
        {children}
      </PopoverContent>
    </Popover>
  );
}
