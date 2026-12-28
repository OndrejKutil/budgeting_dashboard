import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Link } from 'react-router-dom';
import type { DailySpendingData } from '@/lib/api/types/base';
import { useUser } from '@/contexts/user-context';
import { formatMoneyWhole } from '@/lib/currency';
import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { forgetTransactionFilters, localDate, transactionsUrl } from '@/pages/dashboard/transactions/helpers';

interface Props {
    data: DailySpendingData[];
    year: number;
}

const CELL_SIZE = 13;
const CELL_GAP = 3;
const STEP = CELL_SIZE + CELL_GAP;
const LABEL_OFFSET_Y = 20;
const LABEL_OFFSET_X = 28;
/** Rows that carry a label, from Monday at 0: Monday, Wednesday and Friday. */
const LABELLED_DAYS = [0, 2, 4];

/** How far the arrow keys move: weeks are columns, days are rows. */
const KEY_STEP: Record<string, number> = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 };

function getIntensity(amount: number, p25: number, p50: number, p75: number): 1 | 2 | 3 | 4 {
    if (amount <= p25) return 1;
    if (amount <= p50) return 2;
    if (amount <= p75) return 3;
    return 4;
}

/** Spending on every day of the year. Picking a day shows its amount and links to its transactions. */
export function YearlyHeatmap({ data, year }: Props) {
    const { formatDate, formatMonth, t, currency } = useUser();
    const wrapRef = useRef<HTMLDivElement>(null);
    const scrollRef = useRef<HTMLDivElement>(null);
    // The day with the most spending is picked at first: the one people wonder about.
    const [picked, setPicked] = useState(() => data.reduce((top, day) => (day.amount > top.amount ? day : top)).day);
    const [tooltip, setTooltip] = useState<{ x: number; y: number; day: string; amount: number } | null>(null);

    const { grid, numWeeks, monthLabels } = useMemo(() => {
        const amounts = data.map((d) => d.amount).filter((a) => a > 0).sort((a, b) => a - b);
        const p25 = amounts[Math.floor(amounts.length * 0.25)] ?? 0;
        const p50 = amounts[Math.floor(amounts.length * 0.5)] ?? 0;
        const p75 = amounts[Math.floor(amounts.length * 0.75)] ?? 0;

        const byDay = new Map<string, number>();
        for (const d of data) byDay.set(d.day, d.amount);

        const jan1 = new Date(year, 0, 1);
        const firstDow = (jan1.getDay() + 6) % 7; // weeks start on Monday
        const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
        const totalDays = isLeap ? 366 : 365;
        const totalCells = totalDays + firstDow;
        const weeks = Math.ceil(totalCells / 7);

        type Cell = { col: number; row: number; date: string; amount: number; intensity: 0 | 1 | 2 | 3 | 4 };
        const cells: Cell[] = [];

        for (let i = 0; i < totalDays; i++) {
            const col = Math.floor((i + firstDow) / 7);
            const row = (i + firstDow) % 7;
            const d = new Date(year, 0, 1 + i);
            const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
            const amount = byDay.get(iso) ?? 0;
            const intensity = amount > 0 ? getIntensity(amount, p25, p50, p75) : 0;
            cells.push({ col, row, date: iso, amount, intensity });
        }

        const labels: { month: string; col: number }[] = [];
        for (let m = 0; m < 12; m++) {
            const d = new Date(year, m, 1);
            const dayIndex = Math.floor((d.getTime() - jan1.getTime()) / 86400000);
            const col = Math.floor((dayIndex + firstDow) / 7);
            labels.push({ month: formatMonth(m, 'short'), col });
        }

        return { grid: cells, numWeeks: weeks, monthLabels: labels };
    }, [data, year, formatMonth]);

    const pickedIndex = grid.findIndex((cell) => cell.date === picked);
    const pickedCell = grid[pickedIndex];

    // On a phone the year is wider than the screen: start at the picked day.
    useEffect(() => {
        const box = scrollRef.current;
        if (box) box.scrollLeft = (pickedIndex / grid.length) * box.scrollWidth - box.clientWidth / 2;
        // Only at first; later the picked day is under the finger already.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const handleKey = (event: KeyboardEvent) => {
        const next = grid[pickedIndex + (KEY_STEP[event.key] ?? 0)];
        if (!KEY_STEP[event.key] || !next) return;
        event.preventDefault();
        setPicked(next.date);
    };

    const svgWidth = LABEL_OFFSET_X + numWeeks * STEP;
    const svgHeight = LABEL_OFFSET_Y + 7 * STEP + 4;

    const expenseColor = (intensity: 0 | 1 | 2 | 3 | 4): string => {
        if (intensity === 0) return 'hsl(var(--foreground) / 0.06)';
        const stops = ['', 'hsl(var(--primary) / 0.22)', 'hsl(var(--primary) / 0.42)', 'hsl(var(--primary) / 0.66)', 'hsl(var(--primary) / 0.95)'];
        return stops[intensity];
    };

    const handleHover = (e: React.MouseEvent, date: string, amount: number) => {
        const rect = wrapRef.current?.getBoundingClientRect();
        if (!rect) return;
        setTooltip({ x: e.clientX - rect.left, y: e.clientY - rect.top, day: date, amount });
    };

    return (
        <div ref={wrapRef} className="relative mt-5">
            <div
                ref={scrollRef}
                role="group"
                aria-label={t('pages.yearlyAnalytics.heatmapLabel')}
                tabIndex={0}
                onKeyDown={handleKey}
                className="overflow-x-auto rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
                <svg
                    viewBox={`0 0 ${svgWidth} ${svgHeight}`}
                    width="100%"
                    aria-hidden="true"
                    style={{ minWidth: svgWidth, height: 'auto', display: 'block' }}
                    className="font-sans select-none"
                >
                    {/* Month labels */}
                    {monthLabels.map(({ month, col }) => (
                        <text
                            key={month}
                            x={LABEL_OFFSET_X + col * STEP}
                            y={LABEL_OFFSET_Y - 6}
                            fontSize={9}
                            fill="hsl(var(--muted-foreground))"
                        >
                            {month}
                        </text>
                    ))}

                    {/* Day-of-week labels (Mon, Wed, Fri) */}
                    {LABELLED_DAYS.map((row) => (
                        <text
                            key={row}
                            x={LABEL_OFFSET_X - 6}
                            y={LABEL_OFFSET_Y + row * STEP + CELL_SIZE - 2}
                            fontSize={8}
                            textAnchor="end"
                            fill="hsl(var(--muted-foreground))"
                        >
                            {/* 1 June 2026 is a Monday. */}
                            {formatDate(new Date(2026, 5, 1 + row), { weekday: 'narrow' })}
                        </text>
                    ))}

                    {/* Cells */}
                    {grid.map((cell) => (
                        <rect
                            key={cell.date}
                            x={LABEL_OFFSET_X + cell.col * STEP}
                            y={LABEL_OFFSET_Y + cell.row * STEP}
                            width={CELL_SIZE}
                            height={CELL_SIZE}
                            rx={2}
                            ry={2}
                            fill={expenseColor(cell.intensity)}
                            onMouseEnter={(e) => handleHover(e, cell.date, cell.amount)}
                            onMouseMove={(e) => handleHover(e, cell.date, cell.amount)}
                            onMouseLeave={() => setTooltip(null)}
                            onClick={() => setPicked(cell.date)}
                            className="cursor-pointer"
                        />
                    ))}
                    {pickedCell && (
                        <rect
                            x={LABEL_OFFSET_X + pickedCell.col * STEP - 1.5}
                            y={LABEL_OFFSET_Y + pickedCell.row * STEP - 1.5}
                            width={CELL_SIZE + 3}
                            height={CELL_SIZE + 3}
                            rx={3}
                            fill="none"
                            stroke="hsl(var(--foreground))"
                            strokeWidth={1.5}
                            pointerEvents="none"
                        />
                    )}
                </svg>
            </div>

            {/* HTML tooltip — positioned in CSS pixels so it tracks correctly regardless of SVG scaling */}
            {tooltip && (
                <div
                    className="glass glass-dense pointer-events-none absolute z-10 whitespace-nowrap rounded-xl px-3 py-2"
                    style={{
                        left: Math.min(tooltip.x + 12, (wrapRef.current?.clientWidth ?? 0) - 150),
                        top: Math.max(tooltip.y - 44, 0),
                    }}
                >
                    <p className="text-[0.75rem] text-muted-foreground">
                        {formatDate(localDate(tooltip.day), { weekday: 'short', month: 'short', day: 'numeric' })}
                    </p>
                    <p className="text-xs tabular-nums text-foreground">
                        {tooltip.amount > 0 ? <SensitiveValue>{formatMoneyWhole(tooltip.amount, currency)}</SensitiveValue> : '—'}
                    </p>
                </div>
            )}

            <div className="mt-4 flex flex-wrap items-center justify-between gap-x-8 gap-y-3">
                {pickedCell && (
                    <p className="flex flex-wrap items-baseline gap-x-4 gap-y-1" aria-live="polite">
                        <span className="text-muted-foreground">
                            {formatDate(localDate(picked), { weekday: 'long', month: 'long', day: 'numeric' })}
                        </span>
                        <span className="text-[1.25rem] font-light tabular-nums">
                            <SensitiveValue>{formatMoneyWhole(pickedCell.amount, currency)}</SensitiveValue>
                        </span>
                        <Link
                            to={transactionsUrl({ year: String(year), day: picked })}
                            onClick={forgetTransactionFilters}
                            className="inline-flex min-h-8 items-center rounded-sm underline decoration-foreground/30 underline-offset-4 hover:decoration-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                            {t('pages.yearlyAnalytics.seeTransactions')}
                        </Link>
                    </p>
                )}
                {/* Legend */}
                <div className="flex items-center gap-1.5 text-[0.75rem] text-muted-foreground">
                    <span>{t('pages.yearlyAnalytics.heatmapLess')}</span>
                    {([0, 1, 2, 3, 4] as const).map((i) => (
                        <span
                            key={i}
                            className="inline-block rounded-[2px]"
                            style={{ width: CELL_SIZE, height: CELL_SIZE, background: expenseColor(i) }}
                        />
                    ))}
                    <span>{t('pages.yearlyAnalytics.heatmapMore')}</span>
                </div>
            </div>
        </div>
    );
}
