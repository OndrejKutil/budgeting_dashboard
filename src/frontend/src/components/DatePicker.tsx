import { useMemo, useState, type AriaAttributes } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Calendar as CalendarIcon } from 'lucide-react';

import { Calendar } from '@/components/ui/calendar';
import { fieldLine } from '@/components/ui/field-line';
import { Picker } from '@/components/ui/picker';
import { useUser } from '@/contexts/user-context';
import { transactionsApi } from '@/lib/api/endpoints/transactions';
import { monthDays, shift } from '@/lib/calendar';
import { toLocalDateString } from '@/lib/dates';
import { cn } from '@/lib/utils';

const EARLIEST = '1900-01-01';

interface DatePickerProps extends Pick<AriaAttributes, 'aria-invalid' | 'aria-describedby'> {
  id: string;
  /** YYYY-MM-DD, or empty when no day is picked yet. */
  value: string;
  onChange: (date: string) => void;
  /** Last day that can be picked; today by default, null for no limit. */
  max?: string | null;
  /** Puts a dot on the days that already have a transaction. */
  showLoggedDays?: boolean;
  /** For dates ahead, such as the next payment: offers Tomorrow instead of Yesterday. */
  ahead?: boolean;
  className?: string;
}

/** A form's date field. The calendar closes as soon as a day is picked. */
export function DatePicker({ id, value, onChange, max, showLoggedDays = false, ahead = false, className, ...aria }: DatePickerProps) {
  const { t, formatDate } = useUser();
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState('');

  const today = toLocalDateString(new Date());
  const yesterday = shift(today, 'day', -1);
  const tomorrow = shift(today, 'day', 1);
  const nearby: Record<string, string> = {
    [yesterday]: t('common.yesterday'),
    [today]: t('common.today'),
    [tomorrow]: t('common.tomorrow'),
  };

  const { data: dayTotals } = useQuery({
    queryKey: ['transactions', 'logged-days', month],
    queryFn: async () => {
      const response = await transactionsApi.getSummary({ start_date: `${month}-01`, end_date: monthDays(month).days.at(-1), by_day: true });
      return response.day_totals ?? {};
    },
    enabled: showLoggedDays && open && month !== '',
    placeholderData: keepPreviousData,
  });
  const loggedDays = useMemo(() => new Set(Object.keys(dayTotals ?? {})), [dayTotals]);

  const day = value.slice(0, 10);
  const date = day ? new Date(`${day}T12:00:00`) : null;
  const text = !date
    ? t('pages.transactions.pickDate')
    : nearby[day]
      ? `${nearby[day]}, ${formatDate(date, { day: 'numeric', month: 'short' })}`
      : formatDate(date, { dateStyle: 'medium' });

  return (
    <Picker
      open={open}
      onOpenChange={setOpen}
      title={t('common.date')}
      trigger={
        <button
          id={id}
          type="button"
          className={cn(
            'flex h-[2.625rem] w-full items-center justify-between gap-2 py-0 text-left text-base md:text-[0.9375rem]',
            fieldLine,
            open && 'border-primary dark:border-primary',
            !day && 'text-muted-foreground dark:text-muted-foreground/80',
            className,
          )}
          {...aria}
        >
          <span className="truncate">{text}</span>
          <CalendarIcon className="h-4 w-4 shrink-0 opacity-60" aria-hidden="true" />
        </button>
      }
    >
      <Calendar
        value={day}
        min={EARLIEST}
        max={max === null ? undefined : (max ?? today)}
        shortcuts={(ahead ? [today, tomorrow] : [today, yesterday]).map((key) => ({ label: nearby[key], value: key }))}
        marked={showLoggedDays ? loggedDays : undefined}
        onMonthShown={setMonth}
        onPick={(key) => {
          onChange(key);
          setOpen(false);
        }}
      />
    </Picker>
  );
}
