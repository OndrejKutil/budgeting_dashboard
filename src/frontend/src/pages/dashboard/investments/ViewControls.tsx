import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useUser } from '@/contexts/user-context';
import type { IndexKey, InvestmentSpan } from '@/lib/api/types';
import { SUPPORTED_CURRENCIES } from '@/lib/currency';
import { INDEX_KEYS, INDEX_LABEL_KEY, SPANS, isYear, spanLabel } from './helpers';
import type { PerformanceSettings } from './use-investments';
import type { InvestmentView } from './use-investment-view';

interface ViewControlsProps {
  view: InvestmentView;
  settings: PerformanceSettings;
  /** Past calendar years with history. */
  years: number[];
}

/** The pickers beside the tabs; each tab shows only the ones that change something on it. */
export function ViewControls({ view, settings, years }: ViewControlsProps) {
  const { t } = useUser();
  const { tab, whatToBuy, span, setSpan, currency, setCurrency } = view;
  const hasPeriod = tab === 'overview' || tab === 'performance';
  if (whatToBuy || !(hasPeriod || tab === 'holdings')) return null;

  // The chosen year stays listed while the years with history load.
  const yearSpans = [...new Set([...years.map(String), ...(isYear(span) ? [span] : [])])].sort().reverse();
  const spans = [...SPANS, ...(yearSpans as InvestmentSpan[])];

  return (
    <div className="flex flex-wrap items-center gap-x-6">
      {tab === 'performance' && view.marketData && (
        <Picker
          label={t('pages.investments.compareWith')}
          value={settings.benchmark}
          onChange={(key) => settings.setBenchmark(key as IndexKey)}
          options={INDEX_KEYS.map((key) => ({ value: key, label: t(INDEX_LABEL_KEY[key]) }))}
        />
      )}
      {hasPeriod && (
        <Picker
          label={t('pages.investments.period')}
          value={span}
          onChange={setSpan}
          options={spans.map((value) => ({ value, label: spanLabel(value, t) }))}
        />
      )}
      <Picker
        label={t('pages.investments.showIn')}
        hint={t('pages.investments.showInHint')}
        value={currency}
        onChange={setCurrency}
        options={SUPPORTED_CURRENCIES.map((code) => ({ value: code, label: code }))}
      />
    </div>
  );
}

interface PickerProps {
  label: string;
  hint?: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
}

function Picker({ label, hint, value, onChange, options }: PickerProps) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger
        aria-label={label}
        title={hint}
        className="h-10 w-auto gap-2 border-transparent text-[0.875rem] hover:border-transparent dark:border-transparent md:text-[0.875rem]"
      >
        <span className="text-muted-foreground">{label}</span>
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="end">
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
