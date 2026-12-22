import type { InvestmentsData } from '@/lib/api/types';

/** Placeholder, filled in by the feature that owns this tab. */
export function ForecastTab({ data }: { data: InvestmentsData }) {
  return <p className="text-muted-foreground">{data.currency}</p>;
}
