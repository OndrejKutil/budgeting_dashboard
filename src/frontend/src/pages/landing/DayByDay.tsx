import { useMemo, useState } from 'react';
import { SeriesLineChart } from '@/components/data/SeriesLineChart';
import { useIsMobile } from '@/hooks/use-mobile';
import { useTween } from '@/hooks/use-tween';
import { mixNumber } from '@/lib/tween';
import { cn } from '@/lib/utils';
import { averageCumulative, dailyCumulative, formatAxis, formatKc, formatNumber, SAMPLE_DAYS, SAMPLE_MONTH } from './sample-data';
import { bigTitle, section } from './styles';

/** A running total at a point that may lie between two days. */
const at = (series: number[], reach: number) => {
  const day = Math.floor(reach);
  return mixNumber(series[day], series[day + 1] ?? series[day], reach - day);
};

export function DayByDay() {
  const [picked, setPicked] = useState(0);
  const isPhone = useIsMobile();
  const day = SAMPLE_DAYS[picked];
  const reach = useTween(day.day - 1, mixNumber, 700);
  const spent = at(dailyCumulative, reach);
  const under = at(averageCumulative, reach) - spent;
  const ariaLabel = useMemo(
    () =>
      `Spending day by day in a sample ${SAMPLE_MONTH.name} against the usual month. By day ${day.day} it reached ` +
      `${formatKc(dailyCumulative[day.day - 1])}; usually it is ${formatKc(averageCumulative[day.day - 1])}.`,
    [day.day],
  );

  return (
    <section
      aria-labelledby="landing-day"
      className={cn(section, 'grid gap-x-[4.5rem] gap-y-6 pb-10 pt-[4.5rem] lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:items-center lg:pb-24 lg:pt-[7.5rem]')}
    >
      <div>
        <h2 id="landing-day" className={bigTitle}>Know by the 10th how the month is going</h2>
        <div role="group" aria-label="Day of the month" className="mt-6 flex gap-2 lg:mt-10">
          {SAMPLE_DAYS.map((option, index) => (
            <button
              key={option.day}
              type="button"
              aria-pressed={index === picked}
              onClick={() => setPicked(index)}
              className={cn(
                'h-[4.25rem] w-[4.75rem] rounded-2xl border text-[0.9375rem] font-medium leading-tight transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                index === picked ? 'border-foreground bg-foreground text-background' : 'border-foreground/[0.18] hover:border-foreground/40',
              )}
            >
              {option.weekday}
              <b className="block text-[1.3125rem] font-semibold">{option.day}</b>
            </button>
          ))}
        </div>
        <ul className="mt-5 max-lg:hidden">
          {day.rows.map((row) => (
            <li key={row.name + row.note} className="flex min-h-[4.375rem] items-center gap-4 border-b border-border text-[1.0625rem]">
              <span className="min-w-0 flex-1">
                <b className="block font-medium">{row.name}</b>
                <span className="text-[0.9375rem] text-muted-foreground">{row.note}</span>
              </span>
              <span className="tabular-nums">−{formatKc(row.amount)}</span>
            </li>
          ))}
        </ul>
      </div>

      <div className="min-w-0 rounded-[1.375rem] bg-foreground/[0.04] px-5 pb-4 pt-[1.375rem] lg:rounded-[1.75rem] lg:px-10 lg:pb-7 lg:pt-10">
        <p className="text-muted-foreground">Spent in {SAMPLE_MONTH.name}</p>
        <p className="text-[2.875rem] font-light leading-[1.15] tracking-[-0.035em] tabular-nums lg:text-[3.75rem]">
          {formatNumber(Math.round(spent))} <span className="text-[0.5em] text-muted-foreground">Kč</span>
        </p>
        <p className="mt-1 text-success">{formatKc(Math.round(under))} under your usual pace</p>
        <div className="mt-4">
          <SeriesLineChart
            length={SAMPLE_MONTH.days}
            primary={dailyCumulative}
            reach={reach}
            area
            axis={false}
            endLabel={false}
            height={isPhone ? 210 : 360}
            comparison={averageCumulative}
            comparisonLabel="Your usual month"
            formatAxis={formatAxis}
            formatValue={(value) => formatKc(Math.round(value))}
            xLabel={(index) => String(index + 1)}
            tooltipTitle={(index) => `Day ${index + 1}`}
            primaryName={SAMPLE_MONTH.name}
            comparisonName="Usual month"
            ariaLabel={ariaLabel}
            ignorePrivacy
          />
        </div>
      </div>
    </section>
  );
}
