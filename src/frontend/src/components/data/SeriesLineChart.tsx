import { useState, type PointerEvent } from 'react';
import { niceStep, useElementWidth, useRootScale } from '@/components/data/chart-geometry';
import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { usePrivacyMode } from '@/contexts/privacy-context';

interface SeriesLineChartProps {
  /** Number of x positions (for a month: its number of days). */
  length: number;
  /** Solid amber series; may be shorter than `length` (a month in progress). */
  primary: number[];
  /** Dashed grey comparison series; empty when there is no history. */
  comparison: number[];
  formatAxis: (value: number) => string;
  formatValue: (value: number) => string;
  /** Label for an x position (0-based index). */
  xLabel: (index: number) => string;
  tooltipTitle: (index: number) => string;
  primaryName: string;
  comparisonName: string;
  /** Accessible name; the caller leaves amounts out of it in privacy mode. */
  ariaLabel: string;
  height?: number;
  /** How far the solid line reaches, as an x position that may lie between two days (while it moves). */
  reach?: number;
  /** Fills under the solid line. */
  area?: boolean;
  /** Without the amount axis: no gridlines, and the plot takes the full width. */
  axis?: boolean;
  /** The amount at the end of the solid line; off where the page already shows it. */
  endLabel?: boolean;
  /** Text at the end of the comparison line instead of its amount. */
  comparisonLabel?: string;
  /** Never blur amounts in privacy mode (for sample data). */
  ignorePrivacy?: boolean;
}

const BASE_MARGIN = { left: 46, right: 14, top: 10, bottom: 26 };

/**
 * Frameless line chart for two cumulative series: faint gridlines, small axis labels, a solid
 * amber line with a labelled end point, a dashed grey comparison line. Drawn as plain SVG at
 * the measured width so text stays the same size at every screen width.
 */
