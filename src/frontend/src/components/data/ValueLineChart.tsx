import { useId, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { usePrivacyMode } from '@/contexts/privacy-context';
import { cn } from '@/lib/utils';

interface ValueLineChartProps {
  dates: string[];
  values: number[];
  locale: string;
  formatAxis: (value: number) => string;
  formatValue: (value: number) => string;
  name: string;
  /** Accessible name; the caller leaves amounts out of it in privacy mode. */
  ariaLabel: string;
  height?: number;
  /**
   * Money put in up to each point (deposits − withdrawals), same length as `values`. Drawn as a
   * stepped line under the value; the gap between them is shaded green, or red where the value
   * is below what went in. The tooltip then also shows the gain.
   */
  baseline?: number[];
  baselineName?: string;
  gainName?: string;
  formatGain?: (gain: number, base: number) => string;
  /** Extra tooltip rows per point, e.g. cash; a null value hides the row for that point. */
  extraRows?: { name: string; values: (number | null)[] }[];
  /**
   * A second series to compare against (e.g. a benchmark index), same length as `values`. Drawn
   * as a dashed grey line with no shading; null where it has no data, which breaks the line.
   */
  comparison?: (number | null)[];
  comparisonName?: string;
  /** Never blur in privacy mode: for figures that aren't amounts, such as returns in %. */
  ignorePrivacy?: boolean;
}

// Margins and height are in rem so the chart follows the fluid root font size.
const MARGIN_REM = { left: 3.25, right: 1, top: 0.75, bottom: 1.625 };

const rootFontSize = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;

function niceStep(raw: number): number {
  if (raw <= 0) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const fraction = raw / magnitude;
  const nice = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 5 ? 5 : 10;
  return nice * magnitude;
}

/** Plain dates are read at local noon (no timezone shift); full timestamps as they are. */
const parseDate = (value: string) => new Date(value.length === 10 ? `${value}T12:00:00` : value);

/**
 * Frameless value-over-time line (net worth, portfolio value): faint gridlines, one amber series with a labelled end point, no
 * fill. Unlike SeriesLineChart (cumulative series from zero) the value axis fits the data,
 * so a net worth in the hundreds of thousands, or one below zero, still reads. Plain SVG at
 * the measured width so text stays one size at every screen width.
 */
export function ValueLineChart({
  dates,
  values,
  locale,
  formatAxis,
  formatValue,
  name,
  ariaLabel,
  height: heightRem = 13.125,
  baseline,
  baselineName,
  gainName,
  formatGain,
  extraRows = [],
  comparison,
  comparisonName,
  ignorePrivacy = false,
}: ValueLineChartProps) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [rem, setRem] = useState(16);
  const { isPrivacyMode } = usePrivacyMode();
  const [hover, setHover] = useState<number | null>(null);
  const blur = isPrivacyMode && !ignorePrivacy ? { filter: 'blur(5px)' } : undefined;
  const amount = (text: string) => (ignorePrivacy ? text : <SensitiveValue>{text}</SensitiveValue>);

  useLayoutEffect(() => {
    const element = wrapperRef.current;
    if (!element) return;
    const measure = () => {
      setWidth(element.clientWidth);
      setRem(rootFontSize());
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const height = heightRem * rem;
  const MARGIN = {
    left: MARGIN_REM.left * rem,
    right: MARGIN_REM.right * rem,
    top: MARGIN_REM.top * rem,
    bottom: MARGIN_REM.bottom * rem,
  };
  const count = values.length;
  const hasBaseline = !!baseline && baseline.length === count;
  const hasComparison = !!comparison && comparison.length === count && comparison.some((value) => value !== null);
  const comparisonValues = hasComparison
    ? comparison.filter((value): value is number => value !== null && Number.isFinite(value))
    : [];
  const scaleValues = [...values, ...(hasBaseline ? baseline : []), ...comparisonValues];
  const min = Math.min(...scaleValues);
  const max = Math.max(...scaleValues);
  const step = niceStep((max - min || Math.abs(max) || 1) / 3);
  const bottom = Math.floor(min / step) * step;
  const top = Math.max(Math.ceil(max / step) * step, bottom + step);
  const ticks: number[] = [];
  for (let tick = bottom; tick <= top + step / 2; tick += step) ticks.push(tick);

  const innerWidth = Math.max(1, width - MARGIN.left - MARGIN.right);
  const innerHeight = height - MARGIN.top - MARGIN.bottom;
  const lastIndex = Math.max(1, count - 1);
  const x = (index: number) => MARGIN.left + (index / lastIndex) * innerWidth;
  const y = (value: number) => MARGIN.top + innerHeight - ((value - bottom) / (top - bottom)) * innerHeight;
  const path = values.map((value, index) => `${index ? 'L' : 'M'}${x(index).toFixed(1)} ${y(value).toFixed(1)}`).join(' ');

  // Deposits change between snapshots, so the line steps: flat until the point a deposit first
  // shows up in, then straight up (or down) to the new total.
  const baselineVertices: [number, number][] = [];
  if (hasBaseline) {
    baseline.forEach((value, index) => {
      if (index > 0) baselineVertices.push([x(index), y(baseline[index - 1])]);
      baselineVertices.push([x(index), y(value)]);
    });
  }
  const toPath = (vertices: [number, number][]) =>
    vertices.map(([px, py], index) => `${index ? 'L' : 'M'}${px.toFixed(1)} ${py.toFixed(1)}`).join(' ');
  const baselinePath = toPath(baselineVertices);
  // Gaps (no benchmark price yet) start a new segment instead of joining across them.
  let comparisonPath = '';
  if (hasComparison) {
    let pen = false;
    comparison.forEach((value, index) => {
      if (value === null || !Number.isFinite(value)) {
        pen = false;
        return;
      }
      comparisonPath += `${pen ? 'L' : 'M'}${x(index).toFixed(1)} ${y(value).toFixed(1)} `;
      pen = true;
    });
  }
  // The area between the two lines, then clipped to above / below the deposits line to colour it.
  const gapPath = hasBaseline
    ? `${path} ${toPath([...baselineVertices].reverse()).replace(/^M/, 'L')} Z`
    : '';
  const chartTop = MARGIN.top;
  const chartBottom = MARGIN.top + innerHeight;
  const aboveClip = hasBaseline
    ? `${toPath(baselineVertices)} L${x(count - 1).toFixed(1)} ${chartTop} L${x(0).toFixed(1)} ${chartTop} Z`
    : '';
  const belowClip = hasBaseline
    ? `${toPath(baselineVertices)} L${x(count - 1).toFixed(1)} ${chartBottom} L${x(0).toFixed(1)} ${chartBottom} Z`
    : '';
  const clipId = `vlc${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;

  const xTickCount = width < 32.5 * rem ? 3 : 5;
  const xTicks = [...new Set(Array.from({ length: xTickCount }, (_, i) => Math.round((i * (count - 1)) / (xTickCount - 1))))];
  // Label format follows the actual span, and consecutive identical labels collapse.
  const spanDays = count > 1 ? (parseDate(dates[count - 1]).getTime() - parseDate(dates[0]).getTime()) / 86_400_000 : 0;
  const xLabel = (index: number) =>
    parseDate(dates[index]).toLocaleDateString(
      locale,
      spanDays > 150 ? { month: 'short', year: '2-digit' } : { month: 'short', day: 'numeric' },
    );
  const labelledTicks = xTicks.filter((index, i) => i === 0 || xLabel(index) !== xLabel(xTicks[i - 1]));

  const endIndex = count - 1;
  const endValue = values[endIndex];
  const endNearLeft = x(endIndex) - MARGIN.left < 3.75 * rem;

  const onMove = (event: PointerEvent<SVGRectElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = (event.clientX - rect.left) / Math.max(1, rect.width);
    setHover(Math.min(count - 1, Math.max(0, Math.round(ratio * lastIndex))));
  };

  return (
    <div ref={wrapperRef} className="relative w-full" style={{ height: `${heightRem}rem` }}>
      {width > 0 && count > 0 && (
        <svg width={width} height={height} role="img" aria-label={ariaLabel} className="block overflow-visible">
          {ticks.map((tick) => (
            <g key={tick}>
              <line x1={MARGIN.left} x2={width - MARGIN.right} y1={y(tick)} y2={y(tick)} className="stroke-foreground/10" />
              <text
                x={MARGIN.left - 0.5 * rem}
                y={y(tick) + 0.25 * rem}
                textAnchor="end"
                className="fill-muted-foreground/70 text-[0.6875rem]"
                style={blur}
              >
                {tick === 0 ? '0' : formatAxis(tick)}
              </text>
            </g>
          ))}
          {labelledTicks.map((index) => (
            <text
              key={index}
              x={x(index)}
              y={height - 0.5 * rem}
              textAnchor={index === 0 ? 'start' : index === count - 1 ? 'end' : 'middle'}
              className="fill-muted-foreground/70 text-[0.6875rem]"
            >
              {xLabel(index)}
            </text>
          ))}

          {hasBaseline && (
            <g pointerEvents="none">
              <defs>
                <clipPath id={`${clipId}-above`}>
                  <path d={aboveClip} />
                </clipPath>
                <clipPath id={`${clipId}-below`}>
                  <path d={belowClip} />
                </clipPath>
              </defs>
              <path d={gapPath} clipPath={`url(#${clipId}-above)`} className="fill-success/10" />
              <path d={gapPath} clipPath={`url(#${clipId}-below)`} className="fill-destructive/10" />
              <path
                d={baselinePath}
                fill="none"
                strokeWidth={1.25}
                strokeDasharray="4 3"
                strokeLinejoin="round"
                className="stroke-muted-foreground/70"
              />
            </g>
          )}
          {hasComparison && (
            <path
              d={comparisonPath.trim()}
              fill="none"
              strokeWidth={1.5}
              strokeDasharray="4 3"
              strokeLinejoin="round"
              pointerEvents="none"
              className="stroke-muted-foreground/80"
            />
          )}
          <path d={path} fill="none" strokeWidth={2} strokeLinejoin="round" className="stroke-primary" />
          <circle cx={x(endIndex)} cy={y(endValue)} r={0.28125 * rem} className="fill-primary" />
          <text
            x={endNearLeft ? x(endIndex) + 0.625 * rem : x(endIndex) - 0.625 * rem}
            y={Math.max(MARGIN.top + 0.625 * rem, y(endValue) - 0.625 * rem)}
            textAnchor={endNearLeft ? 'start' : 'end'}
            className="fill-foreground text-[0.78125rem]"
            style={blur}
          >
            {formatValue(endValue)}
          </text>

          {hover !== null && (
            <g pointerEvents="none">
              <line x1={x(hover)} x2={x(hover)} y1={MARGIN.top} y2={MARGIN.top + innerHeight} className="stroke-foreground/25" />
              <circle cx={x(hover)} cy={y(values[hover])} r={0.21875 * rem} className="fill-primary" />
            </g>
          )}
          <rect
            x={MARGIN.left}
            y={0}
            width={innerWidth}
            height={height - MARGIN.bottom}
            fill="transparent"
            onPointerMove={onMove}
            onPointerDown={onMove}
            onPointerLeave={() => setHover(null)}
          />
        </svg>
      )}

      {hover !== null && width > 0 && (
        <div
          className="glass glass-dense pointer-events-none absolute top-0 z-10 min-w-[8.5rem] rounded-xl px-3 py-2 text-[0.75rem]"
          style={{ left: Math.min(Math.max(x(hover) + 0.75 * rem, 0), Math.max(0, width - (hasBaseline ? 13 : 10) * rem)) }}
        >
          <div className="mb-1 text-muted-foreground">
            {parseDate(dates[hover]).toLocaleDateString(locale, { month: 'long', day: 'numeric', year: 'numeric' })}
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="text-muted-foreground">{name}</span>
            <span className="tabular-nums text-foreground">
              {amount(formatValue(values[hover]))}
            </span>
          </div>
          {hasComparison && comparison[hover] !== null && (
            <div className="flex items-center justify-between gap-4">
              <span className="text-muted-foreground">{comparisonName}</span>
              <span className="tabular-nums text-foreground">
                {amount(formatValue(comparison[hover] as number))}
              </span>
            </div>
          )}
          {extraRows.map((row) =>
            row.values[hover] === null || row.values[hover] === undefined ? null : (
              <div key={row.name} className="flex items-center justify-between gap-4">
                <span className="text-muted-foreground">{row.name}</span>
                <span className="tabular-nums text-foreground">
                  <SensitiveValue>{formatValue(row.values[hover] as number)}</SensitiveValue>
                </span>
              </div>
            ),
          )}
          {hasBaseline && (
            <>
              <div className="flex items-center justify-between gap-4">
                <span className="text-muted-foreground">{baselineName}</span>
                <span className="tabular-nums text-foreground">
                  <SensitiveValue>{formatValue(baseline[hover])}</SensitiveValue>
                </span>
              </div>
              <div className="mt-1 flex items-center justify-between gap-4 border-t border-foreground/10 pt-1">
                <span className="text-muted-foreground">{gainName}</span>
                <span
                  className={cn(
                    'tabular-nums',
                    values[hover] - baseline[hover] < 0 ? 'text-destructive' : 'text-success',
                  )}
                >
                  <SensitiveValue>
                    {formatGain ? formatGain(values[hover] - baseline[hover], baseline[hover]) : formatValue(values[hover] - baseline[hover])}
                  </SensitiveValue>
                </span>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
