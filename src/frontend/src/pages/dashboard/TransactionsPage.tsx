import { useState, useMemo, useEffect, useRef } from 'react';
import { Link, useSearchParams, useLocation } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { Plus, ScanLine, X } from 'lucide-react';
import type { OpenAddState } from '@/hooks/use-add-transaction';
import { RECURRING_NOTIFICATIONS_KEY, type OpenEditState } from '@/hooks/use-recurring-notifications';
import { useUrlState } from '@/hooks/use-url-state';
import { useAvailableYears } from '@/hooks/use-available-years';
import { useFeatureFlag } from '@/hooks/use-feature-flag';
import { Button } from '@/components/ui/button';
import { useFormErrors } from '@/hooks/use-form-errors';
import { FUND_WITHDRAWAL_CATEGORY } from '@/lib/system-categories';
import { ApiError, getErrorMessage } from '@/lib/api/client';
import { transactionsApi, categoriesApi, accountsApi, fundsApi, tagsApi, recurringApi, merchantsApi, sharedCostsApi } from '@/lib/api/endpoints';
import { Transaction, Category, Account, SavingsFund, DescriptionIndexEntry, CreateTransactionRequest, PaybackSuggestion, UpdateTransactionRequest } from '@/lib/api/types';
import { notify } from '@/lib/notify';
import { useUser } from '@/contexts/user-context';
import { useDebounce } from '@/hooks/use-debounce';
import { canonicalMerchant } from '@/lib/merchant';
import { toLocalDateString } from '@/lib/dates';
import { invalidateTransactionData } from '@/lib/query-invalidation';
import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { TransactionFilters } from './transactions/TransactionFilters';
import { TransactionList, type FilterKey } from './transactions/TransactionList';
import { SortNotesLink } from './merchants/SortNotesLink';
import { MERCHANTS_KEY } from './merchants/helpers';
import { useUndoableDelete } from './transactions/use-undoable-delete';
import { draftsFrom, partsPayload, partsProblem, type SharedPartDraft } from './transactions/shared-parts';
import { TransactionDialog } from './transactions/TransactionDialog';
import { useOneOff } from './transactions/use-one-off';
import { usePayback } from './transactions/use-payback';
import { ManageTagsDialog } from './transactions/ManageTagsDialog';
import {
  DESCRIPTION_INDEX_KEY,
  storePageSize,
  storedPageSize,
  NO_FUND_PAYMENT,
  PartialTransferError,
  forgetTransactionFilters,
  isNegativeAmountInput,
  localDate,
  parseDecimalInput,
  parseMonths,
  withdrawalAmount,
  type FundPayment,
  type TransactionField,
  type TransactionFormData,
  type TransactionMode,
} from './transactions/helpers';
import { pluralKey } from '@/lib/i18n/plural';

function FilterPill({ label, onRemove }: { label: string; onRemove: () => void }) {
  const { t } = useUser();
  return (
    <button
      type="button"
      onClick={onRemove}
      aria-label={t('pages.transactions.removeFilter', { filter: label })}
      className="inline-flex min-h-11 items-center gap-2 rounded-full border border-primary px-4 text-sm text-primary transition-colors hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {label}
      <X className="h-3.5 w-3.5" aria-hidden="true" />
    </button>
  );
}

