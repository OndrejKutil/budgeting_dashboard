import { useIsMobile } from '@/hooks/use-mobile';

/** Height of the charts in rem; lower on phones, so the holdings start on the first screen. */
export const useChartHeight = () => (useIsMobile() ? 12 : 17.5);
