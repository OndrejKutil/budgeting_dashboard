import { area } from './area';

export const cashFlow = area({
  periodType: 'Period type',
  title: 'Cash Flow',
  loadFailed: 'Failed to load cash flow data',
  noData: 'No cash flow data available for this period',
  exportPng: 'Export PNG',
  periodYear: 'Yearly',
  periodMonth: 'Monthly',
  flowHeading: 'From income to where it went',
  chartAria: 'Flow of money from income to expenses, savings and investments in {period}.',
  chartAriaDetail: 'Flow of money from income to expenses, savings and investments in {period}. Cash flow {amount}.',
}, {
  periodType: 'Typ období',
  title: 'Tok peněz',
  loadFailed: 'Data toku peněz se nepodařilo načíst',
  noData: 'Pro toto období nejsou k dispozici žádná data toku peněz',
  exportPng: 'Exportovat PNG',
  periodYear: 'Ročně',
  periodMonth: 'Měsíčně',
  flowHeading: 'Od příjmů po to, kam peníze odešly',
  chartAria: 'Tok peněz od příjmů k výdajům, spoření a investicím za období {period}.',
  chartAriaDetail: 'Tok peněz od příjmů k výdajům, spoření a investicím za období {period}. Cash flow {amount}.',
});
