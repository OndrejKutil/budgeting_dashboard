import { ArrowLeft, List } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import {
  AI_IMPORT_PATH,
  IMPORT_PATH,
  IMPORTS_HISTORY_PATH,
  PROFILE_PATH,
  SCREENSHOT_IMPORT_PATH,
  STATEMENT_IMPORT_PATH,
} from '@/components/layout/nav-config';
import { useUser } from '@/contexts/user-context';
import type { DashboardTranslationKey } from '@/lib/i18n';

/** Router state the "Your imports" link passes, so that page's back link returns to where the user was. */
interface FromState {
  from?: string;
}

/** Pages "Your imports" can be opened from, with the label of the link back. Anything else goes back to Import. */
const BACK_LABELS: Record<string, DashboardTranslationKey> = {
  [IMPORT_PATH]: 'pages.imports.title',
  [AI_IMPORT_PATH]: 'pages.imports.aiPageTitle',
  [STATEMENT_IMPORT_PATH]: 'pages.statementImport.title',
  [SCREENSHOT_IMPORT_PATH]: 'pages.screenshotImport.title',
  [PROFILE_PATH]: 'nav.profile',
};

/** A small "← label" link above a page title. */
export function BackLink({ to, label }: { to: string; label: string }) {
  return (
    <Link
      to={to}
      className="mb-3 inline-flex items-center gap-1.5 text-[0.8125rem] text-muted-foreground transition-colors hover:text-foreground"
    >
      <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
      {label}
    </Link>
  );
}

/** The back link of "Your imports": to the page that opened it, else to Import. */
export function ImportsBackLink() {
  const { t } = useUser();
  const { state } = useLocation();
  const from = (state as FromState | null)?.from;
  const target = from && from in BACK_LABELS ? from : IMPORT_PATH;
  return <BackLink to={target} label={t(BACK_LABELS[target])} />;
}

/** Pill link to "Your imports" that remembers the current page for the way back. */
export function YourImportsLink({ count }: { count?: number }) {
  const { t } = useUser();
  const { pathname } = useLocation();
  return (
    <Button asChild variant="outline" className="h-10 px-4">
      <Link to={IMPORTS_HISTORY_PATH} state={{ from: pathname } satisfies FromState}>
        <List aria-hidden="true" />
        {count ? t('pages.imports.yourImportsCount', { count }) : t('pages.imports.yourImports')}
      </Link>
    </Button>
  );
}
