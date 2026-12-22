import { useQuery } from '@tanstack/react-query';
import { investmentTaxApi } from '@/lib/api/endpoints';

export const useTaxOverview = () =>
  useQuery({
    queryKey: ['investments', 'tax'],
    queryFn: investmentTaxApi.getOverview,
  });

/** A purchase this close to its tax-free day is worth pointing out. */
export const SOON_DAYS = 31;

/** A plain date as local midnight; `new Date('2026-11-09')` would be UTC and can show the day before. */
export const localDay = (date: string) => new Date(`${date}T00:00:00`);

export const daysUntil = (date: string) =>
  Math.round((localDay(date).getTime() - new Date().setHours(0, 0, 0, 0)) / 86_400_000);
