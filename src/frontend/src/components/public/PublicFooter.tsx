import { Link } from 'react-router-dom';
import { BrandMark } from '@/components/BrandMark';
import { useAuth } from '@/contexts/auth-context';

export const CONTACT_EMAIL = 'me@ondrejkutil.com';
export const GITHUB_PROFILE = 'https://github.com/OndrejKutil';
export const GITHUB_REPO = 'https://github.com/OndrejKutil/budgeting_dashboard';

const linkClass =
  'inline-flex min-h-11 items-center rounded-sm text-foreground/80 transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

const external = { target: '_blank', rel: 'noreferrer' } as const;

/** Footer of every public page: a closing call to action for signed-out visitors, the links and the legal line. */
export function PublicFooter({ showCta = true }: { showCta?: boolean }) {
  const { isAuthenticated } = useAuth();
  const year = new Date().getFullYear();

  return (
    <footer>
      {showCta && !isAuthenticated && (
        <div className="flex flex-col items-center gap-6 px-5 pb-20 pt-16 text-center lg:gap-[1.875rem] lg:pb-[8.5rem] lg:pt-[4.5rem]">
          <BrandMark className="h-[4.75rem] w-auto lg:h-[6.4375rem]" />
          <p className="text-balance text-[2.875rem] font-bold leading-[1.02] tracking-[-0.04em] md:text-[4.75rem]">Start with this month</p>
          <Link
            to="/auth/register"
            className="inline-flex h-[3.375rem] items-center justify-center rounded-full bg-primary px-[1.875rem] text-[1.0625rem] font-semibold text-primary-foreground transition-colors hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background max-sm:w-full"
          >
            Create account
          </Link>
        </div>
      )}

      <div className="border-t border-border text-[0.9375rem] text-muted-foreground">
        <div className="mx-auto max-w-[90rem] px-5 pb-[calc(1.75rem+env(safe-area-inset-bottom,0px))] pt-4 md:px-8 lg:px-14">
          <nav aria-label="Footer" className="flex flex-wrap gap-x-[1.625rem]">
            <Link to="/changelog" className={linkClass}>What's new</Link>
            <Link to="/privacy" className={linkClass}>Privacy Policy</Link>
            <Link to="/terms" className={linkClass}>Terms of Service</Link>
            <a href={GITHUB_REPO} {...external} className={linkClass}>Source on GitHub</a>
            <a href={`${GITHUB_REPO}/blob/main/LICENSE.md`} {...external} className={linkClass}>MIT licence</a>
            <Link to="/licences" className={linkClass}>Third-party licences</Link>
            <a href={`mailto:${CONTACT_EMAIL}`} className={linkClass}>{CONTACT_EMAIL}</a>
          </nav>
          <div className="mt-1 flex flex-col gap-1 lg:flex-row lg:justify-between lg:gap-8">
            <p>Not a bank or financial adviser. Nothing here is financial advice.</p>
            <p>© {year} Ondřej Kutil · Data on Supabase · hosted on Render</p>
          </div>
        </div>
      </div>
    </footer>
  );
}
