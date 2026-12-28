import { useState, type CSSProperties } from 'react';
import { cn } from '@/lib/utils';
import { cashFlow, expenses, formatKc, income, saved, savings, SAMPLE_MONTH, spent } from './sample-data';

interface Stream {
  name: string;
  value: number;
  /** Strength of the grey; the money left over is amber instead. */
  shade?: string;
}

const SPENT_SHADES = ['stroke-foreground/20', 'stroke-foreground/[0.16]'];
const LEFT: Stream = { name: 'Left over', value: cashFlow };
const RENT = expenses.Rent;

/** Rent first, then the rest from the largest, with "Everything else" where its size puts it. */
const WIDE_STREAMS: Stream[] = [
  ...Object.entries(expenses)
    .sort((a, b) => b[1] - a[1])
    .map(([name, value], index) => ({ name, value, shade: SPENT_SHADES[index % 2] })),
  ...Object.entries(savings).map(([name, value], index) => ({ name, value, shade: ['stroke-foreground/[0.28]', 'stroke-foreground/[0.24]'][index % 2] })),
  LEFT,
];
/** A phone has room for four. */
const TALL_STREAMS: Stream[] = [
  { name: 'Rent', value: RENT, shade: SPENT_SHADES[0] },
  { name: 'Everything else', value: spent - RENT, shade: SPENT_SHADES[1] },
  { name: 'Savings', value: saved, shade: 'stroke-foreground/[0.28]' },
  LEFT,
];

const LABEL =
  `The flow of a sample ${SAMPLE_MONTH.name}: income of ${formatKc(income)} splits into ${formatKc(spent)} of spending and ` +
  `${formatKc(saved)} of savings, and ${formatKc(cashFlow)} is left over.`;

/** Lays the streams side by side: `from` where they leave the income bar, `to` where they end, `gap` apart. */
function layOut(streams: Stream[], length: number, start: number, end: number, gap: number) {
  let from = start;
  let to = end;
  return streams.map((stream) => {
    const size = (stream.value / income) * length;
    const placed = { ...stream, size, from: from + size / 2, to: to + size / 2 };
    from += size;
    to += size + gap;
    return placed;
  });
}

const WIDE = layOut(WIDE_STREAMS, 620, 170, 96, 18);
const TALL = layOut(TALL_STREAMS, 350, 20, -14, 22);

const delay = (seconds: number): CSSProperties => ({ animationDelay: `${seconds.toFixed(2)}s` });
const streamClass = (stream: Stream) => stream.shade ?? 'stroke-[hsl(var(--primary))]'; // the class stroke-primary turns brown in light mode
const inkClass = (stream: Stream) => (stream.shade ? 'fill-foreground' : 'fill-primary-foreground');

/**
 * The logo at full size, drawn from a month of sample money: the income bar and a stream for each
 * thing it goes to, as wide as its share. `decorative` leaves out the names and amounts.
 */
export function MonthFlow({ decorative = false, className }: { decorative?: boolean; className?: string }) {
  const [hovered, setHovered] = useState<string | null>(null);
  return (
    <svg
      viewBox="0 0 1440 900"
      preserveAspectRatio="xMaxYMid meet"
      className={cn('block', className)}
      {...(decorative ? { 'aria-hidden': true } : { role: 'img', 'aria-label': LABEL })}
      onPointerLeave={() => setHovered(null)}
    >
      {WIDE.map((stream, index) => (
        <g
          key={stream.name}
          onPointerEnter={decorative ? undefined : () => setHovered(stream.name)}
          className={cn('transition-opacity duration-200', hovered && hovered !== stream.name && 'opacity-35')}
        >
          <path
            d={`M668 ${stream.from}C850 ${stream.from} 850 ${stream.to} 1060 ${stream.to}H1445`}
            fill="none"
            strokeWidth={Math.max(4, stream.size - 2)}
            className={cn('flow-stream', streamClass(stream))}
            style={delay(0.25 + index * 0.07)}
          />
          {!decorative && (
            <g className={cn('flow-label', inkClass(stream))} style={delay(1 + index * 0.07)} fontSize={stream.size > 90 ? 22 : 17}>
              <text x={1086} y={stream.to + 6} fontWeight={600}>{stream.name}</text>
              <text x={1408} y={stream.to + 6} textAnchor="end" className="tabular-nums">
                {hovered === stream.name ? `${Math.round((stream.value / income) * 100)} % of income` : formatKc(stream.value)}
              </text>
            </g>
          )}
        </g>
      ))}
      {!decorative && (
        <g className="flow-label" style={delay(0.4)} fontSize={17} textAnchor="end">
          <text x={622} y={188} className="fill-muted-foreground">Income</text>
          <text x={622} y={212} fontWeight={600} className="fill-foreground">{formatKc(income)}</text>
        </g>
      )}
      <rect x={640} y={170} width={34} height={620} rx={6} className="flow-bar fill-foreground" />
    </svg>
  );
}

/** The same picture turned on its side for a phone: income on top, streams running down. */
export function MonthFlowTall({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 390 470" role="img" aria-label={LABEL} className={cn('block', className)}>
      <text x={20} y={20} fontSize={15} className="fill-muted-foreground">Income</text>
      <text x={370} y={20} fontSize={15} fontWeight={600} textAnchor="end" className="fill-foreground">{formatKc(income)}</text>
      {TALL.map((stream, index) => (
        <g key={stream.name}>
          <path
            d={`M${stream.from} 46C${stream.from} 160 ${stream.to} 140 ${stream.to} 270V475`}
            fill="none"
            strokeWidth={stream.size - 2}
            className={cn('flow-stream', streamClass(stream))}
            style={delay(0.2 + index * 0.1)}
          />
          <text
            transform={`translate(${stream.to + 5} 366) rotate(-90)`}
            fontSize={16}
            fontWeight={600}
            className={cn('flow-label', inkClass(stream))}
            style={delay(1 + index * 0.1)}
          >
            {stream.name}
          </text>
        </g>
      ))}
      <rect x={20} y={32} width={350} height={18} rx={5} className="flow-bar-tall fill-foreground" />
    </svg>
  );
}
