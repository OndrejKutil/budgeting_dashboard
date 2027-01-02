import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Loader2, Plus } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useUser } from '@/contexts/user-context';
import { getErrorMessage } from '@/lib/api/client';
import { tagsApi } from '@/lib/api/endpoints';
import type { Tag } from '@/lib/api/types';
import { notify } from '@/lib/notify';
import { isTouchScreen } from '@/lib/touch';

interface TagManagerProps {
  tags: Tag[];
  onBack: () => void;
  /** So an open form or filter can drop it from its selection. */
  onDeleted: (tagId: number) => void;
}

const headClass =
  'flex min-h-11 shrink-0 items-center gap-2 self-start rounded-sm text-[1.0625rem] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/** Rename, delete and add tags, inside the picker that offered it. */
export function TagManager({ tags, onBack, onDeleted }: TagManagerProps) {
  const { t } = useUser();
  const queryClient = useQueryClient();
  /** The tag being edited, `new` for one being added, or nothing for the list. */
  const [editing, setEditing] = useState<Tag | 'new' | null>(null);
  const [name, setName] = useState('');
  const [asking, setAsking] = useState(false);

  // The counts move with every saved transaction.
  useEffect(() => {
    queryClient.invalidateQueries({ queryKey: ['tags'] });
  }, [queryClient]);

  const uses = (count: number) =>
    t(
      count === 1 ? 'pages.transactions.tagUsesOne' : count > 1 && count < 5 ? 'pages.transactions.tagUsesFew' : 'pages.transactions.tagUsesMany',
      { count },
    );

  const refresh = () =>
    Promise.all(['tags', 'transactions', 'transactions-summary'].map((key) => queryClient.invalidateQueries({ queryKey: [key] })));

  const open = (tag: Tag | 'new') => {
    setEditing(tag);
    setName(tag === 'new' ? '' : tag.tag_name);
    setAsking(false);
  };

  const save = useMutation({
    mutationFn: ({ tag, tagName }: { tag: Tag | 'new'; tagName: string }) =>
      tag === 'new' ? tagsApi.create({ tag_name: tagName }) : tagsApi.update(tag.tags_id_pk, { tag_name: tagName }),
    onSuccess: async () => {
      await refresh();
      setEditing(null);
    },
    onError: (error, { tag }) =>
      notify.error(t('common.error'), {
        description: getErrorMessage(error, t(tag === 'new' ? 'pages.transactions.createTagFailed' : 'pages.transactions.renameTagFailed')),
      }),
  });

  const remove = useMutation({
    mutationFn: (tag: Tag) => tagsApi.delete(tag.tags_id_pk),
    onSuccess: async (_, tag) => {
      onDeleted(tag.tags_id_pk);
      await refresh();
      setEditing(null);
    },
    onError: (error) => notify.error(t('common.error'), { description: getErrorMessage(error, t('pages.transactions.deleteTagFailed')) }),
  });

  const submit = () => {
    const tagName = name.trim();
    if (!editing || !tagName || save.isPending) return;
    const folded = tagName.toLocaleLowerCase();
    const clash = tags.some((tag) => tag !== editing && tag.tag_name.toLocaleLowerCase() === folded && (editing === 'new' || tag.tags_id_pk !== editing.tags_id_pk));
    if (clash) {
      notify.error(t('pages.transactions.tagExists'));
      return;
    }
    save.mutate({ tag: editing, tagName });
  };

  return (
    <div
      className="flex max-h-[min(32rem,var(--radix-popover-content-available-height,75vh))] flex-col gap-3 overflow-y-auto p-4"
      onWheel={(event) => event.stopPropagation()}
      onTouchMove={(event) => event.stopPropagation()}
    >
      {editing === null ? (
        <>
          <button type="button" autoFocus onClick={onBack} className={headClass}>
            <ChevronLeft className="h-[1.125rem] w-[1.125rem]" aria-hidden="true" />
            {t('pages.transactions.manageTags')}
          </button>
          {tags.length === 0 && <p className="px-2 py-3 text-sm text-muted-foreground">{t('pages.transactions.noTagsYet')}</p>}
          <ul className="min-h-0 shrink overflow-y-auto overscroll-contain">
            {tags.map((tag) => (
              <li key={tag.tags_id_pk} className="border-b border-border last:border-0">
                <button
                  type="button"
                  onClick={() => open(tag)}
                  className="flex min-h-[3.25rem] w-full items-center gap-3 px-1 text-left text-[0.9375rem] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <span className="min-w-0 flex-1 break-words leading-snug">{tag.tag_name}</span>
                  {tag.transaction_count != null && (
                    <span className="whitespace-nowrap text-[0.8125rem] text-muted-foreground">{uses(tag.transaction_count)}</span>
                  )}
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
          <button
            type="button"
            onClick={() => open('new')}
            className="flex min-h-11 shrink-0 items-center gap-2.5 rounded-sm px-1 text-[0.9375rem] text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Plus className="h-[1.125rem] w-[1.125rem]" aria-hidden="true" />
            {t('pages.transactions.newTag')}
          </button>
        </>
      ) : (
        <>
          <button type="button" onClick={() => setEditing(null)} className={headClass}>
            <ChevronLeft className="h-[1.125rem] w-[1.125rem]" aria-hidden="true" />
            {t(editing === 'new' ? 'pages.transactions.newTag' : 'pages.transactions.editTag')}
          </button>
          <label className="grid gap-1 text-[0.8125rem] text-muted-foreground">
            {t('pages.transactions.pickerName')}
            <Input
              value={name}
              // A new tag is there to be typed; on a phone an old one may only be getting deleted.
              autoFocus={editing === 'new' || !isTouchScreen()}
              onChange={(event) => setName(event.target.value)}
              // Not a <form>: its submit would travel up to the form the picker sits in.
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return;
                event.preventDefault();
                submit();
              }}
              className="text-foreground"
            />
          </label>
          <Button type="button" onClick={submit} disabled={!name.trim() || save.isPending} className="h-11 shrink-0">
            {save.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            {t('common.save')}
          </Button>
          {editing !== 'new' && !asking && (
            <Button type="button" variant="ghost" onClick={() => setAsking(true)} className="h-11 shrink-0 text-destructive hover:text-destructive">
              {t('pages.transactions.deleteTag')}
            </Button>
          )}
          {editing !== 'new' && asking && (
            <div role="alert" className="grid shrink-0 gap-3 rounded-2xl bg-destructive/10 p-3.5">
              <p className="text-sm leading-normal">
                {editing.transaction_count != null
                  ? t('pages.transactions.deleteTagConfirm', { name: editing.tag_name, uses: uses(editing.transaction_count) })
                  : t('pages.transactions.deleteTagDescription')}
              </p>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="ghost" autoFocus onClick={() => setAsking(false)}>
                  {t('common.cancel')}
                </Button>
                <Button type="button" variant="destructive" disabled={remove.isPending} onClick={() => remove.mutate(editing)}>
                  {remove.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                  {t('common.delete')}
                </Button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
