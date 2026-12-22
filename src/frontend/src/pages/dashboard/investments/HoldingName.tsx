import type { InvestmentHolding } from '@/lib/api/types';
import { secondLine } from './helpers';

/** The short code with the full name under it. */
export function HoldingName({ holding }: { holding: InvestmentHolding }) {
  const name = secondLine(holding);
  return (
    <>
      <span className="block truncate text-[0.9375rem] font-medium" title={holding.ticker}>
        {holding.ticker}
      </span>
      {name && (
        <span className="block truncate text-[0.8125rem] text-muted-foreground" title={name}>
          {name}
        </span>
      )}
    </>
  );
}
