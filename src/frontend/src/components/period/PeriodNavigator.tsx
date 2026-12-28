import { useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Picker } from '@/components/ui/picker';
import { useUser } from '@/contexts/user-context';
import { cn } from '@/lib/utils';

interface Props {
    /** 'month' picks and steps by month; 'year' by year. */
    mode: 'month' | 'year';
    month?: number; // 1-12, required in month mode
    year: number;
    /** Selectable years, any order (see useAvailableYears). Stepping stops at the ends. */
    years: number[];
    onChange: (month: number, year: number) => void;
    /** `lg` when the period is the page's title. */
    size?: 'md' | 'lg';
    className?: string;
}

const pad = (value: number) => String(value).padStart(2, '0');

/** The period as one button that opens a grid of months or years, arrows to step, and a way back to now. */
export function PeriodNavigator({ mode, month = 1, year, years, onChange, size = 'md', className }: Props) {
    const { formatDate, t } = useUser();
    const [open, setOpen] = useState(false);
    const now = new Date();
    const currentMonth = now.getMonth() + 1;
    const currentYear = now.getFullYear();
    const isMonthly = mode === 'month';

    const minYear = Math.min(...years, year);
    const maxYear = Math.max(...years, year);

    const step = (delta: number) => {
        if (!isMonthly) return onChange(month, year + delta);
        const idx = year * 12 + (month - 1) + delta;
        onChange((idx % 12) + 1, Math.floor(idx / 12));
    };

    const atStart = year === minYear && (!isMonthly || month === 1);
    const atEnd = year === maxYear && (!isMonthly || month === 12);
    const isCurrent = year === currentYear && (!isMonthly || month === currentMonth);

    const label = isMonthly ? formatDate(new Date(year, month - 1, 1), { month: 'long', year: 'numeric' }) : String(year);
    const arrow = cn('h-11 w-11 shrink-0 [&_svg]:size-5', size === 'lg' && 'lg:border lg:border-foreground/15');

    return (
        <div className={cn('flex flex-wrap items-center gap-x-2 gap-y-1', className)}>
            <div className={cn('flex items-center', size === 'lg' && 'max-lg:w-full lg:gap-2')}>
                <Picker
                    open={open}
                    onOpenChange={setOpen}
                    title={t(isMonthly ? 'common.month' : 'common.year')}
                    trigger={
                        <button
                            type="button"
                            className={cn(
                                'flex min-h-11 items-center whitespace-nowrap rounded-xl font-semibold transition-colors hover:text-foreground/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                                size === 'lg'
                                    ? 'gap-2.5 text-[1.75rem] leading-[1.1] tracking-[-0.03em] max-lg:mr-auto lg:mr-2 lg:text-[2.25rem]'
                                    : 'gap-2 px-2 max-sm:-ml-2 text-[1.0625rem] tracking-[-0.01em]',
                            )}
                        >
                            <span className="inline-block first-letter:uppercase">{label}</span>
                            <ChevronDown className={cn('shrink-0 text-muted-foreground', size === 'lg' ? 'h-[1.375rem] w-[1.375rem]' : 'h-4 w-4')} aria-hidden="true" />
                        </button>
                    }
                >
                    <Calendar
                        unit={mode}
                        value={isMonthly ? `${year}-${pad(month)}` : String(year)}
                        min={`${minYear}-01-01`}
                        max={`${maxYear}-12-31`}
                        onPick={(key) => {
                            const [pickedYear, pickedMonth = month] = key.split('-').map(Number);
                            onChange(pickedMonth, pickedYear);
                            setOpen(false);
                        }}
                    />
                </Picker>
                <Button variant="ghost" size="icon" className={arrow} disabled={atStart} aria-label={t(isMonthly ? 'common.previousMonth' : 'common.previousYear')} onClick={() => step(-1)}>
                    <ChevronLeft aria-hidden="true" />
                </Button>
                <Button variant="ghost" size="icon" className={arrow} disabled={atEnd} aria-label={t(isMonthly ? 'common.nextMonth' : 'common.nextYear')} onClick={() => step(1)}>
                    <ChevronRight aria-hidden="true" />
                </Button>
            </div>
            {!isCurrent && (
                <Button variant="ghost" size="sm" className={cn('h-9', size === 'lg' && 'max-lg:-ml-3.5')} onClick={() => onChange(currentMonth, currentYear)}>
                    <RotateCcw className="mr-1 !size-3.5" aria-hidden="true" />
                    {t(isMonthly ? 'common.thisMonth' : 'common.thisYear')}
                </Button>
            )}
        </div>
    );
}
