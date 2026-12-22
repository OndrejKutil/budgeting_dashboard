import type { ReactNode } from 'react';
import { Skeleton } from '@/components/ui/skeleton';

/** A page whose code is still loading: its title, then the placeholder the page shows for its data. */
export function PageSkeleton({ children }: { children: ReactNode }) {
  return (
    <div>
      <div className="flex min-h-11 items-center">
        <Skeleton className="h-7 w-44" />
      </div>
      {children}
    </div>
  );
}

/** A row of figures under thin lines. */
export function FiguresSkeleton({ count }: { count: 3 | 4 }) {
  return (
    <div className={`grid grid-cols-2 gap-x-8 gap-y-6 ${count === 3 ? 'sm:grid-cols-3' : 'lg:grid-cols-4'}`}>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="border-t border-border pt-3">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="mt-2 h-8 w-32" />
        </div>
      ))}
    </div>
  );
}

/** Rows of a list, with the figures some pages have above it. */
export function ListSkeleton({ figures = false }: { figures?: boolean }) {
  return (
    <div role="status" aria-busy="true" className="mt-10 animate-in fade-in">
      {figures && <div className="mb-10"><FiguresSkeleton count={3} /></div>}
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="flex items-center justify-between gap-4 border-b border-border py-4">
          <div className="space-y-2">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-3.5 w-24" />
          </div>
          <Skeleton className="h-4 w-20" />
        </div>
      ))}
    </div>
  );
}

/** Sections of settings, or the steps of an import. */
export function SectionsSkeleton() {
  return (
    <div role="status" aria-busy="true" className="animate-in fade-in">
      {[0, 1].map((section) => (
        <div key={section} className="mt-10 space-y-4">
          <Skeleton className="h-6 w-40" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </div>
      ))}
    </div>
  );
}
