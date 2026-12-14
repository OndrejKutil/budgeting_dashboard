import { AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { getErrorMessage } from '@/lib/api/client';
import { useUser } from '@/contexts/user-context';
import { cn } from '@/lib/utils';

interface QueryErrorStateProps {
  /** Heading, e.g. t('pages.cashFlow.loadFailed'). */
  title: string;
  /** The error from the failed query; turned into a message with getErrorMessage. */
  error: unknown;
  /** Message used when the error carries nothing user-presentable. */
  fallback: string;
  /** Normally the query's refetch. */
  onRetry: () => void;
  /** Disables Retry while a refetch is already in flight. */
  retrying?: boolean;
  /** `page` is the roomier layout used by list pages (large icon, h3). */
  variant?: 'inline' | 'page';
  className?: string;
}

/**
 * Shown in place of content when a query failed to load: what went wrong, and a Retry button.
 * Load failures live in the page, not in a toast, so they can't be missed or dismissed away.
 */
export function QueryErrorState({
  title,
  error,
  fallback,
  onRetry,
  retrying,
  variant = 'inline',
  className,
}: QueryErrorStateProps) {
  const { t } = useUser();
  const message = getErrorMessage(error, fallback);
  const retry = (
    <Button variant="outline" className={variant === 'page' ? 'mt-6' : undefined} onClick={onRetry} disabled={retrying}>
      {t('common.retry')}
    </Button>
  );

  if (variant === 'page') {
    return (
      <div role="alert" className={cn('flex flex-col items-center justify-center px-6 py-16 text-center', className)}>
        <AlertCircle className="mb-4 h-8 w-8 text-destructive" aria-hidden="true" />
        <h3 className="text-lg font-medium">{title}</h3>
        <p className="mt-2 max-w-md text-sm text-muted-foreground">{message}</p>
        {retry}
      </div>
    );
  }

  return (
    <div role="alert" className={cn('flex min-h-[20rem] flex-col items-center justify-center gap-4 text-center', className)}>
      <AlertCircle className="h-6 w-6 text-destructive" aria-hidden="true" />
      <div>
        <p className="font-medium">{title}</p>
        <p className="mt-1 text-sm text-muted-foreground">{message}</p>
      </div>
      {retry}
    </div>
  );
}
