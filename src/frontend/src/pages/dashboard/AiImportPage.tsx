import { useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Check, Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { BackLink } from '@/components/import/ImportNav';
import { IMPORT_PATH, IMPORTS_HISTORY_PATH } from '@/components/layout/nav-config';
import { useUser } from '@/contexts/user-context';
import { MCP_SERVER_URL } from '@/lib/mcp';
import { notify } from '@/lib/notify';

/** A button that copies `text` and says so for a moment. */
function CopyButton({ text, label, primary = false }: { text: string; label: string; primary?: boolean }) {
  const { t } = useUser();
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      notify.error(t('pages.imports.copyFailed'));
    }
  };

  return (
    <Button type="button" variant={primary ? 'default' : 'outline'} className="h-10 shrink-0 px-4" onClick={() => void copy()}>
      {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      <span aria-live="polite">{copied ? t('pages.imports.copied') : label}</span>
    </Button>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <li className="flex gap-4 rounded-2xl border border-border p-5 sm:p-6">
      <span
        aria-hidden="true"
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-[0.8125rem] font-semibold"
      >
        {n}
      </span>
      <div className="min-w-0 flex-1 space-y-2.5">
        <h2 className="text-base font-medium">{title}</h2>
        {children}
      </div>
    </li>
  );
}

/**
 * /dashboard/import/ai: how to import with an AI app over the MCP server. Not tied to one app:
 * anything that can add a remote MCP connector with OAuth works.
 */
export default function AiImportPage() {
  const { t } = useUser();
  const { pathname } = useLocation();
  const message = t('pages.imports.step2Message');
  const permission = (key: 'pages.imports.allowRead' | 'pages.imports.allowImport' | 'pages.imports.allowCreate') => {
    const [verb, rest] = t(key).split('|');
    return (
      <li key={key}>
        <span className="text-foreground">{verb}</span> {rest}
      </li>
    );
  };

  return (
    <div>
      <header>
        <BackLink to={IMPORT_PATH} label={t('pages.imports.title')} />
        <h1 className="text-2xl font-medium tracking-tight text-foreground sm:text-[1.625rem]">{t('pages.imports.aiPageTitle')}</h1>
        <p className="mt-1 text-[0.8125rem] text-muted-foreground">{t('pages.imports.aiPageDescription')}</p>
      </header>

      <div className="mt-8 grid gap-8 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] lg:items-start">
        <ol className="space-y-4">
          <Step n={1} title={t('pages.imports.step1Title')}>
            <p className="text-sm leading-relaxed text-muted-foreground">{t('pages.imports.step1Description')}</p>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <code className="min-w-0 flex-1 break-all rounded-lg border border-border bg-muted/40 px-3 py-2.5 font-mono text-[0.8125rem]">
                {MCP_SERVER_URL}
              </code>
              <CopyButton text={MCP_SERVER_URL} label={t('pages.imports.copy')} />
            </div>
          </Step>

          <Step n={2} title={t('pages.imports.step2Title')}>
            <p className="text-sm leading-relaxed text-muted-foreground">{t('pages.imports.step2Description')}</p>
            <p className="rounded-xl border border-border bg-muted/40 px-4 py-3 text-sm leading-relaxed">{message}</p>
            <CopyButton text={message} label={t('pages.imports.copyMessage')} primary />
          </Step>

          <Step n={3} title={t('pages.imports.step3Title')}>
            <p className="text-sm leading-relaxed text-muted-foreground">{t('pages.imports.step3Description')}</p>
          </Step>
        </ol>

        <aside className="space-y-3">
          <h2 className="text-base font-medium">{t('pages.imports.allowTitle')}</h2>
          <ul className="list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-muted-foreground">
            {permission('pages.imports.allowRead')}
            {permission('pages.imports.allowImport')}
            {permission('pages.imports.allowCreate')}
          </ul>
          <p className="text-[0.8125rem] leading-relaxed text-muted-foreground">{t('pages.imports.allowNote')}</p>
          <Link
            to={IMPORTS_HISTORY_PATH}
            state={{ from: pathname }}
            className="inline-block pt-2 text-sm text-foreground underline decoration-foreground/30 underline-offset-4 hover:decoration-foreground"
          >
            {t('pages.imports.seeImports')}
          </Link>
        </aside>
      </div>
    </div>
  );
}
