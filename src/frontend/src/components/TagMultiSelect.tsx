import { useMemo, useState } from 'react';
import type { KeyboardEvent, MouseEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Command as CommandPrimitive } from 'cmdk';
import { Check, Plus, X } from 'lucide-react';

import { Panel, PanelAction, PanelList, pickedClass, rowClass } from '@/components/pickers/parts';
import { TagManager } from '@/components/pickers/TagManager';
import { Button } from '@/components/ui/button';
import { Picker } from '@/components/ui/picker';
import { useUser } from '@/contexts/user-context';
import { tagsApi } from '@/lib/api/endpoints';
import type { Tag } from '@/lib/api/types';
import { notify } from '@/lib/notify';
import { isTouchScreen } from '@/lib/touch';
import { cn } from '@/lib/utils';

/** Keeps focus (and so the on-screen keyboard) on the search input when a row is tapped. */
const keepInputFocus = (e: MouseEvent) => e.preventDefault();
const fold = (text: string) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase();

interface TagMultiSelectProps {
  id?: string;
  tags: Tag[];
  /** Selected existing tag ids. */
  value: number[];
  onChange: (ids: number[]) => void;
  /**
   * Tag names chosen but not created yet. When `onPendingNamesChange` is given, "Create tag"
   * adds the typed name here instead of creating it right away -- for flows (screenshot import)
   * where nothing should be written until the user confirms the whole batch.
   */
  pendingNames?: string[];
  onPendingNamesChange?: (names: string[]) => void;
  /** Short marker shown on pending chips, e.g. "new". */
  pendingLabel?: string;
  placeholder?: string;
  className?: string;
}

/**
 * Searchable multi-select for tags, with "create tag" for names that don't exist yet.
 * Shared by the transaction form and the screenshot import review.
 */
