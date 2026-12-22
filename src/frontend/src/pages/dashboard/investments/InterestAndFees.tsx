import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useUser } from '@/contexts/user-context';
import type { T212IncomeMonth } from '@/lib/api/types';
import { cn } from '@/lib/utils';
import { SectionHeading } from './SectionHeading';
import { toneOf } from './helpers';
import { useInvestmentFormat } from './use-investment-format';
import { pluralKey } from '@/lib/i18n/plural';

const MONTHS_SHOWN = 4;

export function InterestAndFees({ months, currency }: { months: T212IncomeMonth[]; currency: string }) {
  const { t, locale, formatDate, formatNumber } = useUser();
  const format = useInvestmentFormat(currency);
  const recent = months.slice(-MONTHS_SHOWN).reverse();

  return (
    <section aria-labelledby="invest-income">
      <SectionHeading
        id="invest-income"
        note={
          recent.length > 0
            ? t(pluralKey(locale, recent.length, 'pages.investments.lastMonths'), { count: formatNumber(recent.length) })
            : undefined
        }
      >
        {t('pages.investments.interestAndFees')}
      </SectionHeading>
      {recent.length === 0 ? (
        <p className="py-3 text-[0.875rem] text-muted-foreground">{t('pages.investments.noInterest')}</p>
      ) : (
        <Table className="[&_tr:last-child]:border-b">
          <TableHeader>
            <TableRow>
              <TableHead className="py-2.5">{t('pages.investments.month')}</TableHead>
              <TableHead className="py-2.5">{t('pages.investments.interest')}</TableHead>
              <TableHead className="py-2.5">{t('pages.investments.fees')}</TableHead>
              <TableHead className="py-2.5 text-right">{t('pages.investments.net')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {recent.map((row) => {
              const net = row.interest + row.fees;
              return (
                <TableRow key={row.month}>
                  <TableCell>{formatDate(`${row.month}-01`, { year: 'numeric', month: 'long' })}</TableCell>
                  <TableCell>
                    <SensitiveValue>{format.money(row.interest)}</SensitiveValue>
                  </TableCell>
                  <TableCell>
                    <SensitiveValue>{format.money(row.fees)}</SensitiveValue>
                  </TableCell>
                  <TableCell className={cn('text-right', toneOf(net))}>
                    <SensitiveValue>{format.signedMoney(net)}</SensitiveValue>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </section>
  );
}