export default function TransactionsPage() {
  const { formatCurrency, formatDate, formatNumber, t, locale, currency: userCurrency } = useUser();
  const queryClient = useQueryClient();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const { enabled: screenshotImportEnabled } = useFeatureFlag('screenshot_import');
  // "View them" after a statement import. Read straight from the URL (not useUrlState) so it is
  // never restored from session storage later, when the import may no longer exist.
  const importBatchId = searchParams.get('import') ?? '';
  // One day, from the yearly heatmap. Also only in the URL; it takes over from the months and the year.
  const dayParam = searchParams.get('day') ?? '';
  const dayFilter = /^\d{4}-\d{2}-\d{2}$/.test(dayParam) && !importBatchId ? dayParam : '';

  // URL State Management
  const [page, setPage] = useUrlState<number>('page', 1);
  const [searchQuery, setSearchQuery] = useUrlState<string>('q', '');
  const [categoryFilter, setCategoryFilter] = useUrlState<string>('category', 'all');
  const [accountFilter, setAccountFilter] = useUrlState<string>('account', 'all');
  const [merchantFilter, setMerchantFilter] = useUrlState<string>('merchant', 'all');
  const [fundFilter, setFundFilter] = useUrlState<string>('fund', 'all');
  const [typeFilter, setTypeFilter] = useUrlState<string>('type', 'all');
  const [minAmount, setMinAmount] = useUrlState<string>('min', '');
  const [maxAmount, setMaxAmount] = useUrlState<string>('max', '');
  const [yearFilter, setYearFilter] = useUrlState<string>('year', new Date().getFullYear().toString());
  const [monthFilter, setMonthFilter] = useUrlState<string>('month', 'all');
  const [tagFilter, setTagFilter] = useUrlState<string>('tag', 'all');

  const [oneOffFilter, setOneOffFilter] = useUrlState<string>('oneoff', 'all');
  const onlyOneOffs = oneOffFilter === 'yes';

  const debouncedSearch = useDebounce(searchQuery, 500);
  const debouncedMin = useDebounce(minAmount, 500);
  const debouncedMax = useDebounce(maxAmount, 500);

  const [isManageTagsOpen, setIsManageTagsOpen] = useState(false);

  const clearFilters = () => {
    forgetTransactionFilters();
    setSearchParams(new URLSearchParams());
  };

  const removeParam = (key: string) => setSearchParams((prev) => {
    const next = new URLSearchParams(prev);
    next.delete(key);
    return next;
  });

  // Derived state
  const [pageSize, setPageSize] = useState(storedPageSize);
  const offset = (page - 1) * pageSize;
  const changePageSize = (size: number) => {
    storePageSize(size);
    setPageSize(size);
    setPage(1);
  };

  // Queries
  const { data: categories = [] } = useQuery({
    queryKey: ['categories'],
    queryFn: async () => {
      const res = await categoriesApi.getAll();
      return res.data || [];
    },
  });

  const { data: accounts = [] } = useQuery({
    queryKey: ['accounts'],
    queryFn: async () => {
      const res = await accountsApi.getAll();
      return res.data || [];
    },
  });

  const { data: funds = [] } = useQuery({
    queryKey: ['funds'],
    queryFn: async () => {
      const res = await fundsApi.getAll();
      return res.data || [];
    },
  });

  const { data: tags = [] } = useQuery({
    queryKey: ['tags'],
    queryFn: async () => {
      const res = await tagsApi.getAll();
      return res.data || [];
    },
  });

  const { data: merchants = [] } = useQuery({
    queryKey: MERCHANTS_KEY,
    queryFn: merchantsApi.getAll,
  });

  // Years with data, plus one ahead because transactions can be dated into the future.
  const availableYears = useAvailableYears({ future: 1 });
  const years = useMemo(() => availableYears.map(String), [availableYears]);

  const currentYear = new Date().getFullYear().toString();
  const selectedMonths = parseMonths(monthFilter, yearFilter === 'all' ? currentYear : yearFilter);
  // A search looks through everything, unless you narrowed the dates yourself.
  const allYears = yearFilter === 'all' || (Boolean(debouncedSearch) && yearFilter === currentYear);

  // Shared filter params (used by both the list query and the summary query).
  // The multi-value filters travel as the same comma-joined string they are stored as;
  // the backend splits them (see helper/transaction_filters.py).
  const commonFilterParams = {
    search: debouncedSearch || undefined,
    category_id: categoryFilter === 'all' ? undefined : categoryFilter,
    account_id: accountFilter === 'all' ? undefined : accountFilter,
    merchant: merchantFilter === 'all' ? undefined : merchantFilter,
    savings_fund_id: fundFilter === 'all' ? undefined : fundFilter,
    category_type: typeFilter === 'all' ? undefined : typeFilter,
    min_amount: parseDecimalInput(debouncedMin) ?? undefined,
    max_amount: parseDecimalInput(debouncedMax) ?? undefined,
    tag_id: tagFilter === 'all' ? undefined : tagFilter,
    import_batch_id: importBatchId || undefined,
    one_off: onlyOneOffs || undefined,
    // Picked months are disjoint spans that can cross a year (Nov + Dec + Jan), which no
    // single range expresses — so when any are picked they are the whole date filter and
    // the year bounds drop out. The Year select only scopes the unfiltered case.
    // An import usually spans more than the selected year, so it replaces the date filter too.
    start_date: dayFilter || (selectedMonths.length || importBatchId || allYears ? undefined : `${yearFilter}-01-01`),
    end_date: dayFilter || (selectedMonths.length || importBatchId || allYears ? undefined : `${yearFilter}-12-31`),
    months: selectedMonths.length && !importBatchId && !dayFilter ? selectedMonths.join(',') : undefined,
  };

  // The year counts as a filter once it leaves its default: it now lives behind "More", so a
  // changed year has to be visible (and resettable) from the bar.
  const anyFilterActive = Boolean(
    categoryFilter !== 'all' || accountFilter !== 'all' || merchantFilter !== 'all' || fundFilter !== 'all' || typeFilter !== 'all' ||
    tagFilter !== 'all' || monthFilter !== 'all' || minAmount || maxAmount || searchQuery || importBatchId || dayFilter || onlyOneOffs ||
    yearFilter !== new Date().getFullYear().toString(),
  );

  // The total mixes transactions from accounts in different currencies, so the backend
  // converts everything into the user's currency before summing. Always fetched: its count
  // is also the number next to the page title.
  const { data: summaryData } = useQuery({
    queryKey: ['transactions-summary', commonFilterParams, userCurrency],
    queryFn: () => transactionsApi.getSummary({ ...commonFilterParams, base_currency: userCurrency }),
    placeholderData: keepPreviousData,
  });

  const {
    data: transactionsData,
    isLoading,
    error,
    refetch: refetchTransactions,
  } = useQuery({
    queryKey: ['transactions', {
      page,
      pageSize,
      search: debouncedSearch,
      category: categoryFilter,
      account: accountFilter,
      merchant: merchantFilter,
      fund: fundFilter,
      type: typeFilter,
      min: debouncedMin,
      max: debouncedMax,
      year: yearFilter,
      month: monthFilter,
      tag: tagFilter,
      importBatch: importBatchId,
      oneOff: onlyOneOffs,
      day: dayFilter,
    }],
    queryFn: () => transactionsApi.getAll({
      limit: pageSize,
      offset,
      ...commonFilterParams,
    }),
    placeholderData: keepPreviousData,
  });

  // No confirmation: the row disappears with an Undo toast and is only deleted on the server
  // when the undo window closes (see useUndoableDelete).
  const { remove: deleteWithUndo, hidden: deletedIds } = useUndoableDelete();
  const transactions = (transactionsData?.data || []).filter((transaction) => !deletedIds.has(transaction.id_pk));
  const rangeStart = transactions.length === 0 ? 0 : offset + 1;
  const rangeEnd = transactions.length === 0 ? 0 : offset + transactions.length;
  // The summary's count also knows when a full page is the last one.
  const total = summaryData?.count;
  const hasNextPage = total === undefined ? transactions.length === pageSize : offset + pageSize < total;

  // Day totals for the dates on this page, over ALL matching transactions on those dates -- a day
  // split across two pages still shows its whole total. The page's own filters already hold, so
  // narrowing the date range to the page is enough.
  const newestDate = transactions[0]?.date.slice(0, 10);
  const oldestDate = transactions[transactions.length - 1]?.date.slice(0, 10);
  const { data: dayTotalsData } = useQuery({
    queryKey: ['transactions-summary', 'by-day', commonFilterParams, oldestDate, newestDate, userCurrency],
    queryFn: () => transactionsApi.getSummary({
      ...commonFilterParams,
      start_date: oldestDate,
      end_date: newestDate,
      base_currency: userCurrency,
      by_day: true,
    }),
    enabled: Boolean(newestDate && oldestDate),
    placeholderData: keepPreviousData,
  });

  const filterSetters = { category: setCategoryFilter, account: setAccountFilter, fund: setFundFilter };
  const handleFilter = (key: FilterKey, id: string) => {
    filterSetters[key](id);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [selectedTransaction, setSelectedTransaction] = useState<Transaction | null>(null);
  // Set when the edit dialog was opened from an auto-post notification: saving the edit also
  // dismisses that notification (the user has reviewed it).
  const [ackPostingId, setAckPostingId] = useState<string | null>(null);
  // Copy prefills the create form from an existing row; it only changes the modal's wording,
  // the submit path stays the create one (selectedTransaction is left null on purpose).
  const [isCopy, setIsCopy] = useState(false);
  const [isWithdrawal, setIsWithdrawal] = useState(false);
  const [isTransfer, setIsTransfer] = useState(false);
  const [transferToAccountId, setTransferToAccountId] = useState<string>('');
  const [transferDestAmount, setTransferDestAmount] = useState<string>('');

  // Form state
  const [formData, setFormData] = useState<TransactionFormData>({
    amount: '',
    date: toLocalDateString(new Date()),
    merchant: '',
    notes: '',
    category_id_fk: '',
    account_id_fk: '',
    savings_fund_id_fk: '',
    tags: [],
    is_one_off: false,
  });

  // Today is read when the form opens: the page may have been open since yesterday.
  const openNew = () => {
    setFormData(prev => ({ ...prev, date: toLocalDateString(new Date()) }));
    setIsCreateModalOpen(true);
  };

  // The mobile dock's Add button and the global `N` shortcut navigate here with
  // `{ openAdd: true }` location state; consume it once so a reload doesn't reopen the dialog.
  useEffect(() => {
    const state = location.state as OpenAddState | null;
    if (!state?.openAdd) return;
    openNew();
    // Clear only the history state: navigating here would race useUrlState restoring saved filters.
    window.history.replaceState({ ...(window.history.state as object | null), usr: null }, '');
  }, [location]);

  const [fundPayment, setFundPayment] = useState<FundPayment>(NO_FUND_PAYMENT);
  // Who owes a part of the expense; null while that switch is off.
  const [sharedParts, setSharedParts] = useState<SharedPartDraft[] | null>(null);

  const mode: TransactionMode = isTransfer ? 'transfer' : isWithdrawal ? 'withdrawal' : 'standard';

  const { errors: formErrors, show: showFormErrors, clear: clearFormError, reset: resetFormErrors } = useFormErrors<TransactionField>();
  // A failed save keeps the modal open, so the reason is shown inside it rather than in a
  // toast that lands behind the overlay and times out.
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Create lookup maps for categories and accounts
  const categoryMap = useMemo(() => {
    return categories.reduce((acc, cat) => {
      acc[cat.categories_id_pk] = cat;
      return acc;
    }, {} as Record<number, Category>);
  }, [categories]);

  const accountMap = useMemo(() => {
    return accounts.reduce((acc, account) => {
      acc[account.accounts_id_pk] = account;
      return acc;
    }, {} as Record<string, Account>);
  }, [accounts]);

  const fundMap = useMemo(() => {
    return funds.reduce((acc, fund) => {
      acc[fund.savings_funds_id_pk] = fund;
      return acc;
    }, {} as Record<string, SavingsFund>);
  }, [funds]);

  const formCategoryType = categoryMap[Number(formData.category_id_fk)]?.type;
  // Both switches are for money out in an expense category (or none chosen yet).
  const canShare = mode === 'standard'
    && isNegativeAmountInput(formData.amount)
    && (!formCategoryType || formCategoryType === 'expense');
  const canPayFromFund = mode === 'standard'
    && !selectedTransaction
    && !formData.savings_fund_id_fk
    && (parseDecimalInput(formData.amount) ?? 0) <= 0
    && (!formCategoryType || formCategoryType === 'expense')
    && funds.some(f => f.fund_is_active !== false);
  const payback = usePayback(
    isCreateModalOpen && !selectedTransaction && mode === 'standard',
    formData,
    accountMap[formData.account_id_fk]?.currency,
  );

  const oneOff = useOneOff({
    open: isCreateModalOpen || !!selectedTransaction,
    available: mode !== 'transfer' && !payback.suggestion && !['exclude', 'transfer'].includes(formCategoryType ?? ''),
    transaction: selectedTransaction,
    formData,
    categoryMap,
    accountMap,
  });

  // Reset page when filters change. Every filter belongs here, not just a few: narrowing
  // the set while on page 5 otherwise leaves you staring at an empty list with no hint
  // that the results are one page back — and multi-select makes narrowing a lot easier.
  useEffect(() => {
    if (page !== 1) {
      setPage(1);
    }
  }, [ // eslint-disable-line react-hooks/exhaustive-deps
    categoryFilter, accountFilter, merchantFilter, fundFilter, typeFilter, tagFilter, importBatchId, dayFilter, oneOffFilter,
    yearFilter, monthFilter, debouncedSearch, debouncedMin, debouncedMax,
  ]);

  const handleDelete = (transaction: Transaction) => deleteWithUndo(transaction.id_pk);

  const createMutation = useMutation({
    mutationFn: async (payload: CreateTransactionRequest) => {
      await transactionsApi.create(payload);
      return oneOff.saveAlso();
    },
    onSuccess: (alsoMarked) => {
      invalidateTransactionData(queryClient);
      notify.success(t('pages.transactions.created'));
      if (!alsoMarked) notify.error(t('pages.transactions.oneOffAlsoFailed'));
      closeModal();
    },
    onError: (err: Error | ApiError) => {
      setSubmitError(getErrorMessage(err, t('pages.transactions.saveFailed')));
    }
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, payload }: { id: string; payload: UpdateTransactionRequest }) => {
      await transactionsApi.update(id, payload);
      return oneOff.saveAlso();
    },
    onSuccess: (alsoMarked) => {
      if (ackPostingId) {
        recurringApi.ackNotification(ackPostingId)
          .catch(() => undefined) // Best effort: an undismissed notice just expires on its own.
          .finally(() => queryClient.invalidateQueries({ queryKey: RECURRING_NOTIFICATIONS_KEY }));
      }
      invalidateTransactionData(queryClient);
      notify.success(t('pages.transactions.updated'));
      if (!alsoMarked) notify.error(t('pages.transactions.oneOffAlsoFailed'));
      closeModal();
    },
    onError: (err: Error | ApiError) => {
      setSubmitError(getErrorMessage(err, t('pages.transactions.saveFailed')));
    }
  });

  const transferMutation = useMutation({
    mutationFn: async ({ outgoing, incoming }: { outgoing: CreateTransactionRequest; incoming: CreateTransactionRequest }) => {
      await transactionsApi.create(outgoing);
      try {
        await transactionsApi.create(incoming);
      } catch (err) {
        throw new PartialTransferError(getErrorMessage(err, String(err)));
      }
    },
    onSuccess: () => {
      invalidateTransactionData(queryClient);
      notify.success(t('pages.transactions.transferCompleted'));
      closeModal();
    },
    onError: (err: Error | ApiError) => {
      // One leg may have landed — refetch so the list reflects whatever actually posted.
      invalidateTransactionData(queryClient);

      const message = err instanceof PartialTransferError
        ? t('pages.transactions.transferPartialFailed')
        : getErrorMessage(err, t('pages.transactions.transferFailed'));
      setSubmitError(message);
    },
  });

  const linkMutation = useMutation({
    mutationFn: async ({ payload, payback }: { payload: CreateTransactionRequest; payback: PaybackSuggestion }) => {
      const { data } = await transactionsApi.create(payload);
      try {
        await sharedCostsApi.recordPayback({
          person_id: payback.person_id,
          direction: 'received',
          currency: payback.currency,
          shared_cost_ids: payback.costs.map(cost => cost.shared_cost_id),
          transaction_id: data[0].id_pk,
        });
        return true;
      } catch {
        return false; // The transaction is saved, so the form must not offer to save it again.
      }
    },
    onSuccess: (linked, { payback }) => {
      invalidateTransactionData(queryClient);
      closeModal();
      if (linked) notify.success(t('pages.sharedCosts.linkedAfterSave', { name: payback.person_name }));
      else notify.error(t('pages.sharedCosts.linkFailedTitle'), { description: t('pages.sharedCosts.linkFailed') });
    },
    onError: (err: Error | ApiError) => {
      setSubmitError(getErrorMessage(err, t('pages.transactions.saveFailed')));
    },
  });

  // Covers all write paths the save button can trigger. This previously read a dead
  // `isSubmitting` state that was never set, so the button stayed enabled during a create and
  // a double-click posted the transaction twice.
  const isSaving = createMutation.isPending || updateMutation.isPending || transferMutation.isPending || linkMutation.isPending;

  /** The typed merchant in its usual spelling. */
  const merchantToSave = () => canonicalMerchant(
    queryClient.getQueryData<DescriptionIndexEntry[]>(DESCRIPTION_INDEX_KEY) ?? [],
    formData.merchant,
  ) || null;

  const handleSubmit = async () => {
    setSubmitError(null);

    if (isTransfer) {
      const amount = parseDecimalInput(formData.amount);
      const sourceCurrency = accountMap[formData.account_id_fk]?.currency;
      const destCurrency = accountMap[transferToAccountId]?.currency;
      const isCrossCurrency = sourceCurrency && destCurrency && sourceCurrency !== destCurrency;
      const destAmount = isCrossCurrency ? parseDecimalInput(transferDestAmount) : null;

      const transferErrors: Partial<Record<TransactionField, string>> = {};
      if (!formData.amount.trim()) transferErrors.amount = t('pages.transactions.amountRequired');
      else if (amount === null || amount === 0) transferErrors.amount = t('pages.transactions.amountInvalid');
      if (!formData.account_id_fk) transferErrors.account = t('pages.transactions.accountRequired');
      if (!transferToAccountId) transferErrors.toAccount = t('pages.transactions.toAccountRequired');
      if (isCrossCurrency && (destAmount === null || destAmount <= 0)) {
        transferErrors.destAmount = t('pages.transactions.transferDestAmountRequired');
      }
      if (!showFormErrors(transferErrors) || amount === null) return;

      // Find 'Exclude' category
      const excludeCategory = categories.find(c => c.category_name === 'Exclude');
      if (!excludeCategory) {
        setSubmitError(t('pages.transactions.excludeMissing'));
        return;
      }

      const categoryId = excludeCategory.categories_id_pk;

      // 1. Outgoing Transaction (Negative) — in source account's currency
      const outgoingPayload = {
        account_id_fk: formData.account_id_fk,
        category_id_fk: categoryId,
        amount: -Math.abs(amount),
        date: formData.date,
        notes: t('pages.transactions.transferTo', { account: accountMap[transferToAccountId]?.account_name || t('common.account'), notes: formData.notes || '' }),
        savings_fund_id_fk: null,
      };

      // 2. Incoming Transaction (Positive) — in destination account's currency
      const incomingPayload = {
        account_id_fk: transferToAccountId,
        category_id_fk: categoryId,
        amount: isCrossCurrency ? Math.abs(destAmount!) : Math.abs(amount),
        date: formData.date,
        notes: t('pages.transactions.transferFrom', { account: accountMap[formData.account_id_fk]?.account_name || t('common.account'), notes: formData.notes || '' }),
        savings_fund_id_fk: null,
      };

      transferMutation.mutate({ outgoing: outgoingPayload, incoming: incomingPayload });
      return;
    }

    const amount = parseDecimalInput(formData.amount);

    // The withdrawal category is picked for the user, so there is no field to point at
    // when it is missing — that one is a setup problem and goes to the form-level message.
    if (isWithdrawal && !formData.category_id_fk) {
      setSubmitError(t('pages.transactions.withdrawalCategoryMissing'));
      return;
    }

    const fieldErrors: Partial<Record<TransactionField, string>> = {};
    if (!formData.amount.trim()) fieldErrors.amount = t('pages.transactions.amountRequired');
    else if (amount === null) fieldErrors.amount = t('pages.transactions.amountInvalid');
    if (!formData.category_id_fk) fieldErrors.category = t('pages.transactions.categoryRequired');
    if (!formData.account_id_fk) fieldErrors.account = t('pages.transactions.accountRequired');
    if (isWithdrawal && !formData.savings_fund_id_fk) fieldErrors.fund = t('pages.transactions.fundRequired');

    const payingFund = canPayFromFund && fundPayment.on ? fundMap[fundPayment.fundId] : undefined;
    const withdrawn = payingFund ? withdrawalAmount(fundPayment, amount ?? 0, payingFund.current_amount ?? 0) : null;
    if (canPayFromFund && fundPayment.on) {
      if (!payingFund) fieldErrors.payFund = t('pages.transactions.payFundRequired');
      else if (!withdrawn || withdrawn < 0) fieldErrors.payAmount = t('pages.transactions.amountRequired');
      else if (withdrawn > (payingFund.current_amount ?? 0)) fieldErrors.payAmount = t('pages.transactions.fundHoldsLess');
    }
    const parts = canShare ? sharedParts : null;
    const problem = parts && amount !== null ? partsProblem(parts, amount) : null;
    if (problem) fieldErrors.sharedParts = t(problem);
    // Saving without linking is the answer "it's income"; an error may sit in a field the question hides.
    if (payback.suggestion) payback.dismiss();
    if (!showFormErrors(fieldErrors) || amount === null) return;

    const merchant = merchantToSave();
    const payload = {
      account_id_fk: formData.account_id_fk,
      category_id_fk: parseInt(formData.category_id_fk),
      amount,
      date: formData.date,
      // A withdrawal has no merchant field; one it already has is kept.
      merchant: isWithdrawal ? selectedTransaction?.merchant ?? null : merchant,
      notes: formData.notes || null,
      savings_fund_id_fk: formData.savings_fund_id_fk || null,
      tags: formData.tags,
      is_one_off: formData.is_one_off && oneOff.available,
      ...(parts
        ? { shared_parts: partsPayload(parts) }
        : selectedTransaction?.shared_parts?.length ? { shared_parts: [] } : {}),
    };

    if (selectedTransaction) {
      updateMutation.mutate({ id: selectedTransaction.id_pk, payload });
    } else {
      createMutation.mutate({
        ...payload,
        ...(payingFund && withdrawn && {
          fund_withdrawal: {
            savings_fund_id_fk: payingFund.savings_funds_id_pk,
            amount: withdrawn,
            notes: merchant || formData.notes
              ? t('pages.transactions.withdrawalFor', { purchase: merchant || formData.notes })
              : null,
          },
        }),
      });
    }
  };

  const handleLinkPayback = (suggestion: PaybackSuggestion) => {
    const amount = parseDecimalInput(formData.amount);
    // Linked money counts nowhere, so the category only files the row: the first income one will do.
    const active = categories.filter(c => c.is_active !== false && c.category_name !== FUND_WITHDRAWAL_CATEGORY);
    const fallback = active.find(c => c.type === 'income') ?? active[0];
    const categoryId = formData.category_id_fk ? parseInt(formData.category_id_fk) : fallback?.categories_id_pk;
    if (amount === null || categoryId === undefined) return;
    setSubmitError(null);
    linkMutation.mutate({
      payback: suggestion,
      payload: {
        account_id_fk: formData.account_id_fk,
        category_id_fk: categoryId,
        amount,
        date: formData.date,
        merchant: merchantToSave(),
        notes: formData.notes || null,
        savings_fund_id_fk: null,
        tags: formData.tags,
      },
    });
  };

  const openEditModal = (transaction: Transaction) => {
    setSelectedTransaction(transaction);
    setSharedParts(draftsFrom(transaction));
    setIsCopy(false);

    // Check if this is a withdrawal transaction
    const category = categoryMap[transaction.category_id_fk];
    const isWithdrawalTx = category?.category_name === FUND_WITHDRAWAL_CATEGORY;
    setIsWithdrawal(isWithdrawalTx);
    setIsTransfer(false); // Edit mode doesn't support converting to transfer easily yet
    setTransferToAccountId('');

    setFormData({
      amount: transaction.amount.toString(),
      date: transaction.date,
      merchant: transaction.merchant || '',
      notes: transaction.notes || '',
      category_id_fk: transaction.category_id_fk.toString(),
      account_id_fk: transaction.account_id_fk,
      savings_fund_id_fk: transaction.savings_fund_id_fk || '',
      tags: transaction.tags?.map(t => t.tags_id_pk) || [],
      is_one_off: transaction.is_one_off ?? false,
    });
  };

  // "Edit" on an auto-post notification (bell / Recurring page) navigates here with the
  // transaction in location state. Wait for categories so openEditModal can tell a fund
  // withdrawal apart, then consume the state once so a reload doesn't reopen the dialog.
  const consumedEditKey = useRef<string | null>(null);
  useEffect(() => {
    const state = location.state as OpenEditState | null;
    if (!state?.editTransaction || categories.length === 0) return;
    // replaceState below doesn't update router `location`, so guard against re-opening when
    // categories refetch with a different length.
    if (consumedEditKey.current === location.key) return;
    consumedEditKey.current = location.key;
    openEditModal(state.editTransaction);
    setAckPostingId(state.ackPostingId ?? null);
    window.history.replaceState({ ...(window.history.state as object | null), usr: null }, '');
  }, [location, categories.length]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Prefills the create form with an existing transaction's values. Mirrors openEditModal
   * except that selectedTransaction stays null, so saving goes through createMutation and
   * the original row is left untouched.
   */
  const openCopyModal = (transaction: Transaction) => {
    setSelectedTransaction(null);
    setIsCopy(true);

    const category = categoryMap[transaction.category_id_fk];
    setIsWithdrawal(category?.category_name === FUND_WITHDRAWAL_CATEGORY);
    setIsTransfer(false);
    setTransferToAccountId('');
    setTransferDestAmount('');

    setFormData({
      amount: transaction.amount.toString(),
      date: transaction.date,
      merchant: transaction.merchant || '',
      notes: transaction.notes || '',
      category_id_fk: transaction.category_id_fk.toString(),
      account_id_fk: transaction.account_id_fk,
      savings_fund_id_fk: transaction.savings_fund_id_fk || '',
      tags: transaction.tags?.map(t => t.tags_id_pk) || [],
      is_one_off: false,
    });

    setIsCreateModalOpen(true);
  };

  const closeModal = () => {
    setIsCreateModalOpen(false);
    setSelectedTransaction(null);
    setAckPostingId(null);
    setIsCopy(false);
    setIsWithdrawal(false);
    setIsTransfer(false);
    setTransferToAccountId('');
    setTransferDestAmount('');
    setFundPayment(NO_FUND_PAYMENT);
    resetFormErrors();
    setSubmitError(null);
    setSharedParts(null);
    setFormData({
      amount: '',
      date: toLocalDateString(new Date()),
      merchant: '',
      notes: '',
      category_id_fk: '',
      account_id_fk: '',
      savings_fund_id_fk: '',
      tags: [],
      is_one_off: false,
    });
  };

  const changeMode = (next: TransactionMode) => {
    if (next === mode) return;
    setIsTransfer(next === 'transfer');
    setIsWithdrawal(next === 'withdrawal');
    resetFormErrors();
    setSubmitError(null);
    // Withdrawals always post to their dedicated category; the other modes start with none
    // (a transfer sets its own on save).
    const withdrawalCat = next === 'withdrawal'
      ? categories.find(c => c.category_name === FUND_WITHDRAWAL_CATEGORY)
      : undefined;
    setFormData(prev => ({ ...prev, category_id_fk: withdrawalCat ? withdrawalCat.categories_id_pk.toString() : '' }));
  };


  const handleRetry = () => {
    refetchTransactions();
    queryClient.invalidateQueries({ queryKey: ['transactions-summary'] });
  };

  return (
    <div className="space-y-6">
      {/* Header: title with the count for the current filter, then the actions. */}
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <h1 className="text-2xl font-medium tracking-tight text-foreground sm:text-[1.625rem]">
            {t('pages.transactions.title')}
          </h1>
          {/* Count and total for the current filter. Always shown, so changing a filter
              updates the numbers in place instead of adding or removing a line. */}
          {summaryData && (
            <span className="text-sm text-muted-foreground tabular-nums" aria-live="polite">
              {t(pluralKey(locale, summaryData.count, 'pages.transactions.count'), { count: formatNumber(summaryData.count) })}
              <span aria-hidden="true"> · </span>
              {t('pages.transactions.summaryTotal')}{' '}
              <span className="text-foreground">
                <SensitiveValue>{formatCurrency(summaryData.total_amount)}</SensitiveValue>
              </span>
            </span>
          )}
        </div>
        <div className="flex items-center gap-2.5">
          {screenshotImportEnabled && (
            <Button asChild variant="outline" className="h-11 px-4">
              <Link to="/dashboard/import/screenshot">
                <ScanLine aria-hidden="true" />
                {t('pages.transactions.importScreenshot')}
              </Link>
            </Button>
          )}
          {/* The mobile dock carries Add below the desktop breakpoint. */}
          <Button
            onClick={openNew}
            aria-keyshortcuts="n"
            className="hidden h-11 px-[1.125rem] lg:inline-flex"
          >
            <Plus aria-hidden="true" />
            {t('pages.transactions.add')}
            <kbd
              aria-hidden="true"
              className="rounded-[0.3125rem] border border-primary-foreground/35 px-1.5 text-[0.6875rem] font-medium leading-[1.125rem]"
            >
              N
            </kbd>
          </Button>
        </div>
      </div>

      <TransactionFilters
        categories={categories}
        accounts={accounts}
        funds={funds}
        tags={tags}
        years={years}
        searchQuery={searchQuery}
        setSearchQuery={setSearchQuery}
        categoryFilter={categoryFilter}
        setCategoryFilter={setCategoryFilter}
        accountFilter={accountFilter}
        setAccountFilter={setAccountFilter}
        merchants={merchants}
        merchantFilter={merchantFilter}
        setMerchantFilter={setMerchantFilter}
        fundFilter={fundFilter}
        setFundFilter={setFundFilter}
        typeFilter={typeFilter}
        setTypeFilter={setTypeFilter}
        tagFilter={tagFilter}
        setTagFilter={setTagFilter}
        minAmount={minAmount}
        setMinAmount={setMinAmount}
        maxAmount={maxAmount}
        setMaxAmount={setMaxAmount}
        yearFilter={yearFilter}
        setYearFilter={setYearFilter}
        monthFilter={monthFilter}
        setMonthFilter={setMonthFilter}
        selectedMonths={selectedMonths}
        anyFilterActive={anyFilterActive}
        onlyOneOffs={onlyOneOffs}
        setOnlyOneOffs={on => setOneOffFilter(on ? 'yes' : 'all')}
        onReset={clearFilters}
      />

      {/* Filters that aren't controls in the row above. */}
      {(dayFilter || onlyOneOffs) && (
        <div className="flex flex-wrap gap-2.5">
          {dayFilter && (
            <FilterPill
              label={formatDate(localDate(dayFilter), { day: 'numeric', month: 'long', year: 'numeric' })}
              onRemove={() => removeParam('day')}
            />
          )}
          {onlyOneOffs && <FilterPill label={t('pages.transactions.oneOffs')} onRemove={() => setOneOffFilter('all')} />}
        </div>
      )}

      <SortNotesLink />

      {importBatchId && (
        <p className="flex flex-wrap items-center gap-x-3 text-[0.8125rem] text-muted-foreground">
          {t('pages.transactions.importFilterActive')}
          <button
            type="button"
            onClick={() => removeParam('import')}
            className="inline-flex items-center gap-1 rounded-sm text-foreground underline decoration-foreground/30 underline-offset-4 hover:decoration-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            {t('pages.transactions.importFilterClear')}
          </button>
        </p>
      )}

      <TransactionList
        transactions={transactions}
        isLoading={isLoading}
        error={error}
        onRetry={handleRetry}
        categoryMap={categoryMap}
        accountMap={accountMap}
        fundMap={fundMap}
        page={page}
        setPage={setPage}
        rangeStart={rangeStart}
        rangeEnd={rangeEnd}
        hasNextPage={hasNextPage}
        total={total}
        pageSize={pageSize}
        onPageSize={changePageSize}
        onAdd={openNew}
        showImportLink={!anyFilterActive}
        onEdit={openEditModal}
        onCopy={openCopyModal}
        onDelete={handleDelete}
        dayTotals={dayTotalsData?.day_totals ?? undefined}
        totalsCurrency={userCurrency}
        activeFilters={{ category: categoryFilter, account: accountFilter, fund: fundFilter }}
        onFilter={handleFilter}
      />

      <TransactionDialog
        open={isCreateModalOpen || !!selectedTransaction}
        onClose={closeModal}
        selectedTransaction={selectedTransaction}
        isCopy={isCopy}
        mode={mode}
        changeMode={changeMode}
        formData={formData}
        setFormData={setFormData}
        fundPayment={fundPayment}
        setFundPayment={setFundPayment}
        canPayFromFund={canPayFromFund}
        transferToAccountId={transferToAccountId}
        setTransferToAccountId={setTransferToAccountId}
        transferDestAmount={transferDestAmount}
        setTransferDestAmount={setTransferDestAmount}
        errors={formErrors}
        clearError={clearFormError}
        submitError={submitError}
        isSaving={isSaving}
        onSubmit={handleSubmit}
        categories={categories}
        accounts={accounts}
        accountMap={accountMap}
        funds={funds}
        tags={tags}
        onManageTags={() => setIsManageTagsOpen(true)}
        canShare={canShare}
        sharedParts={sharedParts}
        setSharedParts={setSharedParts}
        payback={payback.suggestion}
        onLinkPayback={handleLinkPayback}
        onDismissPayback={payback.dismiss}
        oneOff={oneOff}
      />

      <ManageTagsDialog
        open={isManageTagsOpen}
        onOpenChange={setIsManageTagsOpen}
        tags={tags}
        onTagDeleted={tagId => setFormData(prev => ({ ...prev, tags: prev.tags.filter(id => id !== tagId) }))}
      />

    </div>
  );
}
