import { useRef, useState, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field, FormAlert } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { useUser } from '@/contexts/user-context';
import { getErrorMessage } from '@/lib/api/client';
import { investmentTaxApi } from '@/lib/api/endpoints';
import type { DashboardTranslationKey } from '@/lib/i18n';
import { notify } from '@/lib/notify';
import { cn } from '@/lib/utils';

interface SourcesProps {
  /** A key is stored already, so this replaces it. */
  connected: boolean;
  onDone?: () => void;
  className?: string;
}

function Card({ title, hint, strong, children }: { title: string; hint: string; strong?: boolean; children: ReactNode }) {
  return (
    <section className={cn('flex flex-1 flex-col gap-3 rounded-2xl border p-[1.125rem]', strong ? 'border-foreground/30' : 'border-foreground/15')}>
      <h3 className="text-[0.9375rem] font-medium">{title}</h3>
      <p className="text-sm leading-relaxed text-muted-foreground">{hint}</p>
      {children}
    </section>
  );
}

/** The two ways to give the tax page the purchases made at Trading 212: a key that may read them, or files. */
export function PurchaseSources({ connected, onDone, className }: SourcesProps) {
  const { t, locale } = useUser();
  const queryClient = useQueryClient();
  const fileInput = useRef<HTMLInputElement>(null);
  const [pasting, setPasting] = useState(false);
  const [apiKey, setApiKey] = useState('');
  const [apiSecret, setApiSecret] = useState('');

  const saveKey = useMutation({
    mutationFn: () => investmentTaxApi.replaceKey({ api_key: apiKey.trim(), api_secret: apiSecret.trim() }),
    onSuccess: () => {
      notify.success(t('pages.investmentTax.keySaved'));
      for (const key of ['investments', 'trading212', 'net-worth']) queryClient.invalidateQueries({ queryKey: [key] });
      onDone?.();
    },
  });

  const upload = useMutation({
    mutationFn: (files: File[]) => investmentTaxApi.uploadOrders(files),
    onSuccess: ({ added }) => {
      const category = new Intl.PluralRules(locale).select(added);
      const suffix = category === 'one' ? 'One' : category === 'few' ? 'Few' : 'Many';
      notify.success(added === 0
        ? t('pages.investmentTax.uploadedNothing')
        : t(`pages.investmentTax.uploaded${suffix}` as DashboardTranslationKey, { count: added }));
      queryClient.invalidateQueries({ queryKey: ['investments'] });
      onDone?.();
    },
  });

  return (
    <div className={cn('flex flex-col gap-5', className)}>
      <Card
        strong
        title={t(connected ? 'pages.investmentTax.updateKey' : 'pages.investmentTax.connectKey')}
        hint={t('pages.investmentTax.updateKeyHint')}
      >
        {pasting ? (
          <form
            noValidate
            className="mt-1 space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (apiKey.trim() && apiSecret.trim() && !saveKey.isPending) saveKey.mutate();
            }}
          >
            <Field htmlFor="tax-t212-key" label={t('pages.trading212.apiKeyLabel')}>
              <Input id="tax-t212-key" type="password" autoComplete="off" autoFocus value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
            </Field>
            <Field htmlFor="tax-t212-secret" label={t('pages.trading212.apiSecretLabel')}>
              <Input id="tax-t212-secret" type="password" autoComplete="off" value={apiSecret} onChange={(e) => setApiSecret(e.target.value)} />
            </Field>
            {saveKey.isError && <FormAlert>{getErrorMessage(saveKey.error, t('pages.investmentTax.keyFailed'))}</FormAlert>}
            <Button type="submit" className="h-11 px-[1.125rem]" disabled={!apiKey.trim() || !apiSecret.trim() || saveKey.isPending}>
              {saveKey.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
              {t('pages.investmentTax.saveKey')}
            </Button>
          </form>
        ) : (
          <Button className="h-11 self-start px-[1.125rem]" onClick={() => setPasting(true)}>
            {t('pages.investmentTax.pasteKey')}
          </Button>
        )}
      </Card>

      <Card title={t('pages.investmentTax.uploadTitle')} hint={t('pages.investmentTax.uploadHint')}>
        {upload.isError && <FormAlert>{getErrorMessage(upload.error, t('pages.investmentTax.uploadFailed'))}</FormAlert>}
        <input
          ref={fileInput}
          type="file"
          accept=".csv,text/csv"
          multiple
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            // Cleared so that picking the same file again after an error counts as a change.
            event.target.value = '';
            if (files.length > 0) upload.mutate(files);
          }}
        />
        <Button variant="outline" className="h-11 self-start px-[1.125rem]" disabled={upload.isPending} onClick={() => fileInput.current?.click()}>
          {upload.isPending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Upload aria-hidden="true" />}
          {t('pages.investmentTax.chooseFiles')}
        </Button>
      </Card>
    </div>
  );
}

export function GetPurchasesDialog({ open, onOpenChange, connected }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  connected: boolean;
}) {
  const { t } = useUser();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-5 sm:max-w-[28.75rem]">
        <DialogHeader className="space-y-4">
          <DialogTitle>{t('pages.investmentTax.getPurchases')}</DialogTitle>
          <DialogDescription className="text-[0.9375rem] leading-relaxed">
            {t('pages.investmentTax.getPurchasesHint')}
          </DialogDescription>
        </DialogHeader>
        <PurchaseSources connected={connected} onDone={() => onOpenChange(false)} />
        <p className="-mx-6 border-t border-border px-6 pt-4 text-[0.8125rem] text-muted-foreground sm:-mx-[1.625rem] sm:px-[1.625rem]">
          {t('pages.investmentTax.typedInHint')}
        </p>
      </DialogContent>
    </Dialog>
  );
}
