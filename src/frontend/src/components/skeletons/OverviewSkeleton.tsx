import { Skeleton } from '@/components/ui/skeleton';

/**
 * Placeholder shaped like the Overview content (cash flow and the chart, five figures, two lists).
 * The page header with the month button is rendered by the page itself, so this covers everything
 * below it and the layout does not jump when data arrives.
 */
export function OverviewSkeleton() {
  return (
    <div role="status" aria-busy="true" className="animate-in fade-in">
      <div className="gap-x-[4.5rem] lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,8fr)]">
        <div className="flex flex-col">
          <Skeleton className="h-5 w-24" />
          <Skeleton className="mt-2 h-[4.25rem] w-64 lg:h-[5.25rem] lg:w-80" />
          <Skeleton className="mt-3 h-5 w-48" />
          <Skeleton className="mt-auto hidden h-2.5 w-full lg:block" />
          <Skeleton className="mt-4 hidden h-14 w-full lg:block" />
        </div>
        <div className="mt-8 lg:mt-0">
          <Skeleton className="mb-3 h-5 w-56" />
          <Skeleton className="h-[15.25rem] w-full md:h-[20.625rem]" />
        </div>
      </div>

      <div className="mt-10 grid gap-x-8 gap-y-6 sm:grid-cols-3 lg:mt-14 lg:grid-cols-5">
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="border-t border-border pt-3">
            <Skeleton className="h-4 w-20" />
            <Skeleton className="mt-2 h-8 w-32" />
          </div>
        ))}
      </div>

      <div className="mt-12 gap-x-16 lg:mt-[3.75rem] lg:grid lg:grid-cols-2">
        {[0, 1].map((column) => (
          <div key={column} className="mt-10 lg:mt-0">
            <Skeleton className="mb-3 h-6 w-36" />
            {Array.from({ length: 5 }, (_, i) => (
              <div key={i} className="flex items-center justify-between border-b border-border py-3">
                <Skeleton className="h-4 w-32" />
                <Skeleton className="h-4 w-16" />
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
