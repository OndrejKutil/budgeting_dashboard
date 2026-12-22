import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Check, Share } from 'lucide-react';
import { FigureParts } from '@/components/data/FigureParts';
import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { QueryErrorState } from '@/components/ui/query-error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { useUser } from '@/contexts/user-context';
import { sharedCostsApi } from '@/lib/api/endpoints';
import type { PaymentRequest, SharedBalance } from '@/lib/api/types';
import { notify } from '@/lib/notify';
import { debtParts, debtText, formatIban } from './helpers';
import { PaymentDetailsForm } from './PaymentDetailsForm';
import { canShareImage, qrImage } from './qr-image';
import { QrCode } from './QrCode';

interface Props {
  /** The debt to ask for; null while the dialog is closed. */
  balance: SharedBalance | null;
  onClose: () => void;
}

/** "Request payment": a QR code for the open amount. Asks for the user's account the first time. */
export function RequestPaymentDialog({ balance, onClose }: Props) {
  const { t } = useUser();
  const { data, error, refetch, isFetching } = useQuery({
    queryKey: ['shared-costs', 'request', balance?.person_id, balance?.currency],
    queryFn: () => sharedCostsApi.getPaymentRequest(balance!.person_id, balance!.currency),
    enabled: balance !== null,
  });

  return (
    <Dialog open={balance !== null} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="gap-5 sm:max-w-[28.75rem]">
        {data && !data.payment_details ? (
          <PaymentDetailsForm
            details={null}
            submitLabel={t('pages.sharedCosts.saveAndShow')}
            onCancel={onClose}
            onSaved={() => undefined}
          />
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{t('pages.sharedCosts.requestPayment')}</DialogTitle>
              <DialogDescription className="sr-only">{t('pages.sharedCosts.staysOpen')}</DialogDescription>
            </DialogHeader>
            {data ? (
              <RequestContent request={data} />
            ) : error ? (
              <QueryErrorState
                title={t('pages.sharedCosts.requestFailed')}
                error={error}
                fallback={t('common.unknownError')}
                onRetry={() => refetch()}
                retrying={isFetching}
              />
            ) : (
              <div className="flex flex-col items-center gap-5" aria-busy="true">
                <Skeleton className="h-16 w-40" />
                <Skeleton className="h-[16.5rem] w-[16.5rem] rounded-[1.125rem]" />
                <Skeleton className="h-24 w-full" />
              </div>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-11 items-center justify-between gap-4 border-b border-foreground/[0.12] py-2 text-sm">
      <span className="whitespace-nowrap text-muted-foreground">{label}</span>
      <span className="min-w-0 break-words text-right tabular-nums">{children}</span>
    </div>
  );
}

function RequestContent({ request }: { request: PaymentRequest }) {
  const { t } = useUser();
  const [copied, setCopied] = useState(false);
  const [canShare] = useState(canShareImage);

  const { spayd, payment_message: message } = request;
  const amount = debtText(request.amount, request.currency);
  const account = formatIban(request.payment_details?.iban ?? '');
  const details = [
    t('pages.sharedCosts.detailsAmount', { amount }),
    t('pages.sharedCosts.detailsAccount', { account }),
    ...(message ? [t('pages.sharedCosts.detailsMessage', { message })] : []),
  ].join('\n');

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(details);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      notify.error(t('pages.sharedCosts.copyFailed'));
    }
  };

  const share = async (text: string) => {
    try {
      const file = await qrImage(text, `qr-${request.amount}-${request.currency}.png`);
      await navigator.share({ files: [file], text: details });
    } catch (error) {
      // Closing the share sheet rejects too, and isn't a failure.
      if (!(error instanceof DOMException && error.name === 'AbortError')) {
        notify.error(t('pages.sharedCosts.shareFailed'));
      }
    }
  };
  const shareable = spayd !== null && canShare;

  return (
    <>
      <div className="text-center">
        <div className="text-[2.875rem] font-light leading-[1.1] tracking-[-0.04em] tabular-nums">
          <SensitiveValue><FigureParts parts={debtParts(request.amount, request.currency)} currencyScale="0.48em" /></SensitiveValue>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          {spayd ? t('pages.sharedCosts.scan', { name: request.person_name }) : t('pages.sharedCosts.qrUnavailable')}
        </p>
      </div>
      {spayd && <QrCode text={spayd} label={t('pages.sharedCosts.qrAlt', { amount })} />}
      <div>
        {message && <DetailRow label={t('pages.sharedCosts.message')}>{message}</DetailRow>}
        <DetailRow label={t('pages.sharedCosts.toAccount')}>{account}</DetailRow>
      </div>
      <DialogFooter className="flex-col gap-3.5 sm:flex-col sm:gap-3.5 sm:space-x-0">
        <div className="flex gap-2">
          <Button
            type="button"
            variant={shareable ? 'outline' : 'default'}
            className="h-11 flex-1"
            onClick={() => void copy()}
          >
            {copied && <Check aria-hidden="true" />}
            <span aria-live="polite">{copied ? t('pages.sharedCosts.copied') : t('pages.sharedCosts.copyDetails')}</span>
          </Button>
          {shareable && (
            <Button type="button" className="h-11 flex-1" onClick={() => void share(spayd)}>
              <Share aria-hidden="true" />
              {t('pages.sharedCosts.share')}
            </Button>
          )}
        </div>
        <p className="text-[0.8125rem] leading-normal text-muted-foreground">{t('pages.sharedCosts.staysOpen')}</p>
      </DialogFooter>
    </>
  );
}
