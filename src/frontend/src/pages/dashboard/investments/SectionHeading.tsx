import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** A section title over a line, with an optional small note beside it. */
export function SectionHeading({ id, note, line = true, children }: { id: string; note?: ReactNode; line?: boolean; children: ReactNode }) {
  return (
    <h2 id={id} className={cn('text-[1.125rem] font-medium tracking-[-0.01em]', line && 'border-b border-foreground/30 pb-3')}>
      {children}
      {note !== undefined && (
        <span className="ml-2.5 text-[0.8125rem] font-normal tabular-nums tracking-normal text-muted-foreground">{note}</span>
      )}
    </h2>
  );
}
