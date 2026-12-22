import { Skeleton } from '@/components/ui/skeleton';
import { useChartHeight } from './use-chart-height';

/** The shape of the first tab: header, tabs, three figures, the chart and the two lists. */
export function InvestmentsSkeleton() {
  const chartHeight = useChartHeight();
  return (
    <div aria-busy="true">
      <div className="flex items-center justify-between gap-6">
        <Skeleton className="h-8 w-40" />
        <div className="flex gap-2.5">
          <Skeleton className="hidden h-11 w-32 rounded-full sm:block" />
          <Skeleton className="hidden h-11 w-36 rounded-full sm:block" />
          <Skeleton className="h-11 w-11 rounded-full" />
        </div>
      </div>
      <div className="mt-5 border-b border-border pb-3 pt-2">
        <Skeleton className="h-5 w-full max-w-md" />
      </div>
      <div className="mt-8 space-y-10 lg:mt-10">
        <div className="grid gap-x-8 sm:grid-cols-3">
          {[0, 1, 2].map((figure) => (
            <div key={figure} className={figure > 0 ? 'hidden border-t border-border pt-3 sm:block' : 'sm:border-t sm:border-border sm:pt-3'}>
              <Skeleton className="h-4 w-24" />
              <Skeleton className="mt-2 h-10 w-2/3" />
              <Skeleton className="mt-2 h-4 w-1/2" />
            </div>
          ))}
        </div>
        <div>
          <Skeleton className="h-6 w-36" />
          <Skeleton className="mt-4 w-full" style={{ height: `${chartHeight}rem` }} />
        </div>
        <div className="grid gap-x-14 gap-y-10 lg:grid-cols-[minmax(0,17fr)_minmax(0,23fr)]">
          {[5, 2].map((rows) => (
            <div key={rows} className="space-y-4">
              <Skeleton className="h-6 w-32" />
              {Array.from({ length: rows }, (_, row) => (
                <Skeleton key={row} className="h-6 w-full" />
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
