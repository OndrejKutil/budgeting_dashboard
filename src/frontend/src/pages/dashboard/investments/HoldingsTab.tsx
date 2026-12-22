import { Pencil, Wallet } from 'lucide-react';
import { Link } from 'react-router-dom';
import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useUser } from '@/contexts/user-context';
import type { InvestmentHolding, InvestmentsData } from '@/lib/api/types';
import { cn } from '@/lib/utils';
import { HoldingName } from './HoldingName';
import { HoldingRows } from './HoldingRows';
import { SectionHeading } from './SectionHeading';
import { pluralKey, shareOf, toneOf } from './helpers';
import { useInvestmentFormat } from './use-investment-format';
import type { InvestmentView } from './use-investment-view';

interface HoldingsTabProps {
  data: InvestmentsData;
  view: InvestmentView;
  onEdit: (holding: InvestmentHolding) => void;
}

export function HoldingsTab({ data, view, onEdit }: HoldingsTabProps) {
  const { t, locale, formatNumber } = useUser();
  const format = useInvestmentFormat(data.currency);
  const { holdings } = data;
  const typedIn = holdings.filter((holding) => holding.source === 'manual').length;
  const plural = new Intl.PluralRules(locale).select(typedIn) === 'few' ? 'Few' : 'Many';

  return (
    <section aria-labelledby="invest-holdings">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
        <div>
          <SectionHeading id="invest-holdings" line={false}>
            {t(pluralKey(locale, holdings.length, 'holdings'), { count: formatNumber(holdings.length) })}
          </SectionHeading>
          {/* When everything is typed in, the line beside the title already says so. */}
          {typedIn > 0 && typedIn < holdings.length && (
            <p className="mt-1 text-[0.875rem] text-muted-foreground">
              {typedIn === 1
                ? t('pages.investments.oneTypedIn')
                : t(`pages.investments.someTypedIn${plural}`, { count: formatNumber(typedIn) })}
            </p>
          )}
        </div>
        <Button asChild variant="outline" className="h-11 px-[1.125rem]">
          <Link to={view.linkTo('holdings', 'buy')}>
            <Wallet aria-hidden="true" />
            {t('pages.investments.whatToBuyNext')}
          </Link>
        </Button>
      </div>

      <div className="mt-5 border-t border-border md:hidden">
        <HoldingRows data={data} onEdit={onEdit} />
      </div>

      <div className="mt-7 hidden md:block">
        <Table className="table-fixed [&_tr:last-child]:border-b">
          <TableHeader>
            <TableRow>
              <TableHead className="w-[30%]">{t('pages.investments.holding')}</TableHead>
              <TableHead className="w-[8%]">{t('pages.investments.pieces')}</TableHead>
              <TableHead className="w-[18%]">{t('pages.investments.value')}</TableHead>
              <TableHead className="w-[16%]">{t('pages.investments.gain')}</TableHead>
              <TableHead className="w-[14%]">{t('pages.investments.share')}</TableHead>
              <TableHead className="text-right">{t('pages.investments.from')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {holdings.map((holding) => (
              <TableRow key={holding.key}>
                <TableCell>
                  <HoldingName holding={holding} />
                </TableCell>
                <TableCell>
                  <SensitiveValue>{formatNumber(holding.quantity, { maximumFractionDigits: 4 })}</SensitiveValue>
                </TableCell>
                <TableCell>
                  <span className="block text-[0.9375rem]">
                    <SensitiveValue>{format.money(holding.value)}</SensitiveValue>
                  </span>
                  <span className="block text-[0.8125rem] text-muted-foreground">
                    <SensitiveValue>{t('pages.investments.paid', { amount: format.money(holding.cost) })}</SensitiveValue>
                  </span>
                </TableCell>
                <TableCell>
                  <span className={cn('block text-[0.9375rem]', toneOf(holding.gain))}>
                    <SensitiveValue>{format.signedMoney(holding.gain)}</SensitiveValue>
                  </span>
                  {holding.gain_pct !== null && (
                    <span className="block text-[0.8125rem] text-muted-foreground">
                      <SensitiveValue>{format.signedPercent(holding.gain_pct / 100)}</SensitiveValue>
                    </span>
                  )}
                </TableCell>
                <TableCell>
                  <span className="block text-[0.9375rem]">
                    <SensitiveValue>{format.percent(shareOf(holding, data.total_value) / 100)}</SensitiveValue>
                  </span>
                  {holding.target_pct !== null && (
                    <span className="block text-[0.8125rem] text-muted-foreground">
                      {t('pages.investments.target', { percent: format.target(holding.target_pct) })}
                    </span>
                  )}
                </TableCell>
                <TableCell className="text-right text-muted-foreground">
                  {holding.source === 'manual' ? (
                    <button
                      type="button"
                      className="inline-flex items-center gap-2 rounded-sm py-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      aria-label={t('pages.investments.editHolding', { name: holding.ticker })}
                      onClick={() => onEdit(holding)}
                    >
                      {t('pages.investments.sourceManual')}
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  ) : (
                    t('pages.investments.sourceT212')
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}
