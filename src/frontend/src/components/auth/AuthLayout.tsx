import { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { BrandMark } from '@/components/BrandMark';
import { cn } from '@/lib/utils';
import { MonthFlow } from '@/pages/landing/MonthFlow';

interface AuthLayoutProps {
  children: ReactNode;
  title: string;
  subtitle?: string;
  /** Privacy/Terms links at the bottom. Off where the page already links them in its own copy. */
  showLegalLinks?: boolean;
  /**
   * Desktop only: cap the page at the screen's height instead of letting it grow, so a long
   * child (the consent page's permission list) scrolls inside the page rather than the page.
   */
  fitScreen?: boolean;
}

/**
 * Sign-in, registration and password pages: a narrow column with the brand on top, the title and
 * the form. No card around the form. On a wide screen the column moves left and the month's flow
 * from the landing page fills the rest; not with `fitScreen`, whose text needs the reader alone.
 *
 * The header and footer sit on top of the page rather than in the flow, so the form is
 * centred on the whole screen: in the flow, the footer pushed it ~20px up.
 */
export function AuthLayout({ children, title, subtitle, showLegalLinks = true, fitScreen = false }: AuthLayoutProps) {
  return (
    <div className="app-shell relative min-h-screen bg-background text-foreground">
      {!fitScreen && (
        <MonthFlow decorative className="fixed inset-y-0 right-0 my-auto hidden h-[min(100svh,62.5vw)] w-full xl:block" />
      )}
      <header className={cn('safe-top absolute inset-x-0 top-0 z-10 px-5 pt-3 lg:px-8 lg:pt-5', !fitScreen && 'xl:px-14')}>
        <Link
          to="/"
          className="inline-flex min-h-11 items-center gap-2.5 rounded-md text-base font-semibold tracking-tight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <BrandMark className="h-[1.625rem] w-auto" />
          Budgeting Dashboard
        </Link>
      </header>

      <main
        id="main-content"
        className={cn('relative flex min-h-screen flex-col justify-center px-5 py-24 sm:px-6', !fitScreen && 'xl:pointer-events-none xl:w-[42vw] xl:px-14', fitScreen && 'lg:h-[100svh] lg:min-h-0 lg:py-20')}
      >
        <div className={cn('mx-auto w-full max-w-[25rem]', !fitScreen && 'xl:pointer-events-auto xl:mx-0', fitScreen && 'lg:flex lg:max-h-full lg:flex-col')}>
          <h1 className="text-balance text-[2.5rem] font-bold leading-[1.05] tracking-[-0.035em] lg:text-[3.25rem]">{title}</h1>
          {subtitle && <p className="mt-3 text-[1.0625rem] text-muted-foreground">{subtitle}</p>}
          <div className={cn('mb-[1.875rem]', fitScreen && 'lg:mb-6')} />
          {fitScreen ? <div className="lg:flex lg:min-h-0 lg:flex-auto lg:flex-col">{children}</div> : children}
        </div>
      </main>

      {showLegalLinks && (
        <footer className={cn(
            'absolute inset-x-0 bottom-0 flex flex-wrap justify-center gap-x-5 gap-y-1 px-5 pb-6 text-[0.8125rem] text-muted-foreground',
            !fitScreen && 'xl:justify-start xl:px-14',
          )}>
          <Link to="/privacy" className="rounded-sm hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            Privacy Policy
          </Link>
          <Link to="/terms" className="rounded-sm hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            Terms of Service
          </Link>
        </footer>
      )}
    </div>
  );
}
