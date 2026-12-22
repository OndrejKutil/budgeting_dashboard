import { Skeleton } from '@/components/ui/skeleton';

/** Placeholder shaped like the page below its header: figures, then rows of people. */
export function SharedCostsSkeleton() {
  return (
    <div role="status" aria-busy="true" className="mt-7 animate-in fade-in sm:mt-10">
      <div className="grid grid-cols-2 gap-x-8 sm:grid-cols-3">
        {[1, 2, 3].map((i) => (
          <div key={i} className={i === 3 ? 'hidden border-t border-border pt-3 sm:block' : 'border-t border-border pt-3'}>
            <Skeleton className="h-4 w-24" />
            <Skeleton className="mt-2 h-10 w-32" />
          </div>
        ))}
      </div>
      <Skeleton className="mt-12 h-6 w-28" />
      {[1, 2, 3].map((i) => (
        <div key={i} className="flex items-center gap-4 border-b border-border py-[1.125rem]">
          <Skeleton className="h-[2.625rem] w-[2.625rem] rounded-full" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-3.5 w-40" />
          </div>
          <Skeleton className="h-6 w-20" />
          <Skeleton className="hidden h-11 w-40 rounded-full sm:block" />
        </div>
      ))}
    </div>
  );
}

/** Placeholder for one person: name, figure, table rows. */
export function PersonSkeleton() {
  return (
    <div role="status" aria-busy="true" className="animate-in fade-in">
      <Skeleton className="mt-6 h-8 w-40" />
      <Skeleton className="mt-10 h-14 w-48" />
      <Skeleton className="mt-12 h-6 w-24" />
      {[1, 2, 3].map((i) => (
        <div key={i} className="flex items-center gap-4 border-b border-border py-4">
          <Skeleton className="h-[2.125rem] w-[2.125rem]" />
          <Skeleton className="h-4 w-40" />
          <Skeleton className="ml-auto h-5 w-20" />
        </div>
      ))}
    </div>
  );
}
