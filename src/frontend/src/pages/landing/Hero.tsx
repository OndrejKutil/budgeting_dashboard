import { Link } from 'react-router-dom';
import { useAuth } from '@/contexts/auth-context';
import { cn } from '@/lib/utils';
import { MonthFlow, MonthFlowTall } from './MonthFlow';
import { primaryPill, textLink } from './styles';

/**
 * The first screen. From xl up the flow fills it behind the text; below that it comes under the
 * text. The height stops at the picture's own proportions, so the income bar never moves left
 * into the text on a tall window.
 */
export function Hero() {
  const { isAuthenticated } = useAuth();
  const action = isAuthenticated ? { to: '/dashboard', label: 'Open dashboard' } : { to: '/auth/register', label: 'Create account' };

  return (
    <section
      aria-labelledby="landing-title"
      className="relative flex min-h-[min(100svh,56rem)] flex-col overflow-hidden pt-[calc(6rem+env(safe-area-inset-top,0px))] md:min-h-0 md:pt-32 xl:h-[min(100svh,62.5vw)] xl:min-h-[42rem] xl:justify-center xl:pt-16"
    >
      <MonthFlow className="absolute inset-0 hidden h-full w-full xl:block" />

      <div className="pointer-events-none relative px-5 md:px-8 xl:w-[43vw] xl:pl-14 xl:pr-0 [&_a]:pointer-events-auto">
        <h1
          id="landing-title"
          className="text-balance text-[clamp(2.75rem,12.8vw,4.5rem)] font-bold leading-none tracking-[-0.04em] xl:text-[clamp(4rem,5.4vw,7rem)]"
        >
          See where your money goes
        </h1>
        <p className="mt-4 max-w-[25rem] text-pretty text-[1.125rem] leading-normal text-muted-foreground md:mt-6 md:text-[1.25rem]">
          One picture of the month, from payday to what is left at the end.
        </p>
        <div className="mt-9 hidden flex-wrap items-center gap-x-7 gap-y-3 md:flex">
          <Link to={action.to} className={primaryPill}>{action.label}</Link>
          <Link to="/how-it-works" className={textLink}>See how it works</Link>
        </div>
      </div>

      <div className="relative mt-auto pt-8 md:hidden">
        <MonthFlowTall className="w-full" />
        <Link
          to={action.to}
          className={cn(primaryPill, 'absolute inset-x-5 bottom-8 bg-foreground text-background hover:bg-foreground/90')}
        >
          {action.label}
        </Link>
      </div>
      <MonthFlow className="hidden w-full md:block xl:hidden" />
    </section>
  );
}
