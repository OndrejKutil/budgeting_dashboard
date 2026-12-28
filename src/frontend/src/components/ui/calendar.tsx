import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';

import { useUser } from '@/contexts/user-context';
import { inRange, monthDays, shift, toUnit, yearMonths, yearPage, YEARS_PER_PAGE, type CalendarUnit } from '@/lib/calendar';
import { toLocalDateString } from '@/lib/dates';
import { prefersReducedMotion } from '@/lib/motion';
import { cn } from '@/lib/utils';

interface CalendarProps {
  /** What is being picked. The title still leads up to months and years. */
  unit?: CalendarUnit;
  /** YYYY-MM-DD, YYYY-MM or YYYY, matching `unit`; empty when nothing is picked yet. */
  value: string;
  onPick: (key: string) => void;
  /** First and last day that can be picked. */
  min?: string;
  max?: string;
  /** Quick picks above the calendar, such as Today and Yesterday. */
  shortcuts?: { label: string; value: string }[];
  /** Days shown with a dot. */
  marked?: ReadonlySet<string>;
  /** The month (YYYY-MM) on screen, whenever it changes. */
  onMonthShown?: (month: string) => void;
}

const LEVEL_UP: Partial<Record<CalendarUnit, CalendarUnit>> = { day: 'month', month: 'year' };
const LEVEL_DOWN: Partial<Record<CalendarUnit, CalendarUnit>> = { year: 'month', month: 'day' };
/** What one press of an arrow turns, as [unit, how many]. */
const PAGE: Record<CalendarUnit, [CalendarUnit, number]> = { day: ['month', 1], month: ['year', 1], year: ['year', YEARS_PER_PAGE] };

const iconButton =
  'grid h-11 w-11 place-items-center rounded-full transition-colors hover:bg-foreground/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-35';

/**
 * Picks a day, a month or a year. Weeks start on Monday. The title goes from days to the months
 * of the year to a page of years and back down, so a date far away takes three presses.
 */
