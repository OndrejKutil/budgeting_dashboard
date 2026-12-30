import { useEffect, useRef, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useUser } from '@/contexts/user-context';
import { cn } from '@/lib/utils';
import { TABS, TAB_LABEL_KEY } from './helpers';
import type { InvestmentView } from './use-investment-view';

/** The tabs as links (each has its own address), with that tab's pickers beside them. */
export function InvestmentTabs({ view, children }: { view: InvestmentView; children?: ReactNode }) {
  const { t } = useUser();
  const nav = useRef<HTMLElement>(null);

  // On phones the row scrolls sideways; the open tab must not start out of sight.
  useEffect(() => {
    const current = nav.current?.querySelector<HTMLElement>('[aria-current]');
    if (nav.current && current) nav.current.scrollLeft = current.offsetLeft - nav.current.offsetLeft - 16;
  }, [view.tab]);

  return (
    <div className="mt-5 flex flex-wrap items-center justify-between gap-x-6 md:border-b md:border-border">
      {/* On phones the row runs to the screen edge, so a cut-off tab shows there is more. */}
      <nav
        ref={nav}
        aria-label={t('pages.investments.tabsLabel')}
        className="-mr-4 flex min-w-0 pr-4 basis-[calc(100%+1rem)] gap-[1.375rem] overflow-x-auto border-b border-border [scrollbar-width:none] md:-mb-px md:mr-0 md:basis-auto md:pr-0 md:border-b-0"
      >
        {TABS.filter((tab) => tab !== 'modeling' || view.marketData).map((tab) => (
          <Link
            key={tab}
            to={view.linkTo(tab)}
            aria-current={view.tab === tab ? 'page' : undefined}
            className={cn(
              'whitespace-nowrap border-b-2 pb-2.5 pt-2 text-[0.9375rem] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
              view.tab === tab ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            {t(TAB_LABEL_KEY[tab])}
          </Link>
        ))}
      </nav>
      {children}
    </div>
  );
}
