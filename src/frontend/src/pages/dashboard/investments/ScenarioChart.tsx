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

/** What each line ends at, written beside the chart from the top down. */
export interface ChartEnd {
  key: string;
  label: string;
  value: number;
  text: string;
  className?: string;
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
  /** Three ends: above, middle, below. The outer two move away when they would touch the middle one. */
  ends?: [ChartEnd, ChartEnd, ChartEnd];
  /** A name written on a horizontal line at this value. */
  mark?: { label: string; value: number; className: string };
  className?: string;
}

const WIDTH = 1000;
const HEIGHT = 300;
/** Height of a label at the end of a line, with a gap. */
const END_HEIGHT = '2.75rem';
const GRIDLINES = [0, 0.25, 0.5, 0.75, 1];

/** Bands and lines over time from zero up, with five gridlines. Stretches to the width it gets. */
export function ScenarioChart({ ariaLabel, top, x, bands = [], lines, xLabels, formatAxis, ends, mark, className }: ScenarioChartProps) {
  const { isPrivacyMode } = usePrivacyMode();
  const point = (value: number, index: number) =>
    `${(x[index] * WIDTH).toFixed(1)} ${(HEIGHT - (value / top) * HEIGHT).toFixed(1)}`;
  const line = (values: number[]) => `M${values.map(point).join('L')}`;
  const area = ({ low, high }: ChartBand) => `${line(high)}L${low.map(point).reverse().join('L')}Z`;

  const fromTop = (value: number) => `${(1 - value / top) * 100}%`;
  const endTops = ends && (() => {
    const [above, middle, below] = ends.map((end) => fromTop(end.value));
    // The middle label leaves room for the one below it at the bottom of the chart.
    const middleTop = `min(${middle}, 100% - ${END_HEIGHT})`;
    return [`min(${above}, ${middleTop} - ${END_HEIGHT})`, middleTop, `max(${below}, ${middleTop} + ${END_HEIGHT})`];
  })();

  return (
    <div className={cn('pt-2', ends ? 'pl-11 pr-[5.25rem] sm:pl-14 sm:pr-24' : 'pl-14 pr-2')}>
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
        {mark && (
          <span
            className={cn('absolute left-2 text-[0.8125rem]', mark.value > lines[0].values[0] ? '-translate-y-[130%]' : 'translate-y-[15%]', mark.className)}
            style={{ top: fromTop(mark.value) }}
          >
            {mark.label}
          </span>
        )}
        {ends?.map((end, index) => (
          <span
            key={end.key}
            className="absolute left-full ml-3 -translate-y-1/2 whitespace-nowrap text-[0.8125rem] leading-tight text-muted-foreground"
            style={{ top: `calc(${endTops![index]})` }}
          >
            {end.label}
            <span className={cn('block text-base leading-tight tabular-nums text-foreground', isPrivacyMode && 'select-none blur-[7px]', end.className)}>{end.text}</span>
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
