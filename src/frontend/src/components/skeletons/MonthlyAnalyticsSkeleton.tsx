import { Skeleton } from '@/components/ui/skeleton';

/**
 * Placeholder shaped like the Monthly analytics content: figure row, daily strip and the
 * category list. The page renders its own header.
 */
export function MonthlyAnalyticsSkeleton({ label }: { label?: string }) {
  return (
    <div role="status" aria-busy="true" aria-label={label} className="animate-in fade-in">
      <div className="grid grid-cols-2 gap-x-8 gap-y-6 sm:grid-cols-3 xl:grid-cols-6">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="border-t border-border pt-3">
            <Skeleton className="h-[1.125rem] w-[4rem]" />
            <Skeleton className="mt-1 h-[1.875rem] w-[7rem]" />
            <Skeleton className="mt-2 h-[1rem] w-[8rem] max-w-full" />
          </div>
        ))}
      </div>
      <div className="mt-11">
        <Skeleton className="mb-2 h-[0.9rem] w-[9rem]" />
        <Skeleton className="h-[8.75rem] w-full" />
      </div>
      <div className="mt-11">
        <Skeleton className="mb-3 h-[1.5rem] w-[8rem]" />
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="flex h-[4rem] items-center justify-between border-b border-border md:h-[3.125rem]">
            <Skeleton className="h-[1rem] w-[7rem]" />
            <Skeleton className="h-[1rem] w-[5rem]" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** The forecast loads after the rest of the page. */
export function ForecastChartSkeleton() {
  return <Skeleton className="mt-11 h-[12.5rem] w-full md:h-[18.75rem]" />;
}
