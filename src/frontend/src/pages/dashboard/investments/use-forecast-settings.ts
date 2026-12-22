import { useQuery } from '@tanstack/react-query';
import { summaryApi } from '@/lib/api/endpoints';
import { MAX_YEARS } from '@/lib/investments/forecast';
import { roundAmount, roundUpTo } from '@/lib/investments/scale';
import { useSavedSettings } from './use-saved-settings';

interface SavedForecast {
  /** Currency the amounts were chosen in; in another one they are ignored. */
  currency: string;
  deposit: number;
  years: number;
  target: number;
}

const DEFAULT_YEARS = 10;
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** Average invested a month over the last six full months, from the person's own transactions. */
function useAverageDeposit(currency: string) {
  const now = new Date();
  const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  return useQuery({
    queryKey: ['summary', 'average-investment', month, currency],
    queryFn: async () => {
      const response = await summaryApi.get({
        start_date: `${month}-01`, end_date: `${month}-${lastDay}`, base_currency: currency,
      });
      return response.data?.six_month_average?.investment ?? 0;
    },
  });
}

/** The sliders of the forecast: what the person set, else their own average, else round numbers. */
export function useForecastSettings(currency: string, portfolioValue: number) {
  const [saved, save] = useSavedSettings<SavedForecast>('forecast');
  const { data: average = 0, isLoading } = useAverageDeposit(currency);
  const own = saved.currency === currency ? saved : {};

  const depositStep = roundAmount(500, currency);
  const targetStep = roundAmount(100_000, currency);
  const usual = Math.round(average / depositStep) * depositStep || roundAmount(5000, currency);
  const deposit = finite(own.deposit) ? own.deposit : usual;
  const years = finite(saved.years) ? clamp(Math.round(saved.years), 1, MAX_YEARS) : DEFAULT_YEARS;
  // Half more than what gets paid in: about what a middle result reaches in ten years.
  const target = finite(own.target)
    ? own.target
    : roundUpTo((portfolioValue + usual * 12 * DEFAULT_YEARS) * 1.5, targetStep * 5);

  return {
    // The average only matters until the person moves the slider.
    isLoading: isLoading && !finite(own.deposit),
    deposit,
    years,
    target,
    depositStep,
    targetStep,
    depositMax: roundUpTo(Math.max(roundAmount(30_000, currency), usual * 2, deposit), depositStep),
    targetMax: roundUpTo(Math.max(roundAmount(10_000_000, currency), portfolioValue * 3, target), targetStep),
    setDeposit: (value: number) => save({ ...own, currency, deposit: value }),
    setYears: (value: number) => save({ years: value }),
    setTarget: (value: number) => save({ ...own, currency, target: value }),
  };
}
