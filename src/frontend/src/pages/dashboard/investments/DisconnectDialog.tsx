import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { useUser } from '@/contexts/user-context';
import { trading212Api } from '@/lib/api/endpoints';
import { getErrorMessage } from '@/lib/api/client';
import { notify } from '@/lib/notify';
import { useRefreshInvestments } from './use-investments';

export function DisconnectDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useUser();
  const refresh = useRefreshInvestments();
  const [deleteHistory, setDeleteHistory] = useState(false);

  const disconnect = useMutation({
    mutationFn: () => trading212Api.disconnect(deleteHistory),
    onSuccess: () => {
      notify.success(t('pages.investments.disconnected'));
      refresh();
    },
    onError: (error) => {
      notify.error(t('pages.investments.disconnectFailed'), { description: getErrorMessage(error, t('common.unknownError')) });
    },
  });

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setDeleteHistory(false);
        onOpenChange(next);
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('pages.investments.disconnectTitle')}</AlertDialogTitle>
          <AlertDialogDescription>{t('pages.investments.disconnectDescription')}</AlertDialogDescription>
        </AlertDialogHeader>
        <div className="flex items-start gap-2.5 py-2">
          <Checkbox
            id="invest-delete-history"
            checked={deleteHistory}
            onCheckedChange={(checked) => setDeleteHistory(checked === true)}
            className="mt-0.5"
          />
          <Label htmlFor="invest-delete-history" className="text-sm font-normal leading-snug">
            {t('pages.investments.deleteHistory')}
          </Label>
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => disconnect.mutate()}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
          >
            {t('pages.investments.disconnect')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