export function SeriesLineChart({
  length,
  primary,
  comparison,
  formatAxis,
  formatValue,
  xLabel,
  tooltipTitle,
  primaryName,
  comparisonName,
  ariaLabel,
  height: baseHeight = 190,
  reach,
  area = false,
  axis = true,
  endLabel = true,
  comparisonLabel,
  ignorePrivacy = false,
}: SeriesLineChartProps) {
  const k = useRootScale();
  const height = baseHeight * k;
  const MARGIN = {
    left: (axis ? BASE_MARGIN.left : 6) * k,
    right: BASE_MARGIN.right * k,
    top: BASE_MARGIN.top * k,
    bottom: BASE_MARGIN.bottom * k,
  };
  const [wrapperRef, width] = useElementWidth<HTMLDivElement>();
  const { isPrivacyMode: privacyOn } = usePrivacyMode();
  const isPrivacyMode = privacyOn && !ignorePrivacy;
  const [hover, setHover] = useState<number | null>(null);
  const blur = isPrivacyMode ? { filter: `blur(${5 * k}px)` } : undefined;

  const max = Math.max(1, ...primary, ...comparison);
  const step = niceStep(max / 3);
  const tickCount = Math.ceil(max / step);
  const ticks = Array.from({ length: tickCount + 1 }, (_, i) => i * step);
  const top = ticks[ticks.length - 1];

  const innerWidth = Math.max(1, width - MARGIN.left - MARGIN.right);
  const innerHeight = height - MARGIN.top - MARGIN.bottom;
  const lastIndex = Math.max(1, length - 1);
  const x = (index: number) => MARGIN.left + (index / lastIndex) * innerWidth;
  const y = (value: number) => MARGIN.top + innerHeight - (value / top) * innerHeight;
  const path = (series: number[]) =>
    series.map((value, index) => `${index ? 'L' : 'M'}${x(index).toFixed(1)} ${y(value).toFixed(1)}`).join(' ');

  const xTicks = [...new Set([0, 9, 19, length - 1].filter((index) => index >= 0 && index < length))];

  const endIndex = Math.min(reach ?? Infinity, primary.length - 1);
  const wholeEnd = Math.floor(endIndex);
  const endValue =
    endIndex < 0 ? 0 : primary[wholeEnd] + ((primary[wholeEnd + 1] ?? primary[wholeEnd]) - primary[wholeEnd]) * (endIndex - wholeEnd);
  const primaryPath =
    endIndex < 0 ? '' : `${path(primary.slice(0, wholeEnd + 1))} L${x(endIndex).toFixed(1)} ${y(endValue).toFixed(1)}`;
  const compareAtEnd = comparison[wholeEnd];
  const primaryAbove = compareAtEnd !== undefined && compareAtEnd < endValue;
  const comparisonEndIndex = comparison.length - 1;
  const endLabelAnchor = x(endIndex) - MARGIN.left < 60 * k ? 'start' : 'end';

  // End labels stay inside the plot (above the x-axis labels): prefer the requested side, flip
  // when it does not fit, clamp as a last resort.
  const labelLow = MARGIN.top + 10 * k;
  const labelHigh = MARGIN.top + innerHeight - 6 * k;
  const clampLabel = (value: number) => Math.min(labelHigh, Math.max(labelLow, value));
  // The area chart's larger label needs more room under a rising line.
  const below = area ? 32 : 20;
  const placeLabel = (pointY: number, preferAbove: boolean) => {
    const preferred = pointY + (preferAbove ? -10 : below) * k;
    if (preferred >= labelLow && preferred <= labelHigh) return preferred;
    const other = pointY + (preferAbove ? below : -10) * k;
    if (other >= labelLow && other <= labelHigh) return other;
    return clampLabel(preferred);
  };
  const primaryLabelY = endIndex >= 0 ? placeLabel(y(endValue), primaryAbove) : 0;
  let comparisonLabelY = 0;
  if (comparison.length > 0) {
    const pointY = y(comparison[comparisonEndIndex]);
    comparisonLabelY = placeLabel(pointY, !primaryAbove || comparisonEndIndex !== endIndex);
    // Both labels end near the same x: keep them at least one text line apart.
    const near = endLabel && endIndex >= 0 && Math.abs(x(comparisonEndIndex) - x(endIndex)) < 110 * k;
    if (near && Math.abs(comparisonLabelY - primaryLabelY) < 15 * k) {
      const away = comparisonLabelY >= primaryLabelY ? 15 * k : -15 * k;
      comparisonLabelY = clampLabel(primaryLabelY + away);
      if (Math.abs(comparisonLabelY - primaryLabelY) < 15 * k) comparisonLabelY = clampLabel(primaryLabelY - away);
    }
  }

  const onMove = (event: PointerEvent<SVGRectElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = (event.clientX - rect.left) / Math.max(1, rect.width);
    setHover(Math.min(length - 1, Math.max(0, Math.round(ratio * lastIndex))));
  };

  const hoverPrimary = hover !== null && hover <= endIndex ? primary[hover] : undefined;
  const hoverComparison = hover !== null ? comparison[hover] : undefined;

  return (
    <div ref={wrapperRef} className="relative w-full" style={{ height }}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label={ariaLabel} className="block overflow-visible">
          {(axis ? ticks : [0]).map((tick) => (
            <g key={tick}>
              <line
                x1={MARGIN.left}
                x2={width - MARGIN.right}
                y1={y(tick)}
                y2={y(tick)}
                className="stroke-foreground/10"
              />
              {axis && (
                <text
                  x={MARGIN.left - 8 * k}
                  y={y(tick) + 4 * k}
                  textAnchor="end"
                  className={area ? 'fill-muted-foreground text-[0.8125rem]' : 'fill-muted-foreground/70 text-[0.6875rem]'}
                  style={blur}
                >
                  {tick === 0 ? '0' : formatAxis(tick)}
                </text>
              )}
            </g>
          ))}
          {xTicks.map((index) => (
            <text
              key={index}
              x={x(index)}
              y={height - 8 * k}
              textAnchor="middle"
              className={area ? 'fill-muted-foreground text-[0.8125rem]' : 'fill-muted-foreground/70 text-[0.6875rem]'}
            >
              {xLabel(index)}
            </text>
          ))}

          {area && primaryPath && (
            <path d={`${primaryPath} V${y(0).toFixed(1)} H${x(0).toFixed(1)} Z`} className="fill-primary/[0.09]" />
          )}
          {comparison.length > 0 && (
            <path
              d={path(comparison)}
              fill="none"
              strokeWidth={1.5 * k}
              strokeDasharray={`${4 * k} ${5 * k}`}
              className="stroke-muted-foreground/60"
            />
          )}
          {endIndex >= 0 && (
            <path d={primaryPath} fill="none" strokeWidth={(area ? 3 : 2) * k} strokeLinejoin="round" strokeLinecap="round" className="stroke-primary" />
          )}

          {comparison.length > 0 && (
            <text
              x={x(comparisonEndIndex) - 10 * k}
              y={comparisonLabelY}
              textAnchor="end"
              className={area ? 'fill-muted-foreground text-[0.8125rem]' : 'fill-muted-foreground/70 text-[0.6875rem]'}
              style={comparisonLabel ? undefined : blur}
            >
              {comparisonLabel ?? formatValue(comparison[comparisonEndIndex])}
            </text>
          )}
          {endIndex >= 0 && (
            <>
              <circle cx={x(endIndex)} cy={y(endValue)} r={(area ? 6 : 4.5) * k} className="fill-primary" />
              {endLabel && (
                <text
                  x={endLabelAnchor === 'end' ? x(endIndex) - 10 * k : x(endIndex) + 10 * k}
                  y={primaryLabelY}
                  textAnchor={endLabelAnchor}
                  className={area ? 'fill-foreground text-[1rem] font-medium' : 'fill-foreground text-[0.78125rem]'}
                  style={blur}
                >
                  {formatValue(endValue)}
                </text>
              )}
            </>
          )}

          {hover !== null && (
            <g pointerEvents="none">
              <line x1={x(hover)} x2={x(hover)} y1={MARGIN.top} y2={MARGIN.top + innerHeight} className="stroke-foreground/25" />
              {hoverPrimary !== undefined && <circle cx={x(hover)} cy={y(hoverPrimary)} r={3.5 * k} className="fill-primary" />}
              {hoverComparison !== undefined && (
                <circle cx={x(hover)} cy={y(hoverComparison)} r={3 * k} className="fill-muted-foreground" />
              )}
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
          className="glass glass-dense pointer-events-none absolute top-0 z-10 min-w-[8.5rem] rounded-xl px-3 py-2 text-xs"
          style={{
            left: Math.min(Math.max(x(hover) + 12, 0), Math.max(0, width - 150 * k)),
          }}
        >
          <div className="mb-1 text-muted-foreground">{tooltipTitle(hover)}</div>
          {hoverPrimary !== undefined && (
            <div className="flex items-center justify-between gap-4">
              <span className="text-muted-foreground">{primaryName}</span>
              <span className="tabular-nums text-foreground">
                <SensitiveValue disabled={ignorePrivacy}>{formatValue(hoverPrimary)}</SensitiveValue>
              </span>
            </div>
          )}
          {hoverComparison !== undefined && (
            <div className="flex items-center justify-between gap-4">
              <span className="text-muted-foreground">{comparisonName}</span>
              <span className="tabular-nums text-foreground">
                <SensitiveValue disabled={ignorePrivacy}>{formatValue(hoverComparison)}</SensitiveValue>
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
