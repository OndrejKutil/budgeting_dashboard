import { Link, NavLink } from 'react-router-dom';
import { Menu } from 'lucide-react';
import { BrandMark } from '@/components/BrandMark';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useAuth } from '@/contexts/auth-context';
import { UserNav } from '@/components/layout/UserNav';
import { cn } from '@/lib/utils';

const PUBLIC_NAV = [
  { to: '/how-it-works', label: 'How it works' },
  { to: '/ai', label: 'AI assistant' },
  { to: '/faq', label: 'FAQ' },
  { to: '/about', label: 'About' },
] as const;

const pillItem =
  'inline-flex items-center whitespace-nowrap rounded-full px-3.5 py-[0.4375rem] text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const pillItemActive = 'bg-foreground/10 text-foreground shadow-[inset_0_1px_0_hsl(var(--foreground)/0.16)]';

/**
 * The public top bar: brand, a glass pill with the public pages (a menu on smaller screens) and the
 * sign-in actions. `overPicture` lays it over the landing page's first screen, which has the
 * Create account button itself.
 */
export function PublicHeader({ overPicture = false }: { overPicture?: boolean }) {
  const { isAuthenticated } = useAuth();

  return (
    <header
      className={cn(
        'safe-top z-40 pb-3',
        overPicture ? 'absolute inset-x-0 top-0' : 'sticky top-0 bg-gradient-to-b from-background from-60% to-transparent',
      )}
    >
      <div className={cn('grid w-full grid-cols-[1fr_auto] items-center gap-4 px-5 pt-3 md:px-8 lg:grid-cols-[1fr_auto_1fr] lg:pt-5', overPicture && 'lg:px-14')}>
        <Link
          to="/"
          className="flex min-h-11 items-center gap-2.5 justify-self-start whitespace-nowrap rounded-md text-base font-semibold tracking-tight text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <BrandMark className="h-[1.625rem] w-auto" />
          Budgeting Dashboard
        </Link>

        <nav aria-label="Main" className="glass hidden items-center gap-0.5 rounded-full p-[0.3125rem] lg:flex">
          {PUBLIC_NAV.map((item) => (
            <NavLink key={item.to} to={item.to} className={({ isActive }) => cn(pillItem, isActive && pillItemActive)}>
              {item.label}
            </NavLink>
          ))}
        </nav>

        <div className="flex items-center justify-end gap-2 sm:gap-3">
          {isAuthenticated ? (
            <>
              <Link
                to="/dashboard"
                className="inline-flex h-10 items-center whitespace-nowrap rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
              >
                Open dashboard
              </Link>
              <UserNav />
            </>
          ) : (
            <>
              <Link
                to="/auth/login"
                className="inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-3 text-[0.9375rem] font-medium transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Log in
              </Link>
              {!overPicture && (
                <Link
                  to="/auth/register"
                  className="hidden h-10 items-center whitespace-nowrap rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background sm:inline-flex"
                >
                  Create account
                </Link>
              )}
            </>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label="Menu"
              className="-mr-2.5 grid h-11 w-11 place-items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:hidden"
            >
              <Menu className="h-[1.375rem] w-[1.375rem]" aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              {PUBLIC_NAV.map((item) => (
                <DropdownMenuItem key={item.to} asChild className="min-h-11 text-base">
                  <Link to={item.to}>{item.label}</Link>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

    </header>
  );
}
