import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { usePrivacyMode } from '@/contexts/privacy-context';
import { useUser } from '@/contexts/user-context';
import { interpolate } from '@/components/data/interpolate';
import { cn } from '@/lib/utils';
import { budgetMoney } from './budget-rows';

interface Props {
    income: number;
    allocated: number;
    /** What really happened this month; null before there is any activity. */
    actual: { income: number; out: number; left: number } | null;
}

/** The month at a glance: planned in, allocated and left to plan, with a bar of how much is spoken for. */
export function BudgetSummary({ income, allocated, actual }: Props) {
    const { currency, t } = useUser();
    const { isPrivacyMode } = usePrivacyMode();
    const left = income - allocated;
    const over = left < -0.005;
    const share = income > 0 ? Math.min(allocated / income, 1) : allocated > 0 ? 1 : 0;

    const money = (value: number) => <SensitiveValue>{budgetMoney(value, currency)}</SensitiveValue>;

    const figure = (label: string, value: number, soFar: React.ReactNode, className?: string, valueClassName?: string) => (
        <div className={cn('flex min-w-0 flex-col gap-1', className)}>
            <dt className="text-[0.8125rem] text-muted-foreground">{label}</dt>
            <dd className={cn('text-xl font-semibold leading-tight tracking-tight tabular-nums sm:text-[1.75rem]', valueClassName)}>
                {money(value)}
            </dd>
            {soFar && <dd className="text-[0.8125rem] tabular-nums text-muted-foreground">{soFar}</dd>}
        </div>
    );
    const soFar = (key: Parameters<typeof t>[0], value: number, className?: string) =>
        actual && interpolate(t(key), { amount: <span className={className}>{money(value)}</span> });

    return (
        <div className="mt-6 max-w-[40rem]" aria-live="polite">
            <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3 sm:gap-x-8">
                {figure(t('pages.budgetMaker.plannedIn'), income, soFar('pages.budgetMaker.soFarIn', actual?.income ?? 0))}
                {figure(t('pages.budgetMaker.allocated'), allocated, soFar('pages.budgetMaker.soFarOut', actual?.out ?? 0))}
                {figure(
                    t(over ? 'pages.budgetMaker.overAllocated' : 'pages.budgetMaker.leftToPlan'),
                    Math.abs(left),
                    soFar('pages.budgetMaker.soFarLeft', actual?.left ?? 0, (actual?.left ?? 0) < -0.005 ? 'text-destructive' : undefined),
                    'max-sm:order-first max-sm:col-span-2',
                    cn('max-sm:text-[2rem]', over ? 'text-destructive' : left > 0.005 ? 'text-primary' : 'text-muted-foreground'),
                )}
            </dl>
            <div className="mt-4 h-1 overflow-hidden rounded-full bg-border" aria-hidden="true">
                {!isPrivacyMode && (
                    <div className={cn('h-full rounded-full', over ? 'bg-destructive' : 'bg-foreground/70')} style={{ width: `${share * 100}%` }} />
                )}
            </div>
        </div>
    );
}
