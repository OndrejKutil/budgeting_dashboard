import { usePrivacyMode } from '@/contexts/privacy-context';
import { cn } from '@/lib/utils';

export interface ChartLine {
  key: string;
  values: number[];
  /** Tailwind stroke class. */
  className: string;
  dashed?: boolean;
  thin?: boolean;
}

export interface ChartBand {
  key: string;
  low: number[];
  high: number[];
  /** Tailwind fill class. */
  className: string;
}

interface ScenarioChartProps {
  ariaLabel: string;
  /** Value at the top gridline; the bottom one is 0. */
  top: number;
  /** Position of each point from the left, 0..1. */
  x: number[];
  bands?: ChartBand[];
  lines: ChartLine[];
  xLabels: { text: string; at: number }[];
  formatAxis: (value: number) => string;
  className?: string;
}

const WIDTH = 1000;
const HEIGHT = 300;
const GRIDLINES = [0, 0.25, 0.5, 0.75, 1];

/** Bands and lines over time from zero up, with five gridlines. Stretches to the width it gets. */
export function ScenarioChart({ ariaLabel, top, x, bands = [], lines, xLabels, formatAxis, className }: ScenarioChartProps) {
  const { isPrivacyMode } = usePrivacyMode();
  const point = (value: number, index: number) =>
    `${(x[index] * WIDTH).toFixed(1)} ${(HEIGHT - (value / top) * HEIGHT).toFixed(1)}`;
  const line = (values: number[]) => `M${values.map(point).join('L')}`;
  const area = ({ low, high }: ChartBand) => `${line(high)}L${low.map(point).reverse().join('L')}Z`;

  return (
    <div className="pl-14 pr-2 pt-2">
      <div className={cn('relative', className)}>
        <svg
          role="img"
          aria-label={ariaLabel}
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          preserveAspectRatio="none"
          className="absolute inset-0 h-full w-full overflow-visible"
        >
          {GRIDLINES.map((share) => (
            <path key={share} d={`M0 ${share * HEIGHT}H${WIDTH}`} vectorEffect="non-scaling-stroke" className="stroke-foreground/10" />
          ))}
          {bands.map((band) => <path key={band.key} d={area(band)} className={band.className} />)}
          {lines.map(({ key, values, className: stroke, dashed, thin }) => (
            <path
              key={key}
              d={line(values)}
              fill="none"
              strokeWidth={thin ? 1.5 : 2.3}
              strokeDasharray={dashed ? '5 4' : undefined}
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
              className={stroke}
            />
          ))}
        </svg>
        {GRIDLINES.map((share) => (
          <span
            key={share}
            className={cn('absolute right-full mr-3 -translate-y-1/2 whitespace-nowrap text-[0.8125rem] tabular-nums text-muted-foreground', isPrivacyMode && 'select-none blur-[5px]')}
            style={{ top: `${share * 100}%` }}
          >
            {formatAxis(top * (1 - share))}
          </span>
        ))}
      </div>
      <div className="relative mt-3 h-5 text-[0.8125rem] tabular-nums text-muted-foreground">
        {xLabels.map(({ text, at }) => (
          <span
            key={text}
            className={cn('absolute', at >= 1 ? 'right-0' : at > 0 && '-translate-x-1/2')}
            style={at < 1 ? { left: `${at * 100}%` } : undefined}
          >
            {text}
          </span>
        ))}
      </div>
    </div>
  );
}
