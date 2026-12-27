import type { ReactNode } from 'react';

/** A part of the yearly page: heading and its controls over one line. */
export function Section({ id, title, aside, children }: { id: string; title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="min-w-0">
      <div className="flex min-h-[3.125rem] flex-wrap items-center justify-between gap-x-6 border-b border-foreground/30">
        <h2 id={id} className="py-2 text-[1.125rem] font-medium tracking-[-0.01em]">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function ShowAllButton({ expanded, onClick, showAll, showFewer }: { expanded: boolean; onClick: () => void; showAll: string; showFewer: string }) {
  return (
    <button
      type="button"
      aria-expanded={expanded}
      onClick={onClick}
      className="min-h-11 w-full rounded-sm text-left text-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {expanded ? showFewer : showAll}
    </button>
  );
}
