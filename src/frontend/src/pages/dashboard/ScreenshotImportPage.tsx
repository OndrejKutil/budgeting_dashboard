import { useCallback, useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Textarea } from '@/components/ui/textarea';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/ui/empty-state';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  ScanLine,
  Upload,
  Loader2,
  X,
  AlertCircle,
  ClipboardPaste,
  ShieldCheck,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { notify } from '@/lib/notify';
import { ApiError, getErrorMessage } from '@/lib/api/client';
import { screenshotImportApi, accountsApi, categoriesApi, fundsApi, tagsApi } from '@/lib/api/endpoints';
import type { NoTransactionsReason } from '@/lib/api/types';
import { useFeatureFlag } from '@/hooks/use-feature-flag';
import { useUser } from '@/contexts/user-context';
import { invalidateTransactionData } from '@/lib/query-invalidation';
import { BackLink, YourImportsLink } from '@/components/import/ImportNav';
import { IMPORT_PATH } from '@/components/layout/nav-config';
import { ApplyToAll } from './screenshot-import/ApplyToAll';
import { DraftRow } from './screenshot-import/DraftRow';
import {
  KEEP,
  NO_FUND,
  TagCreateError,
  buildImportPayload,
  createPendingTags,
  draftIsReadyToImport,
  draftNeedsReview,
  tagKey,
  toEditableDraft,
  type BulkEdit,
  type EditableDraft,
} from './screenshot-import/draft';

const FEATURE_KEY = 'screenshot_import';

// Mirrors MAX_UPLOAD_BYTES in the backend router, so an oversized file is rejected before it
// spends the user's bandwidth.
const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;

// Mirrors MAX_INSTRUCTIONS_CHARS in the backend router.
const MAX_INSTRUCTIONS_CHARS = 1000;

