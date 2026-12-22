import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field, FormAlert } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { useUser } from '@/contexts/user-context';
import { trading212Api } from '@/lib/api/endpoints';
import { getErrorMessage } from '@/lib/api/client';
import { notify } from '@/lib/notify';
import { useRefreshInvestments } from './use-investments';

export function ConnectDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useUser();
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-[28.75rem]">
        <DialogHeader>
          <DialogTitle>{t('pages.investments.connectT212')}</DialogTitle>
          <DialogDescription className="pt-1.5">
            {t('pages.investments.connectDescription')}{' '}
            <a
              href="/privacy#trading212"
              target="_blank"
              rel="noreferrer"
              className="text-foreground underline decoration-foreground/30 underline-offset-4"
            >
              {t('pages.investments.privacyLink')}
            </a>
          </DialogDescription>
        </DialogHeader>
        <ConnectForm onClose={onClose} />
      </DialogContent>
    </Dialog>
  );
}

/** Its own component, so the key and secret are forgotten as soon as the dialog closes. */
function ConnectForm({ onClose }: { onClose: () => void }) {
  const { t } = useUser();
  const refresh = useRefreshInvestments();
  const [apiKey, setApiKey] = useState('');
  const [apiSecret, setApiSecret] = useState('');

  const connect = useMutation({
    mutationFn: () => trading212Api.connect({ api_key: apiKey, api_secret: apiSecret }),
    onSuccess: () => {
      notify.success(t('pages.investments.connectSuccess'));
      refresh();
      onClose();
    },
  });

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (apiKey && apiSecret && !connect.isPending) connect.mutate();
      }}
    >
      <div className="space-y-5">
        <Field htmlFor="t212-api-key" label={t('pages.investments.apiKey')}>
          <Input id="t212-api-key" type="password" autoComplete="off" value={apiKey} onChange={(event) => setApiKey(event.target.value)} />
        </Field>
        <Field htmlFor="t212-api-secret" label={t('pages.investments.apiSecret')}>
          <Input
            id="t212-api-secret"
            type="password"
            autoComplete="off"
            value={apiSecret}
            onChange={(event) => setApiSecret(event.target.value)}
          />
        </Field>
        {connect.error && <FormAlert>{getErrorMessage(connect.error, t('pages.investments.connectFailed'))}</FormAlert>}
      </div>
      <DialogFooter className="mt-6">
        <Button type="button" variant="outline" className="h-11 px-[1.125rem]" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" className="h-11 px-[1.125rem]" disabled={!apiKey || !apiSecret || connect.isPending}>
          {connect.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
          {t('pages.investments.connect')}
        </Button>
      </DialogFooter>
    </form>
  );
}
