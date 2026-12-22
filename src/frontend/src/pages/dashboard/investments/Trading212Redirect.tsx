import { Navigate, useSearchParams } from 'react-router-dom';
import { INVESTMENTS_PATH } from '@/components/layout/nav-config';

/** Where each tab of the former Trading 212 page went; its Overview is the first tab here too. */
const TAB: Record<string, string> = { performance: 'performance', holdings: 'holdings', income: 'performance' };

export function Trading212Redirect() {
  const [searchParams] = useSearchParams();
  const params = new URLSearchParams(searchParams);
  params.delete('tab');
  const tab = TAB[searchParams.get('tab') ?? ''];
  if (tab) params.set('tab', tab);
  return <Navigate to={{ pathname: INVESTMENTS_PATH, search: params.toString() }} replace />;
}
