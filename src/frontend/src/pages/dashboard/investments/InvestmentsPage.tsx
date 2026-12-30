import { useState } from 'react';
import { QueryErrorState } from '@/components/ui/query-error-state';
import { useUser } from '@/contexts/user-context';
import type { InvestmentsData } from '@/lib/api/types';
import { ConnectDialog } from './ConnectDialog';
import { EmptyInvestments } from './EmptyInvestments';
import { ForecastAssumptions, ForecastTab } from './ForecastTab';
import { HoldingDialog, type HoldingDialogState } from './HoldingDialog';
import { HoldingsTab } from './HoldingsTab';
import { InvestmentsHeader, PageTitle } from './InvestmentsHeader';
import { InvestmentsSkeleton } from './InvestmentsSkeleton';
import { InvestmentTabs } from './InvestmentTabs';
import { ModelingTab } from './ModelingTab';
import { OverviewTab } from './OverviewTab';
import { PerformanceTab } from './PerformanceTab';
import { HowTaxWorks, TaxTab } from './TaxTab';
import { ViewControls } from './ViewControls';
import { WhatToBuy } from './WhatToBuy';
import { manualId } from './helpers';
import { useInvestmentView, type InvestmentView } from './use-investment-view';
import { useInvestmentsQuery, usePerformanceQuery, usePerformanceSettings } from './use-investments';

export default function InvestmentsPage() {
  const { t } = useUser();
  const view = useInvestmentView();
  const { data, error, refetch, isFetching } = useInvestmentsQuery(view.currency);
  const [holdingDialog, setHoldingDialog] = useState<HoldingDialogState | null>(null);
  const [connecting, setConnecting] = useState(false);

  if (!data && error) {
    return (
      <div>
        <PageTitle />
        <QueryErrorState
          variant="page"
          title={t('pages.investments.loadFailed')}
          error={error}
          fallback={t('common.unknownError')}
          onRetry={() => refetch()}
          retrying={isFetching}
        />
      </div>
    );
  }
  if (!data) return <InvestmentsSkeleton />;

  const { available, connected } = data.t212;
  const add = () => setHoldingDialog({ mode: 'add' });
  const connect = () => setConnecting(true);

  return (
    <>
      {data.holdings.length === 0 && !connected ? (
        <EmptyInvestments canConnect={available} onAdd={add} onConnect={connect} />
      ) : (
        <InvestmentsContent
          data={data}
          view={view}
          onAdd={add}
          onConnect={connect}
          onEdit={(id) => setHoldingDialog({ mode: 'edit', id })}
        />
      )}
      <HoldingDialog state={holdingDialog} onClose={() => setHoldingDialog(null)} />
      <ConnectDialog open={connecting} onClose={() => setConnecting(false)} />
    </>
  );
}

interface InvestmentsContentProps {
  data: InvestmentsData;
  view: InvestmentView;
  onAdd: () => void;
  onConnect: () => void;
  onEdit: (id: string) => void;
}

function InvestmentsContent({ data, view, onAdd, onConnect, onEdit }: InvestmentsContentProps) {
  const { tab } = view;
  const settings = usePerformanceSettings();
  const performance = usePerformanceQuery(
    { span: view.span, currency: view.currency, benchmark: settings.benchmark, riskFreeRate: settings.riskFreeRate },
    tab === 'overview' || tab === 'performance',
  );

  return (
    <div>
      <InvestmentsHeader data={data} tab={tab} onAdd={onAdd} onConnect={onConnect} />
      <InvestmentTabs view={view}>
        <ViewControls view={view} settings={settings} years={performance.data?.years ?? []} />
        {tab === 'forecast' && data.holdings.length > 0 && <ForecastAssumptions currency={data.currency} />}
        {tab === 'tax' && <HowTaxWorks />}
      </InvestmentTabs>
      <div className="mt-6 lg:mt-10">
        {data.holdings.length === 0 && tab !== 'tax' ? (
          <NothingSynced />
        ) : (
          <>
            {tab === 'overview' && <OverviewTab data={data} performance={performance} view={view} />}
            {tab === 'performance' && <PerformanceTab data={data} performance={performance} view={view} settings={settings} />}
            {tab === 'holdings' && !view.whatToBuy && (
              <HoldingsTab data={data} view={view} onEdit={(holding) => onEdit(manualId(holding))} />
            )}
            {view.whatToBuy && <WhatToBuy key={data.currency} data={data} view={view} />}
            {tab === 'forecast' && <ForecastTab data={data} marketData={view.marketData} />}
            {tab === 'modeling' && view.marketData && <ModelingTab data={data} savingsRate={settings.riskFreeRate} />}
            {tab === 'tax' && <TaxTab data={data} />}
          </>
        )}
      </div>
    </div>
  );
}

/** Trading 212 is connected but has no holdings here yet. */
function NothingSynced() {
  const { t } = useUser();
  return <p className="py-10 text-[0.9375rem] text-muted-foreground">{t('pages.investments.notSyncedYet')}</p>;
}
