import type { ReactNode } from 'react';
import { QueryErrorState } from '@/components/ui/query-error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { useUser } from '@/contexts/user-context';
import { cn } from '@/lib/utils';
import { useChartHeight } from './use-chart-height';
import type { PerformanceQuery } from './use-investments';

/** The space of a chart over the period, the same height while it loads, fails or has nothing to draw yet. */
export function HistoryChart({ query, children }: { query: PerformanceQuery; children: ReactNode }) {
  const { t, formatDate } = useUser();
  const height = useChartHeight();
  const { data, error, isPlaceholderData, isFetching, refetch } = query;

  let content: ReactNode;
  if (error && (!data || isPlaceholderData)) {
    content = (
      <QueryErrorState
        className="h-full min-h-0"
        title={t('pages.investments.performanceFailed')}
        error={error}
        fallback={t('common.unknownError')}
        onRetry={() => refetch()}
        retrying={isFetching}
      />
    );
  } else if (!data) {
    content = <Skeleton className="h-full w-full" />;
  } else if (data.series.length < 2) {
    const startsToday = !data.tracking_since || data.tracking_since === data.end_date;
    content = (
      <p className="flex h-full items-center justify-center text-center text-[0.875rem] text-muted-foreground">
        {startsToday
          ? t('pages.investments.historyStarts')
          : t('pages.investments.trackingSince', { date: formatDate(data.tracking_since) })}
      </p>
    );
  } else {
    content = <div className={cn('transition-opacity', isPlaceholderData && 'opacity-50')}>{children}</div>;
  }

  return (
    <div style={{ height: `${height}rem` }} aria-busy={isFetching}>
      {content}
    </div>
  );
}
