import { Skeleton } from '@/components/ui/skeleton';

/** Placeholder shaped like the Monthly analytics content. The page renders its own header. */
export function MonthlyAnalyticsSkeleton({ label }: { label?: string }) {
  return (
    <div role="status" aria-busy="true" aria-label={label} className="animate-in fade-in space-y-10">
      <div className="grid grid-cols-2 gap-x-8 gap-y-5 sm:grid-cols-3 xl:grid-cols-6">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i}>
            <Skeleton className="h-[1.125rem] w-[4rem]" />
            <Skeleton className="mt-1 h-[1.875rem] w-[7rem]" />
          </div>
        ))}
      </div>
      <SpendingSkeleton rows={6} />
    </div>
  );
}

/** The chart and the category list. */
export function SpendingSkeleton({ rows }: { rows: number }) {
  return (
    <div className="space-y-10" aria-busy="true">
      <Skeleton className="h-[12.5rem] w-full md:h-[18.75rem]" />
      <div>
        <Skeleton className="mb-3 h-[1.5rem] w-[8rem]" />
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="flex h-[4rem] items-center justify-between border-b border-border md:h-[3.125rem]">
            <Skeleton className="h-[1rem] w-[7rem]" />
            <Skeleton className="h-[1rem] w-[5rem]" />
          </div>
        ))}
      </div>
    </div>
  );
}
