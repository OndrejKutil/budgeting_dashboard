import { Skeleton } from '@/components/ui/skeleton';
import { FiguresSkeleton } from './PageSkeletons';

/** Placeholder below the header of an analytics page: figures, then two charts. */
export function AnalyticsSkeleton() {
  return (
    <div role="status" aria-busy="true" className="mt-10 animate-in fade-in">
      <FiguresSkeleton count={4} />
      <div className="mt-11 grid gap-x-14 gap-y-10 lg:grid-cols-2">
        {[0, 1].map((i) => (
          <div key={i}>
            <Skeleton className="mb-3 h-4 w-32" />
            <Skeleton className="h-64 w-full" />
          </div>
        ))}
      </div>
    </div>
  );
}
