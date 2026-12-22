import { cn } from '@/lib/utils';
import { initialsOf } from './helpers';

/** The person's initials in a circle. Decorative: the name is always next to it. */
export function PersonAvatar({ name, className }: { name: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'flex h-[2.625rem] w-[2.625rem] shrink-0 items-center justify-center rounded-full bg-foreground/[0.1] text-sm font-semibold text-foreground',
        className,
      )}
    >
      {initialsOf(name)}
    </span>
  );
}
