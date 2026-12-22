import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { useUser } from '@/contexts/user-context';

/** Heading over a strong hairline, with the number of rows and, on wider screens, their total. */
export function SectionHeading({ title, count, total }: { title: string; count: number; total?: string }) {
  const { t, formatNumber } = useUser();
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-foreground/30 pb-2.5">
      <h2 className="text-[1.125rem] font-medium tracking-[-0.01em]">
        {title}
        <span className="ml-2.5 text-[0.8125rem] font-normal text-muted-foreground tabular-nums">{formatNumber(count)}</span>
      </h2>
      {total && (
        <span className="hidden whitespace-nowrap text-[1.1875rem] tabular-nums sm:inline">
          <span className="sr-only">{t('statement.total')}: </span>
          <SensitiveValue>{total}</SensitiveValue>
        </span>
      )}
    </div>
  );
}