export function Calendar({ unit = 'day', value, onPick, min, max, shortcuts, marked, onMonthShown }: CalendarProps) {
  const { t, formatDate, formatMonth } = useUser();
  const today = toLocalDateString(new Date());
  const [level, setLevel] = useState<CalendarUnit>(unit);
  // Any key inside the page on screen. It is also the cell the keyboard is on.
  const [cursor, setCursor] = useState(toUnit(value || today, 'day'));
  const rootRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const focusCursor = useRef(false);

  const month = toUnit(cursor, 'month');
  const year = toUnit(cursor, 'year');

  useEffect(() => {
    if (level === 'day') onMonthShown?.(month);
  }, [level, month, onMonthShown]);

  useEffect(() => {
    if (!focusCursor.current) return;
    focusCursor.current = false;
    rootRef.current?.querySelector<HTMLElement>('[data-cell][tabindex="0"]')?.focus();
  }, [cursor, level]);

  const slide = (transform: string) => {
    if (prefersReducedMotion()) return;
    sheetRef.current?.animate?.([{ transform, opacity: 0 }, { transform: 'none', opacity: 1 }], {
      duration: 220,
      easing: 'cubic-bezier(.2,.8,.2,1)',
    });
  };

  const [pageUnit, pageSize] = PAGE[level];
  /** The page `direction` away, or null when nothing on it can be picked. */
  const pageAt = (direction: 1 | -1) => {
    if (level === 'year') {
      const page = yearPage(shift(year, 'year', direction * pageSize));
      return page.some((key) => inRange(key, min, max)) ? page[0] : null;
    }
    const target = shift(toUnit(cursor, pageUnit), pageUnit, direction * pageSize);
    return inRange(target, min, max) ? target : null;
  };
  const turn = (direction: 1 | -1) => {
    const target = pageAt(direction);
    if (!target) return;
    slide(`translateX(${direction * 28}px)`);
    setCursor(toUnit(target, 'day'));
  };

  const pick = (key: string) => {
    if (level === unit) return onPick(key);
    slide('scale(.96)');
    focusCursor.current = true;
    setLevel(LEVEL_DOWN[level] ?? unit);
    setCursor(toUnit(key, 'day'));
  };

  const up = LEVEL_UP[level];
  const goUp = () => {
    if (!up) return;
    slide('scale(1.04)');
    setLevel(up);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const row = level === 'day' ? 7 : 3;
    const steps = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -row, ArrowDown: row }[event.key];
    if (steps !== undefined) {
      event.preventDefault();
      const target = shift(toUnit(cursor, level), level, steps);
      if (!inRange(target, min, max)) return;
      focusCursor.current = true;
      setCursor(toUnit(target, 'day'));
    } else if (event.key === 'PageUp' || event.key === 'PageDown') {
      event.preventDefault();
      focusCursor.current = true;
      turn(event.key === 'PageUp' ? -1 : 1);
    }
  };

  const plain = (key: string) => new Date(`${toUnit(key, 'day')}T12:00:00`);
  const years = yearPage(year);
  const { blanks, days } = monthDays(month);
  const cells = level === 'day' ? days : level === 'month' ? yearMonths(year) : years;
  const cursorKey = toUnit(cursor, level);
  // The one cell that Tab reaches: the cursor, or the nearest one that can be picked.
  const enabled = cells.filter((key) => inRange(key, min, max));
  const tabKey = enabled.includes(cursorKey) ? cursorKey : cursorKey > (enabled.at(-1) ?? '') ? enabled.at(-1) : enabled[0];

  const title =
    level === 'day'
      ? formatDate(plain(month), { month: 'long', year: 'numeric' })
      : level === 'month'
        ? year
        : `${years[0]}–${years[years.length - 1]}`;
  const [backLabel, nextLabel] =
    level === 'day'
      ? [t('common.previousMonth'), t('common.nextMonth')]
      : level === 'month'
        ? [t('common.previousYear'), t('common.nextYear')]
        : [t('common.earlierYears'), t('common.laterYears')];

  const cellLabel = (key: string) =>
    level === 'day'
      ? formatDate(plain(key), { dateStyle: 'full' })
      : level === 'month'
        ? formatDate(plain(key), { month: 'long', year: 'numeric' })
        : key;
  const cellText = (key: string) =>
    level === 'day' ? String(Number(key.slice(8))) : level === 'month' ? formatMonth(Number(key.slice(5)) - 1, 'short') : key;

  const cellClass = (key: string) => {
    const picked = value !== '' && key === toUnit(value, level);
    const now = key === toUnit(today, level);
    return cn(
      'relative tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-popover disabled:pointer-events-none disabled:opacity-40',
      level === 'day' ? 'h-11 w-11 rounded-full' : 'h-[3.375rem] rounded-2xl',
      picked
        ? 'bg-primary font-semibold text-primary-foreground'
        : cn(
            'hover:bg-foreground/[0.08]',
            now && 'font-semibold shadow-[inset_0_0_0_1.5px_hsl(var(--primary))]',
            key > toUnit(today, level) && 'text-muted-foreground',
          ),
    );
  };

  const weekdays = monthDays('2026-06').days.slice(0, 7); // 1 June 2026 is a Monday

  return (
    <div ref={rootRef} className="w-full overflow-hidden p-3.5 text-base text-foreground">
      {shortcuts && shortcuts.length > 0 && (
        <div className="flex gap-2 pb-2.5">
          {shortcuts.map((shortcut) => (
            <button
              key={shortcut.value}
              type="button"
              aria-pressed={shortcut.value === value}
              onClick={() => onPick(shortcut.value)}
              className={cn(
                'min-h-11 flex-1 rounded-full border border-foreground/15 text-[0.9375rem] font-medium transition-colors hover:border-foreground/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                shortcut.value === value && 'bg-foreground/[0.14]',
              )}
            >
              {shortcut.label}
            </button>
          ))}
        </div>
      )}

      <div className="flex items-center">
        {up ? (
          <button
            type="button"
            onClick={goUp}
            className="mr-auto flex min-h-11 items-center gap-2 rounded-xl px-2.5 text-[1.0625rem] font-semibold tracking-[-0.01em] transition-colors hover:bg-foreground/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="inline-block first-letter:uppercase" aria-live="polite">{title}</span>
            <ChevronDown className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          </button>
        ) : (
          <p className="mr-auto px-2.5 text-[1.0625rem] font-semibold tracking-[-0.01em]" aria-live="polite">{title}</p>
        )}
        <button type="button" aria-label={backLabel} disabled={!pageAt(-1)} onClick={() => turn(-1)} className={iconButton}>
          <ChevronLeft className="h-5 w-5" aria-hidden="true" />
        </button>
        <button type="button" aria-label={nextLabel} disabled={!pageAt(1)} onClick={() => turn(1)} className={iconButton}>
          <ChevronRight className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>

      <div ref={sheetRef}>
        {level === 'day' && (
          <div className="grid grid-cols-7 justify-items-center text-[0.8125rem] leading-8 text-muted-foreground" aria-hidden="true">
            {weekdays.map((key) => (
              <span key={key}>{formatDate(plain(key), { weekday: 'short' }).slice(0, 2)}</span>
            ))}
          </div>
        )}
        <div
          role="group"
          aria-label={title}
          onKeyDown={onKeyDown}
          className={cn('grid', level === 'day' ? 'grid-cols-7 content-start justify-items-center max-md:min-h-[16.5rem]' : 'grid-cols-3 gap-1.5 pt-2')}
        >
          {level === 'day' && blanks > 0 && <span style={{ gridColumn: `span ${blanks}` }} aria-hidden="true" />}
          {cells.map((key) => (
            <button
              key={key}
              type="button"
              data-cell={key}
              aria-label={cellLabel(key)}
              aria-pressed={value !== '' && key === toUnit(value, level)}
              aria-current={key === toUnit(today, level) ? 'date' : undefined}
              tabIndex={key === tabKey ? 0 : -1}
              disabled={!inRange(key, min, max)}
              onClick={() => pick(key)}
              className={cellClass(key)}
            >
              {cellText(key)}
              {level === 'day' && marked?.has(key) && (
                <span
                  aria-hidden="true"
                  className={cn('absolute bottom-1.5 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full', key === value ? 'bg-primary-foreground' : 'bg-muted-foreground')}
                />
              )}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
