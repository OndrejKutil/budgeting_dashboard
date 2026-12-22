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
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { useUser } from '@/contexts/user-context';
import { investmentsApi } from '@/lib/api/endpoints';
import { getErrorMessage } from '@/lib/api/client';
import { notify } from '@/lib/notify';
import { useRefreshInvestments } from './use-investments';

/** Delete with a confirmation, for a typed-in holding. */
export function DeleteHolding({ id, name, onDeleted }: { id: string; name: string; onDeleted: () => void }) {
  const { t } = useUser();
  const refresh = useRefreshInvestments();
  const remove = useMutation({
    mutationFn: () => investmentsApi.deleteHolding(id),
    onSuccess: () => {
      notify.success(t('pages.investments.deleted'));
      refresh();
      onDeleted();
    },
    onError: (error) => {
      notify.error(t('pages.investments.deleteFailed'), { description: getErrorMessage(error, t('common.unknownError')) });
    },
  });

  return (
    <AlertDialog>
      <AlertDialogTrigger
        type="button"
        disabled={remove.isPending}
        className="rounded-sm py-1 text-[0.875rem] text-muted-foreground hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {t('common.delete')}
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('pages.investments.deleteHoldingTitle', { name })}</AlertDialogTitle>
          <AlertDialogDescription>{t('pages.investments.deleteHoldingDescription')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => remove.mutate()}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
          >
            {t('common.delete')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
