import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field, FormAlert } from '@/components/ui/field';
import { useUser } from '@/contexts/user-context';
import { fieldAria } from '@/hooks/use-form-errors';
import { getErrorMessage } from '@/lib/api/client';
import { merchantsApi, transactionsApi } from '@/lib/api/endpoints';
import { spellingKey } from '@/lib/merchant';
import { notify } from '@/lib/notify';
import { invalidateTransactionData } from '@/lib/query-invalidation';
import { DescriptionField } from '../transactions/DescriptionField';
import { DESCRIPTION_INDEX_KEY } from '../transactions/helpers';
import { MERCHANTS_KEY } from './helpers';

interface RenameMerchantDialogProps {
  name: string;
  open: boolean;
  onClose: () => void;
  /** Called with the name the merchant has now. */
  onRenamed: (name: string) => void;
}

/** Give a merchant another name; the name of another merchant merges the two. */
export function RenameMerchantDialog({ name, open, onClose, onRenamed }: RenameMerchantDialogProps) {
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent
        className="sm:max-w-[28.75rem]"
        onEscapeKeyDown={(event) => {
          // Escape with the list of merchants open closes the list, not the dialog.
          if (document.activeElement?.getAttribute('aria-expanded') === 'true') event.preventDefault();
        }}
      >
        <RenameForm name={name} onClose={onClose} onRenamed={onRenamed} />
      </DialogContent>
    </Dialog>
  );
}

function RenameForm({ name, onClose, onRenamed }: Omit<RenameMerchantDialogProps, 'open'>) {
  const { t } = useUser();
  const queryClient = useQueryClient();
  const [newName, setNewName] = useState(name);
  const [nameError, setNameError] = useState<string>();

  const { data: merchants = [] } = useQuery({ queryKey: MERCHANTS_KEY, queryFn: merchantsApi.getAll });
  const { data: index = [] } = useQuery({
    queryKey: DESCRIPTION_INDEX_KEY,
    queryFn: async () => (await transactionsApi.getDescriptionIndex()).data,
  });
  const others = index.filter((entry) => entry.is_merchant && entry.text !== name);
  const typed = newName.trim();
  const target = merchants.find((m) => m.name !== name && spellingKey(m.name) === spellingKey(typed));

  const rename = useMutation({
    mutationFn: () => merchantsApi.rename(name, typed),
    onSuccess: (result) => {
      notify.success(t(result.merged ? 'pages.merchants.mergedInto' : 'pages.merchants.renamed', { name: result.name }));
      onRenamed(result.name);
      // The page of the old name is being left; refetching it would only answer "not found".
      queryClient.removeQueries({ queryKey: [...MERCHANTS_KEY, 'detail', name] });
      invalidateTransactionData(queryClient);
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (rename.isPending) return;
    if (!typed) setNameError(t('pages.merchants.nameRequired'));
    else if (typed === name) onClose();
    else rename.mutate();
  };

  return (
    <form noValidate onSubmit={submit}>
      <DialogHeader>
        <DialogTitle>{t('pages.merchants.renameOrMerge')}</DialogTitle>
        <DialogDescription className="pt-2 leading-relaxed">{t('pages.merchants.renameDescription', { name })}</DialogDescription>
      </DialogHeader>
      <div className="mt-6 space-y-4">
        <FormAlert>{rename.error && getErrorMessage(rename.error, t('pages.merchants.renameFailed'))}</FormAlert>
        <Field
          htmlFor="merchant-name"
          label={t('pages.merchants.newName')}
          error={nameError}
          hint={target && t('pages.merchants.mergeHint', { name: target.name })}
        >
          <DescriptionField
            id="merchant-name"
            value={newName}
            onChange={(value) => {
              setNewName(value);
              setNameError(undefined);
            }}
            index={others}
            maxLength={200}
            {...fieldAria('merchant-name', nameError)}
          />
        </Field>
      </div>
      <DialogFooter className="mt-6 flex-row justify-end sm:gap-2 sm:space-x-0">
        <Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button>
        <Button type="submit" disabled={rename.isPending}>
          {rename.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          {t(target ? 'pages.merchants.merge' : 'pages.merchants.rename')}
        </Button>
      </DialogFooter>
    </form>
  );
}