export default function ScreenshotImportPage() {
  const { t } = useUser();
  const { enabled, isLoading: flagLoading } = useFeatureFlag(FEATURE_KEY);
  const queryClient = useQueryClient();

  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  // A rejected file is reported at the dropzone it was dropped on, not in a toast.
  const [fileError, setFileError] = useState<string | null>(null);
  const [extracted, setExtracted] = useState(false);
  const [drafts, setDrafts] = useState<EditableDraft[]>([]);
  const [inferenceModel, setInferenceModel] = useState<string | null>(null);
  const [emptyReason, setEmptyReason] = useState<NoTransactionsReason | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [instructions, setInstructions] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Instructions belong to one screenshot: once they've been used for an extraction, the next
  // screenshot starts with an empty box. Text typed before the first extraction is kept.
  const instructionsUsedRef = useRef(false);

  const { data: accounts = [] } = useQuery({
    queryKey: ['accounts'],
    queryFn: async () => (await accountsApi.getAll()).data || [],
    enabled,
  });
  const { data: categories = [] } = useQuery({
    queryKey: ['categories'],
    queryFn: async () => (await categoriesApi.getAll()).data || [],
    enabled,
  });
  const { data: funds = [] } = useQuery({
    queryKey: ['funds'],
    queryFn: async () => (await fundsApi.getAll()).data || [],
    enabled,
  });
  const { data: tags = [] } = useQuery({
    queryKey: ['tags'],
    queryFn: async () => (await tagsApi.getAll()).data || [],
    enabled,
  });
  const activeFunds = funds
    .filter((f) => f.fund_is_active !== false)
    .sort((a, b) => a.fund_name.localeCompare(b.fund_name));

  // Object URLs leak until revoked; tie each one's lifetime to the file it previews.
  useEffect(() => {
    if (!file) {
      setPreviewUrl(null);
      return;
    }

    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const resetResults = () => {
    setExtracted(false);
    setDrafts([]);
    setInferenceModel(null);
    setEmptyReason(null);
    setErrorMessage(null);
  };

  const acceptFile = useCallback(
    (candidate: File | null | undefined) => {
      if (!candidate) return;

      if (!candidate.type.startsWith('image/')) {
        setFileError(t('pages.screenshotImport.notAnImage'));
        return;
      }

      if (candidate.size > MAX_UPLOAD_BYTES) {
        setFileError(t('pages.screenshotImport.tooLarge'));
        return;
      }

      setFileError(null);

      setFile(candidate);
      resetResults();
      if (instructionsUsedRef.current) {
        setInstructions('');
        instructionsUsedRef.current = false;
      }
    },
    [t]
  );

  // Paste is the shortest path on desktop: Win+Shift+S then Ctrl+V, no file ever hits the disk.
  useEffect(() => {
    if (!enabled) return;

    const onPaste = (event: ClipboardEvent) => {
      const pastedFile = Array.from(event.clipboardData?.files ?? []).find((f) =>
        f.type.startsWith('image/')
      );
      if (pastedFile) {
        event.preventDefault();
        acceptFile(pastedFile);
      }
    };

    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [enabled, acceptFile]);

  const extractMutation = useMutation({
    mutationFn: screenshotImportApi.extract,
    onSuccess: (body) => {
      instructionsUsedRef.current = true;
      setExtracted(true);
      setDrafts((body.data?.drafts ?? []).map(toEditableDraft));
      setInferenceModel(body.data?.inference_model ?? null);
      setEmptyReason(body.data?.reason ?? null);
      setErrorMessage(null);
      notify.success(t('pages.screenshotImport.extracted'));
    },
    onError: (err) => {
      // A 429 here is the inference provider's per-minute limit, not ours, and it clears on its
      // own -- so it gets translated copy telling the user to retry the same image. Everything
      // else falls through to the backend's `detail`, which is English-only by design.
      const message =
        err instanceof ApiError && err.status === 429
          ? t('pages.screenshotImport.rateLimited')
          : getErrorMessage(err, t('pages.screenshotImport.extractFailed'));
      setExtracted(false);
      setDrafts([]);
      setInferenceModel(null);
      setEmptyReason(null);
      setErrorMessage(message);
      notify.error(t('common.error'), { description: message });
    },
  });

  const importMutation = useMutation({
    mutationFn: async (toImport: EditableDraft[]) => {
      const hasPendingTags = toImport.some((d) => d.new_tag_names.length > 0);
      const newTagIds = hasPendingTags ? await createPendingTags(toImport, tags) : new Map<string, number>();
      if (hasPendingTags) queryClient.invalidateQueries({ queryKey: ['tags'] });
      return screenshotImportApi.import(buildImportPayload(toImport, newTagIds));
    },
    onSuccess: (body) => {
      invalidateTransactionData(queryClient);
      notify.success(t('pages.screenshotImport.importSuccess', { count: body.data?.length ?? drafts.length }));
      clearSelection();
    },
    onError: (err) => {
      const message =
        err instanceof TagCreateError
          ? t('pages.screenshotImport.createTagFailed', { name: err.tagName })
          : getErrorMessage(err, t('pages.screenshotImport.importFailed'));
      notify.error(t('common.error'), { description: message });
    },
  });

  const clearSelection = () => {
    setFile(null);
    resetResults();
    setInstructions('');
    instructionsUsedRef.current = false;
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const updateDraft = (index: number, patch: Partial<EditableDraft>) => {
    setDrafts((prev) =>
      prev.map((draft, i) => {
        if (i !== index) return draft;
        // Once the user touches a field, its old provenance no longer describes the current
        // value -- clear it so the "needs input" / "defaulted" markers go away immediately.
        const field_sources = { ...draft.field_sources };
        for (const field of Object.keys(patch)) {
          delete field_sources[field];
        }
        return { ...draft, ...patch, field_sources };
      })
    );
  };

  const removeDraft = (index: number) => {
    setDrafts((prev) => prev.filter((_, i) => i !== index));
  };

  const applyBulk = (bulk: BulkEdit) => {
    setDrafts((prev) =>
      prev.map((draft) => {
        const next: EditableDraft = { ...draft, field_sources: { ...draft.field_sources } };
        if (bulk.account_id_fk !== KEEP) {
          next.account_id_fk = bulk.account_id_fk;
          delete next.field_sources.account_id_fk;
        }
        if (bulk.category_id_fk !== KEEP) {
          next.category_id_fk = bulk.category_id_fk;
          delete next.field_sources.category_id_fk;
        }
        if (bulk.savings_fund_id_fk !== KEEP) {
          next.savings_fund_id_fk = bulk.savings_fund_id_fk === NO_FUND ? '' : bulk.savings_fund_id_fk;
        }
        next.tags = [...new Set([...draft.tags, ...bulk.tags])];
        const pendingKeys = new Set(draft.new_tag_names.map(tagKey));
        next.new_tag_names = [
          ...draft.new_tag_names,
          ...bulk.new_tag_names.filter((name) => !pendingKeys.has(tagKey(name))),
        ];
        return next;
      })
    );
    notify.success(t('pages.screenshotImport.applyToAllDone', { count: drafts.length }));
  };

  const title = (
    <h1 className="text-2xl font-medium tracking-tight text-foreground sm:text-[1.625rem]">
      {t('pages.screenshotImport.title')}
    </h1>
  );

  if (flagLoading) {
    return (
      <div aria-busy="true">
        {title}
        <Skeleton className="mt-10 h-64 w-full" />
      </div>
    );
  }

  if (!enabled) {
    return (
      <div>
        {title}
        <EmptyState
          icon={<ScanLine className="h-8 w-8 text-muted-foreground" />}
          title={t('pages.screenshotImport.notEnabledTitle')}
          description={t('pages.screenshotImport.notEnabledDescription')}
        />
      </div>
    );
  }

  const needsReviewCount = drafts.filter(draftNeedsReview).length;
  const allReadyToImport = drafts.length > 0 && drafts.every(draftIsReadyToImport);
  const sectionHeading = 'text-[1.125rem] font-medium tracking-[-0.01em]';

  return (
    <div>
      <header>
        <BackLink to={IMPORT_PATH} label={t('pages.imports.title')} />
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          {title}
          <YourImportsLink />
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
          <p className="max-w-[65ch] text-[0.8125rem] text-muted-foreground">{t('pages.screenshotImport.description')}</p>
          {/* Data-handling disclosure, one click away: what leaves the app before the user uploads
              anything. Links open in a new tab so a chosen screenshot and typed instructions aren't lost. */}
          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                className="inline-flex items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
              >
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                {t('pages.screenshotImport.dataNoticeButton')}
              </button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-[min(22rem,calc(100vw-2rem))] text-[0.8125rem] leading-relaxed text-muted-foreground">
              <p>{t('pages.screenshotImport.dataNotice')}</p>
              <p className="mt-2">
                <a href="/privacy#screenshot-import" target="_blank" rel="noreferrer" className="text-foreground underline decoration-foreground/30 underline-offset-4">
                  {t('pages.screenshotImport.dataNoticeLink')}
                </a>
                {' · '}
                <a href="https://console.groq.com/docs/your-data" target="_blank" rel="noreferrer" className="text-foreground underline decoration-foreground/30 underline-offset-4">
                  {t('pages.screenshotImport.providerPolicyLink')}
                </a>
              </p>
            </PopoverContent>
          </Popover>
        </div>
      </header>

      {/* Upload: the screenshot on the left, instructions and the extract action on the right. */}
      <section aria-label={t('pages.screenshotImport.dropTitle')} className="mt-8 grid gap-x-10 gap-y-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            acceptFile(e.dataTransfer.files?.[0]);
          }}
          className={cn(
            'flex min-h-[16rem] flex-col items-center justify-center rounded-xl border border-dashed p-6 text-center transition-colors',
            isDragging ? 'border-primary bg-primary/5' : fileError ? 'border-destructive' : 'border-foreground/20',
          )}
        >
          {previewUrl ? (
            <div className="w-full space-y-3">
              <div className="relative mx-auto max-w-sm">
                <img
                  src={previewUrl}
                  alt={t('pages.screenshotImport.previewAlt')}
                  className="max-h-72 w-full rounded-lg object-contain"
                />
                <Button
                  type="button"
                  size="icon"
                  variant="secondary"
                  onClick={clearSelection}
                  className="absolute right-2 top-2 h-8 w-8"
                  aria-label={t('pages.screenshotImport.clear')}
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>
              <p className="truncate text-[0.8125rem] text-muted-foreground">
                {file?.name} · {Math.round((file?.size ?? 0) / 1024)} kB
              </p>
            </div>
          ) : (
            <>
              <p className="text-[1.0625rem]">{t('pages.screenshotImport.dropTitle')}</p>
              <p className="mt-1.5 max-w-sm text-[0.8125rem] text-muted-foreground">{t('pages.screenshotImport.dropDescription')}</p>
              <p className="mt-3 flex items-center gap-1.5 text-[0.8125rem] text-muted-foreground">
                <ClipboardPaste className="h-3.5 w-3.5" aria-hidden="true" />
                {t('pages.screenshotImport.pasteHint')}
              </p>
            </>
          )}

          {fileError && (
            <p role="alert" className="mt-4 flex items-center gap-1.5 text-sm text-destructive">
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              {fileError}
            </p>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => acceptFile(e.target.files?.[0])}
          />
          <Button type="button" variant="outline" className="mt-5 h-10 px-4" onClick={() => fileInputRef.current?.click()}>
            <Upload aria-hidden="true" />
            {file ? t('pages.screenshotImport.replace') : t('pages.screenshotImport.choose')}
          </Button>
        </div>

        <div className="flex min-w-0 flex-col">
          <Field
            htmlFor="screenshot-instructions"
            label={t('pages.screenshotImport.instructionsLabel')}
            labelAction={
              <span className="text-xs tabular-nums text-muted-foreground">
                {instructions.length}/{MAX_INSTRUCTIONS_CHARS}
              </span>
            }
            hint={t('pages.screenshotImport.instructionsHint')}
          >
            <Textarea
              id="screenshot-instructions"
              value={instructions}
              maxLength={MAX_INSTRUCTIONS_CHARS}
              rows={4}
              onChange={(e) => setInstructions(e.target.value)}
              placeholder={t('pages.screenshotImport.instructionsPlaceholder')}
              className="resize-y"
            />
          </Field>
          <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2">
            <Button
              type="button"
              className="h-11 px-5"
              disabled={!file || extractMutation.isPending}
              onClick={() => file && extractMutation.mutate({ file, instructions })}
            >
              {extractMutation.isPending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <ScanLine aria-hidden="true" />}
              {t('pages.screenshotImport.extract')}
            </Button>
            {inferenceModel && (
              <span className="font-mono text-xs text-muted-foreground/70">
                {t('pages.screenshotImport.inferenceModelLabel')}: {inferenceModel}
              </span>
            )}
          </div>
          {errorMessage && (
            <p role="alert" className="mt-4 flex items-start gap-2 text-sm text-destructive">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              {errorMessage}
            </p>
          )}
        </div>
      </section>

      {extracted && (
        <section aria-labelledby="screenshot-review" className="mt-14">
          <div className="border-b border-foreground/30 pb-3">
            <h2 id="screenshot-review" className={sectionHeading}>{t('pages.screenshotImport.reviewTitle')}</h2>
            <p className="mt-0.5 text-[0.8125rem] text-muted-foreground">
              {t('pages.screenshotImport.reviewSubtitle', { count: drafts.length, needsReview: needsReviewCount })}
            </p>
          </div>

          {drafts.length === 0 ? (
            <EmptyState
              icon={<ScanLine className="h-8 w-8 text-muted-foreground" />}
              title={t('pages.screenshotImport.noTransactionsFound')}
              description={t(
                emptyReason
                  ? `pages.screenshotImport.reason.${emptyReason}`
                  : 'pages.screenshotImport.reason.generic'
              )}
            />
          ) : (
            <>
              {drafts.length > 1 && (
                <ApplyToAll accounts={accounts} categories={categories} funds={activeFunds} tags={tags} onApply={applyBulk} />
              )}

              <ol>
                {drafts.map((draft, i) => (
                  <DraftRow
                    key={i}
                    index={i}
                    draft={draft}
                    accounts={accounts}
                    categories={categories}
                    funds={activeFunds}
                    tags={tags}
                    onChange={(patch) => updateDraft(i, patch)}
                    onRemove={() => removeDraft(i)}
                  />
                ))}
              </ol>
            </>
          )}

          <div className="mt-6 flex flex-wrap items-center justify-end gap-3">
            {drafts.length > 0 && !allReadyToImport && (
              <p className="mr-auto flex items-center gap-1.5 text-[0.8125rem] text-muted-foreground">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {t('pages.screenshotImport.importHint')}
              </p>
            )}
            <Button type="button" variant="outline" onClick={clearSelection} disabled={importMutation.isPending} className="h-11 px-4">
              {t('common.cancel')}
            </Button>
            {drafts.length > 0 && (
              <Button
                type="button"
                className="h-11 px-5"
                disabled={!allReadyToImport || importMutation.isPending}
                onClick={() => importMutation.mutate(drafts)}
              >
                {importMutation.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
                {t('pages.screenshotImport.importButton', { count: drafts.length })}
              </Button>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
