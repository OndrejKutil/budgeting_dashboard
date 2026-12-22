import { useState, type PointerEvent } from 'react';
import { niceStep, useElementWidth, useRootScale } from '@/components/data/chart-geometry';
import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { usePrivacyMode } from '@/contexts/privacy-context';
import type { SpendingForecast } from '@/lib/api/types/base';

interface SpendingChartProps {
  /** Running total of spending from the 1st, up to today or to the end of the month. */
  spent: number[];
  daysInMonth: number;
  /** Without it only the spending so far is drawn. */
  forecast?: SpendingForecast | null;
  formatAxis: (value: number) => string;
  formatValue: (value: number) => string;
  formatRange: (low: number, high: number) => string;
  /** Label for a day of the month (1-based). */
  dayLabel: (day: number) => string;
  labels: { spent: string; expected: string; range: string; usual: string; usualMonth: string };
  /** Accessible name; the caller leaves amounts out of it in privacy mode. */
  ariaLabel: string;
}

/** Below this width (in rem-scaled px) the chart is lower, with fewer axis labels. */
const COMPACT_WIDTH = 560;

/**
 * Running total of the month's spending, from zero before the 1st. With a forecast it goes on
 * from today in dashed amber inside its likely range, over the usual month in dashed grey.
 */
export function SpendingChart({ spent, daysInMonth, forecast, formatAxis, formatValue, formatRange, dayLabel, labels, ariaLabel }: SpendingChartProps) {
  const k = useRootScale();
  const [wrapperRef, width] = useElementWidth<HTMLDivElement>();
  const { isPrivacyMode } = usePrivacyMode();
  const [hover, setHover] = useState<number | null>(null);
  const blur = isPrivacyMode ? { filter: `blur(${5 * k}px)` } : undefined;

  const days = daysInMonth;
  const today = spent.length;
  const compact = width < COMPACT_WIDTH * k;
  const named = Boolean(forecast) && !compact;
  const margin = { left: (compact ? 42 : 48) * k, right: (named ? 84 : 8) * k, top: 10 * k, bottom: 30 * k };
  const plotHeight = (compact ? 160 : 260) * k;
  const height = plotHeight + margin.top + margin.bottom;
  const plotWidth = Math.max(1, width - margin.left - margin.right);

  const max = Math.max(1, ...spent, ...(forecast?.daily_high ?? []), ...(forecast?.daily_usual ?? []));
  const step = niceStep(max / (compact ? 3 : 5));
  const top = Math.ceil(max / step) * step;
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);

  const x = (day: number) => margin.left + (day / days) * plotWidth;
  const y = (value: number) => margin.top + plotHeight * (1 - value / top);
  const points = (values: number[], firstDay: number) =>
    values.map((value, index) => `${x(firstDay + index).toFixed(1)} ${y(value).toFixed(1)}`);
  const line = (values: number[], firstDay: number) => `M${points(values, firstDay).join('L')}`;

  // The names of the two lines beside their ends, kept apart when the ends meet.
  const lineNames = () => {
    if (!forecast) return [];
    const expectedAt = y(forecast.daily_expected[forecast.daily_expected.length - 1]);
    const usualAt = y(forecast.daily_usual[days - 1]);
    const missing = Math.max(0, 18 * k - Math.abs(expectedAt - usualAt)) / 2;
    const up = expectedAt <= usualAt ? -missing : missing;
    return [
      { text: labels.expected, at: expectedAt + up, className: 'fill-primary' },
      { text: labels.usual, at: usualAt - up, className: 'fill-muted-foreground' },
    ];
  };

  // The 1st sits at the left edge, the last day at the right one, the others between them.
  const between = compact ? [0.5] : [0.25, 0.5, 0.75];
  const dayTicks = [1, ...between.map((part) => Math.round(days * part - 0.01)), days];

  const onMove = (event: PointerEvent<SVGRectElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const day = Math.round(((event.clientX - rect.left) / Math.max(1, rect.width)) * days);
    setHover(Math.min(forecast ? days : today, Math.max(1, day)));
  };

  const ahead = hover !== null && hover > today;
  const hoverValue = hover === null ? 0 : ahead ? forecast?.daily_expected[hover - today] ?? 0 : spent[hover - 1];
  const tooltip: [string, string][] = [];
  if (hover !== null) {
    tooltip.push([ahead ? labels.expected : labels.spent, formatValue(hoverValue)]);
    if (forecast) {
      if (ahead) tooltip.push([labels.range, formatRange(forecast.daily_low[hover - today], forecast.daily_high[hover - today])]);
      tooltip.push([labels.usualMonth, formatValue(forecast.daily_usual[hover - 1])]);
    }
  }
  const onLeft = hover !== null && x(hover) > width / 2;
  // Beside the pointer, or on a narrow screen (no room beside it) at the opposite edge.
  const offset = (space: number) => (compact ? 0 : space + 12 * k);

  return (
    <div ref={wrapperRef} className="relative h-[12.5rem] w-full md:h-[18.75rem]" style={width > 0 ? { height } : undefined}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label={ariaLabel} className="block overflow-visible">
          {ticks.map((tick) => (
            <g key={tick}>
              <line x1={margin.left} x2={width - margin.right} y1={y(tick)} y2={y(tick)} className="stroke-border" />
              <text
                x={margin.left - 12 * k}
                y={y(tick) + 4.5 * k}
                textAnchor="end"
                className="fill-muted-foreground text-[0.8125rem]"
                style={blur}
              >
                {tick === 0 ? '0' : formatAxis(tick)}
              </text>
            </g>
          ))}
          {dayTicks.map((day) => (
            <text
              key={day}
              x={day === 1 ? margin.left : x(day)}
              y={height - 6 * k}
              textAnchor={day === 1 ? 'start' : day === days ? 'end' : 'middle'}
              className="fill-muted-foreground text-[0.8125rem]"
            >
              {dayLabel(day)}
            </text>
          ))}

          {forecast && (
            <>
              <path
                d={line([0, ...forecast.daily_usual], 0)}
                fill="none"
                strokeWidth={1.5 * k}
                strokeDasharray={`${5 * k} ${4 * k}`}
                strokeLinejoin="round"
                className="stroke-muted-foreground/60"
              />
              <path d={`M${[...points(forecast.daily_high, today), ...points(forecast.daily_low, today).reverse()].join('L')}Z`} className="fill-primary/20" />
              <path
                d={line(forecast.daily_expected, today)}
                fill="none"
                strokeWidth={2 * k}
                strokeDasharray={`${7 * k} ${5 * k}`}
                strokeLinejoin="round"
                className="stroke-primary"
              />
            </>
          )}
          <path
            d={line([0, ...spent], 0)}
            fill="none"
            strokeWidth={2.2 * k}
            strokeLinejoin="round"
            className="stroke-foreground"
          />

          {named && lineNames().map(({ text, at, className }) => (
            <text key={text} x={width - margin.right + 12 * k} y={at + 4.5 * k} className={`${className} text-[0.8125rem]`}>{text}</text>
          ))}

          {hover !== null && (
            <g pointerEvents="none">
              <line x1={x(hover)} x2={x(hover)} y1={margin.top} y2={margin.top + plotHeight} className="stroke-foreground/25" />
              <circle cx={x(hover)} cy={y(hoverValue)} r={3.5 * k} className={ahead ? 'fill-primary' : 'fill-foreground'} />
            </g>
          )}
          <rect
            x={margin.left}
            y={0}
            width={plotWidth}
            height={margin.top + plotHeight}
            fill="transparent"
            onPointerMove={onMove}
            onPointerDown={onMove}
            onPointerLeave={() => setHover(null)}
          />
        </svg>
      )}

      {hover !== null && width > 0 && (
        <div
          className="glass glass-dense pointer-events-none absolute top-0 z-10 min-w-[8.5rem] whitespace-nowrap rounded-xl px-3 py-2 text-xs"
          style={onLeft === compact ? { left: offset(x(hover)) } : { right: offset(width - x(hover)) }}
        >
          <div className="mb-1 text-muted-foreground">{dayLabel(hover)}</div>
          {tooltip.map(([name, value]) => (
            <div key={name} className="flex items-center justify-between gap-4">
              <span className="text-muted-foreground">{name}</span>
              <span className="tabular-nums text-foreground">
                <SensitiveValue>{value}</SensitiveValue>
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
