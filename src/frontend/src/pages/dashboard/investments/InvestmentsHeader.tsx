import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Link2, Link2Off, Loader2, MoreHorizontal, Plus, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useUser } from '@/contexts/user-context';
import { trading212Api } from '@/lib/api/endpoints';
import { getErrorMessage } from '@/lib/api/client';
import type { InvestmentsData } from '@/lib/api/types';
import { notify } from '@/lib/notify';
import { cn } from '@/lib/utils';
import { DisconnectDialog } from './DisconnectDialog';
import type { Tab } from './helpers';
import { useRefreshInvestments } from './use-investments';

interface InvestmentsHeaderProps {
  data: InvestmentsData;
  tab: Tab;
  onAdd: () => void;
  onConnect: () => void;
}

export function PageTitle() {
  const { t } = useUser();
  return (
    <h1 className="text-2xl font-medium tracking-tight text-foreground sm:text-[1.625rem]">{t('pages.investments.title')}</h1>
  );
}

export function InvestmentsHeader({ data, tab, onAdd, onConnect }: InvestmentsHeaderProps) {
  const { t } = useUser();
  const refresh = useRefreshInvestments();
  const [disconnecting, setDisconnecting] = useState(false);
  const { available, connected } = data.t212;
  const status = useStatus(data, tab);

  const sync = useMutation({
    mutationFn: () => trading212Api.sync(),
    onSuccess: (result) => {
      if (result.success) notify.success(t('pages.investments.syncSuccess'));
      else notify.error(t('pages.investments.syncFailed'), { description: result.message });
    },
    onError: (error) => {
      notify.error(t('pages.investments.syncFailed'), { description: getErrorMessage(error, t('common.unknownError')) });
    },
    onSettled: refresh,
  });

  const canConnect = available && !connected;
  // Forecast, Modeling and Tax only count with the holdings, so there the page stays quiet.
  const quiet = data.holdings.length > 0 && (tab === 'forecast' || tab === 'modeling' || tab === 'tax');

  return (
    <header className="flex min-h-11 items-center justify-between gap-x-6 gap-y-3">
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-3.5 gap-y-1">
        <PageTitle />
        {(!quiet || status.tone) && (
          <p className={cn('text-[0.875rem]', status.tone ?? 'hidden text-muted-foreground sm:block')}>{status.text}</p>
        )}
      </div>
      {!quiet && (
        <div className="flex shrink-0 items-center gap-2.5">
          {connected && (
            <Button variant="outline" className="hidden h-11 px-[1.125rem] sm:inline-flex" onClick={() => sync.mutate()} disabled={sync.isPending}>
              <RefreshCw className={cn(sync.isPending && 'animate-spin')} aria-hidden="true" />
              {t('pages.investments.syncNow')}
            </Button>
          )}
          <Button className="hidden h-11 px-[1.125rem] sm:inline-flex" onClick={onAdd}>
            <Plus aria-hidden="true" />
            {t('pages.investments.addHolding')}
          </Button>
          <Button variant="outline" size="icon" className="h-11 w-11 sm:hidden" aria-label={t('pages.investments.addHolding')} onClick={onAdd}>
            <Plus aria-hidden="true" />
          </Button>
          {(connected || canConnect) && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="icon" className="h-11 w-11" aria-label={t('pages.investments.more')}>
                  {sync.isPending ? <Loader2 className="animate-spin sm:hidden" aria-hidden="true" /> : null}
                  <MoreHorizontal className={cn(sync.isPending && 'hidden sm:block')} aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {connected && (
                  <DropdownMenuItem className="sm:hidden" onSelect={() => sync.mutate()} disabled={sync.isPending}>
                    <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" />
                    {t('pages.investments.syncNow')}
                  </DropdownMenuItem>
                )}
                {canConnect && (
                  <DropdownMenuItem onSelect={onConnect}>
                    <Link2 className="mr-2 h-4 w-4" aria-hidden="true" />
                    {t('pages.investments.connectT212')}
                  </DropdownMenuItem>
                )}
                {connected && (
                  <DropdownMenuItem onSelect={() => setDisconnecting(true)}>
                    <Link2Off className="mr-2 h-4 w-4" aria-hidden="true" />
                    {t('pages.investments.disconnectT212')}
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      )}
      <DisconnectDialog open={disconnecting} onOpenChange={setDisconnecting} />
    </header>
  );
}

/** The line beside the title: where the holdings come from. Only a problem gets a tone (and shows on phones). */
function useStatus(data: InvestmentsData, tab: Tab): { text: string; tone?: string } {
  const { t, formatDate, formatNumber } = useUser();
  const { connected, last_synced_at: syncedAt, status } = data.t212;
  const typedIn = data.holdings.filter((holding) => holding.source === 'manual').length;

  if (!connected) return { text: t('pages.investments.typedOnly') };
  if (status === 'auth_failed') return { text: t('pages.investments.keyRejected'), tone: 'text-destructive' };
  if (status === 'error' || status === 'rate_limited') return { text: t('pages.investments.syncFailedStatus'), tone: 'text-warning' };
  if (tab === 'holdings' && typedIn > 0) return { text: t('pages.investments.t212AndTyped', { count: formatNumber(typedIn) }) };
  if (!syncedAt) return { text: t('pages.investments.notSynced') };

  const time: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
  if (new Date(syncedAt).toDateString() === new Date().toDateString()) {
    return { text: t('pages.investments.syncedToday', { time: formatDate(syncedAt, time) }) };
  }
  return { text: t('pages.investments.syncedOn', { when: formatDate(syncedAt, { month: 'short', day: 'numeric', ...time }) }) };
}