export function TagMultiSelect({
  id,
  tags,
  value,
  onChange,
  pendingNames = [],
  onPendingNamesChange,
  pendingLabel,
  placeholder,
  className,
}: TagMultiSelectProps) {
  const { t } = useUser();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [managing, setManaging] = useState(false);
  /** Set on the way back from managing, so the search takes the focus again. */
  const [returned, setReturned] = useState(false);

  const tagMap = useMemo(() => {
    const map: Record<number, Tag> = {};
    for (const tag of tags) map[tag.tags_id_pk] = tag;
    return map;
  }, [tags]);

  const selectedTags = useMemo(
    () => value.map((tagId) => tagMap[tagId]).filter(Boolean) as Tag[],
    [value, tagMap]
  );

  const sortedTags = useMemo(() => [...tags].sort((a, b) => a.tag_name.localeCompare(b.tag_name)), [tags]);

  const toggle = (tagId: number) => {
    onChange(value.includes(tagId) ? value.filter((v) => v !== tagId) : [...value, tagId]);
  };

  const createTag = (name: string) => {
    // Stay open with an empty search so the next tag can be typed straight away.
    setSearch('');

    // An existing tag (or an already-pending name) under a different case is the same tag.
    const folded = name.toLocaleLowerCase();
    const existing = tags.find((tag) => tag.tag_name.toLocaleLowerCase() === folded);
    if (existing) {
      if (!value.includes(existing.tags_id_pk)) onChange([...value, existing.tags_id_pk]);
      return;
    }

    if (onPendingNamesChange) {
      if (!pendingNames.some((p) => p.toLocaleLowerCase() === folded)) {
        onPendingNamesChange([...pendingNames, name]);
      }
      return;
    }

    tagsApi
      .create({ tag_name: name })
      .then((res) => {
        const newTag = res.data?.[0];
        if (newTag) {
          queryClient.invalidateQueries({ queryKey: ['tags'] });
          onChange([...value, newTag.tags_id_pk]);
        }
      })
      .catch(() => {
        setSearch((current) => current || name);
        notify.error(t('pages.transactions.createTagFailed'));
      });
  };

  const hasSelection = selectedTags.length > 0 || pendingNames.length > 0;

  const query = search.trim();
  const foldedQuery = query.toLocaleLowerCase();
  // Offered whenever the typed name isn't an existing tag yet -- also when it only partly matches
  // one (e.g. "car" while "cardio" exists), which previously left no way to create it.
  const canCreate =
    query !== '' &&
    !tags.some((tag) => tag.tag_name.toLocaleLowerCase() === foldedQuery) &&
    !pendingNames.some((p) => p.toLocaleLowerCase() === foldedQuery);

  const handleKeyDown = (e: KeyboardEvent) => {
    // The return key on a phone keyboard with nothing typed means "done", not "toggle whichever
    // tag happens to be highlighted". Desktop keeps cmdk's Enter-selects-highlighted behaviour.
    if (e.key === 'Enter' && !query && !e.nativeEvent.isComposing && isTouchScreen()) {
      e.preventDefault();
      setOpen(false);
    }
  };

  const needle = fold(query);
  const shownTags = sortedTags.filter((tag) => fold(tag.tag_name).includes(needle));
  const shownPending = pendingNames.filter((name) => fold(name).includes(needle));
  // Tags can't be managed while new ones are still only names: a deleted one could stay picked
  // on another row of the batch.
  const canManage = !onPendingNamesChange;

  const row = (key: string, name: string, ticked: boolean, onSelect: () => void) => (
    <CommandPrimitive.Item
      key={key}
      value={key}
      aria-checked={ticked}
      onMouseDown={keepInputFocus}
      onSelect={() => {
        onSelect();
        setSearch('');
      }}
      className={cn(rowClass, 'min-h-12 px-3', ticked && pickedClass)}
    >
      <span className="min-w-0 flex-1 break-words leading-snug">{name}</span>
      <Check className={cn('h-4 w-4 shrink-0 text-primary', !ticked && 'opacity-0')} aria-hidden="true" />
    </CommandPrimitive.Item>
  );

  // Selected tags are chips *next to* the combobox button, not children of it: a remove
  // button nested inside another button is invalid HTML and unreachable by keyboard.
  const chipClass =
    'inline-flex max-w-full items-center gap-0.5 rounded-full bg-foreground/[0.08] py-0.5 pl-2.5 pr-1 text-xs text-foreground';
  const removeClass = cn(
    'relative inline-flex h-5 w-5 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
    // Invisible 36px hit area around the 20px button on touch screens.
    "[@media(pointer:coarse)]:after:absolute [@media(pointer:coarse)]:after:-inset-2 [@media(pointer:coarse)]:after:content-['']",
  );

  const change = (next: boolean) => {
    setOpen(next);
    setSearch('');
    setManaging(false);
    setReturned(false);
  };

  return (
    <div
      className={cn(
        'flex min-h-[42px] flex-wrap items-center gap-1.5 border-b border-foreground/50 py-1 transition-colors hover:border-foreground/70 dark:border-foreground/40 focus-within:border-primary focus-within:shadow-[0_1px_0_0_hsl(var(--primary))]',
        className,
      )}
    >
      {selectedTags.map((tag) => (
        <span key={tag.tags_id_pk} className={chipClass}>
          <span className="truncate">{tag.tag_name}</span>
          <button
            type="button"
            aria-label={t('pages.transactions.removeTag', { name: tag.tag_name })}
            className={removeClass}
            onClick={() => onChange(value.filter((v) => v !== tag.tags_id_pk))}
          >
            <X aria-hidden="true" className="h-3 w-3" />
          </button>
        </span>
      ))}
      {pendingNames.map((name) => (
        <span key={`pending-${name}`} className={cn(chipClass, 'border border-dashed border-primary/60 bg-transparent')}>
          <span className="truncate">{name}</span>
          {pendingLabel && <span className="text-[10px] text-primary">{pendingLabel}</span>}
          <button
            type="button"
            aria-label={t('pages.transactions.removeTag', { name })}
            className={removeClass}
            onClick={() => onPendingNamesChange?.(pendingNames.filter((p) => p !== name))}
          >
            <X aria-hidden="true" className="h-3 w-3" />
          </button>
        </span>
      ))}
      <Picker
        open={open}
        onOpenChange={change}
        title={t('pages.transactions.tags')}
        trigger={
          <button
            id={id}
            type="button"
            className="flex h-8 min-w-[6rem] flex-1 items-center gap-1 rounded-sm text-left text-base text-muted-foreground transition-colors hover:text-foreground dark:text-muted-foreground/80 focus-visible:outline-none md:text-[15px]"
          >
            {hasSelection ? (
              <>
                <Plus aria-hidden="true" className="h-3.5 w-3.5" />
                <span>{t('pages.transactions.addTag')}</span>
              </>
            ) : (
              <span>{placeholder ?? t('pages.transactions.addTags')}</span>
            )}
          </button>
        }
      >
        {managing ? (
          <TagManager
            tags={sortedTags}
            onBack={() => {
              setManaging(false);
              setReturned(true);
            }}
            onDeleted={(tagId) => onChange(value.filter((v) => v !== tagId))}
          />
        ) : (
          <Panel
            label={t('pages.transactions.tags')}
            search={{ value: search, onChange: setSearch, placeholder: t('pages.transactions.searchOrCreateTag') }}
            refocus={returned}
            onKeyDown={handleKeyDown}
          >
            <PanelList className="h-[18rem] shrink">
              {shownTags.length === 0 && shownPending.length === 0 && (
                <p className="px-3 py-3 text-sm text-muted-foreground">
                  {t(query ? 'pages.transactions.pickerNothing' : 'pages.transactions.noTagsYet')}
                </p>
              )}
              {shownTags.map((tag) =>
                row(String(tag.tags_id_pk), tag.tag_name, value.includes(tag.tags_id_pk), () => toggle(tag.tags_id_pk)),
              )}
              {shownPending.map((name) =>
                row(`pending-${name}`, name, true, () => onPendingNamesChange?.(pendingNames.filter((p) => p !== name))),
              )}
            </PanelList>
            {canCreate && (
              <PanelAction value="create-tag" icon={<Plus className="h-[1.125rem] w-[1.125rem] shrink-0" aria-hidden="true" />} onSelect={() => createTag(query)}>
                {t('pages.transactions.pickerCreateNamed', { name: query })}
              </PanelAction>
            )}
            <div className="flex shrink-0 items-center justify-between gap-3 border-t border-border pt-2">
              {canManage ? (
                <PanelAction value="manage-tags" onSelect={() => setManaging(true)}>
                  {t('pages.transactions.manageTags')}
                </PanelAction>
              ) : (
                <span />
              )}
              {/* Enter is the list's key; keep it off the list so it presses this button. */}
              <Button type="button" onClick={() => change(false)} onKeyDown={(e) => e.stopPropagation()} className="h-11 rounded-full px-6">
                {t('pages.transactions.pickerDone')}
              </Button>
            </div>
          </Panel>
        )}
      </Picker>
    </div>
  );
}
