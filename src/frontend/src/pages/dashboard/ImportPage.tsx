import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, FileSpreadsheet, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { YourImportsLink } from '@/components/import/ImportNav';
import { AI_IMPORT_PATH, SCREENSHOT_IMPORT_PATH, STATEMENT_IMPORT_PATH } from '@/components/layout/nav-config';
import { useFeatureFlag } from '@/hooks/use-feature-flag';
import { useUser } from '@/contexts/user-context';
import { importsApi } from '@/lib/api/endpoints';

/**
 * /dashboard/import: one entry point for importing, open to everyone. The AI path is the
 * recommended one; doing it yourself stays for people without an AI app. Screenshot import is
 * offered only to users with its feature flag (it costs a model call per screenshot).
 */
export default function ImportPage() {
  const { t } = useUser();
  const { enabled: screenshotEnabled } = useFeatureFlag('screenshot_import');
  const { data: imports } = useQuery({
    queryKey: ['imports'],
    queryFn: async () => (await importsApi.list()).data ?? [],
  });

  const points = (key: 'pages.imports.aiPoints' | 'pages.imports.manualPoints') => t(key).split('|');

  return (
    <div>
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <div>
          <h1 className="text-2xl font-medium tracking-tight text-foreground sm:text-[1.625rem]">{t('pages.imports.title')}</h1>
          <p className="mt-1 max-w-[65ch] text-[0.8125rem] text-muted-foreground">{t('pages.imports.description')}</p>
        </div>
        <YourImportsLink count={imports?.length} />
      </header>

      <div className="mt-8 grid gap-5 lg:grid-cols-2">
        <section
          aria-labelledby="import-ai"
          className="flex flex-col gap-5 rounded-2xl border border-primary bg-primary/[0.04] p-6 sm:p-7"
        >
          <div className="flex items-center justify-between">
            <Sparkles className="h-7 w-7 text-primary" strokeWidth={1.6} aria-hidden="true" />
            <span className="rounded-full bg-primary px-2.5 py-1 text-xs font-semibold text-primary-foreground">
              {t('pages.imports.recommended')}
            </span>
          </div>
          <div>
            <h2 id="import-ai" className="text-xl font-medium tracking-[-0.01em]">{t('pages.imports.aiTitle')}</h2>
            <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{t('pages.imports.aiDescription')}</p>
          </div>
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {points('pages.imports.aiPoints').map((point) => <li key={point}>{point}</li>)}
          </ul>
          <p className="text-[0.8125rem] text-muted-foreground">{t('pages.imports.aiNeeds')}</p>
          <Button asChild className="mt-auto h-10 self-start px-5">
            <Link to={AI_IMPORT_PATH}>{t('pages.imports.aiButton')}</Link>
          </Button>
        </section>

        <section aria-labelledby="import-manual" className="flex flex-col gap-5 rounded-2xl border border-border p-6 sm:p-7">
          <FileSpreadsheet className="h-7 w-7 text-muted-foreground" strokeWidth={1.6} aria-hidden="true" />
          <div>
            <h2 id="import-manual" className="text-xl font-medium tracking-[-0.01em]">{t('pages.imports.manualTitle')}</h2>
            <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{t('pages.imports.manualDescription')}</p>
          </div>
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {points('pages.imports.manualPoints').map((point) => <li key={point}>{point}</li>)}
          </ul>
          <Button asChild variant="outline" className="mt-auto h-10 self-start px-5">
            <Link to={STATEMENT_IMPORT_PATH}>{t('pages.imports.manualButton')}</Link>
          </Button>
        </section>
      </div>

      {screenshotEnabled && (
        <Link
          to={SCREENSHOT_IMPORT_PATH}
          className="mt-5 flex items-center justify-between gap-4 rounded-2xl border border-border px-6 py-4 transition-colors hover:border-foreground/30"
        >
          <span>
            <span className="block text-[0.9375rem] font-medium">{t('pages.imports.screenshotTitle')}</span>
            <span className="block text-[0.8125rem] text-muted-foreground">{t('pages.imports.screenshotDescription')}</span>
          </span>
          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </Link>
      )}
    </div>
  );
}
