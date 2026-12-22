import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ChevronLeft, Link2, Loader2, MoreHorizontal, Pencil, QrCode, Trash2, Undo2 } from 'lucide-react';
import { CategoryIcon } from '@/components/CategoryIcon';
import { FigureParts } from '@/components/data/FigureParts';
import { SHARED_COSTS_PATH } from '@/components/layout/nav-config';
import { SensitiveValue } from '@/components/privacy/SensitiveValue';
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
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Field, FormAlert } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { QueryErrorState } from '@/components/ui/query-error-state';
import { useUser } from '@/contexts/user-context';
import { getErrorMessage } from '@/lib/api/client';
import { categoriesApi, sharedCostsApi } from '@/lib/api/endpoints';
import type { Category, OpenCost, Payback, SharedBalance, SharedPersonDetail } from '@/lib/api/types';
import { notify } from '@/lib/notify';
import { invalidateTransactionData } from '@/lib/query-invalidation';
import { cn } from '@/lib/utils';
import { debtParts, debtText, personKey, plainDate, shortDateOptions } from './shared-costs/helpers';
import { RecordPaymentDialog } from './shared-costs/RecordPaymentDialog';
import { RequestPaymentDialog } from './shared-costs/RequestPaymentDialog';
import { SectionHeading } from './shared-costs/SectionHeading';
import { PersonSkeleton } from './shared-costs/SharedCostsSkeleton';

export default function SharedCostPersonPage() {
  const { t } = useUser();
  const { personId = '' } = useParams();
  const { data, error, refetch, isFetching } = useQuery({
    queryKey: personKey(personId),
    queryFn: () => sharedCostsApi.getPerson(personId),
  });

  return (
    <div>
      <Link
        to={SHARED_COSTS_PATH}
        className="-ml-0.5 inline-flex min-h-11 items-center gap-1.5 rounded-sm text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        {t('pages.sharedCosts.title')}
      </Link>
      {data ? (
        <PersonView person={data} />
      ) : error ? (
        <QueryErrorState
          title={t('pages.sharedCosts.failedToLoad')}
          error={error}
          fallback={t('common.unknownError')}
          onRetry={() => refetch()}
          retrying={isFetching}
          variant="page"
        />
      ) : (
        <PersonSkeleton />
      )}
    </div>
  );
}

function PersonView({ person }: { person: SharedPersonDetail }) {
  const { t } = useUser();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [requesting, setRequesting] = useState<SharedBalance | null>(null);
  const [paying, setPaying] = useState<SharedBalance | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [undoing, setUndoing] = useState<Payback | null>(null);
  const { data: categories = [] } = useQuery({
    queryKey: ['categories'],
    queryFn: async () => (await categoriesApi.getAll()).data || [],
  });

  const remove = useMutation({
    mutationFn: () => sharedCostsApi.deletePerson(person.person_id),
    onSuccess: () => {
      // This page's own query is dropped, not refetched: the person is gone.
      queryClient.removeQueries({ queryKey: personKey(person.person_id) });
      navigate(SHARED_COSTS_PATH, { replace: true });
      invalidateTransactionData(queryClient);
      notify.success(t('pages.sharedCosts.deleted', { name: person.person_name }));
    },
    onError: (err) => notify.error(t('pages.sharedCosts.deleteFailed'), { description: getErrorMessage(err, t('common.unknownError')) }),
  });
  const undo = useMutation({
    mutationFn: sharedCostsApi.undoPayback,
    onSuccess: () => { invalidateTransactionData(queryClient); notify.success(t('pages.sharedCosts.undone')); },
    onError: (err) => notify.error(t('pages.sharedCosts.undoFailed'), { description: getErrorMessage(err, t('common.unknownError')) }),
  });
  const removeOwed = useMutation({
    mutationFn: sharedCostsApi.deleteOwed,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['shared-costs'] });
      notify.success(t('pages.sharedCosts.removedOwed'));
    },
    onError: (err) => notify.error(t('pages.sharedCosts.removeOwedFailed'), { description: getErrorMessage(err, t('common.unknownError')) }),
  });

  const { balances } = person;
  const directionLabel = (balance: SharedBalance) =>
    t(balance.direction === 'owed_to_me' ? 'pages.sharedCosts.owesYou' : 'pages.sharedCosts.youOwe');
  const directions = (['owed_to_me', 'i_owe'] as const).filter((d) => person.open_costs.some((c) => c.direction === d));
  const actions = (balance: SharedBalance) => (
    <BalanceActions balance={balance} main={balances.length === 1} onRequest={setRequesting} onPay={setPaying} />
  );

  return (
    <>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-x-6 gap-y-4 sm:mt-3">
        <div className="flex min-w-0 items-center gap-1.5">
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-3.5">
            <h1 className="min-w-0 break-words text-2xl font-medium tracking-tight sm:text-[1.625rem]">{person.person_name}</h1>
            <p className="text-sm text-muted-foreground">
              {balances.length === 0 ? t('pages.sharedCosts.settled') : balances.length === 1 ? directionLabel(balances[0]) : null}
            </p>
          </div>
          <RowMenu label={person.person_name}>
            <DropdownMenuItem onClick={() => setRenaming(true)}>
              <Pencil className="mr-2 h-4 w-4" />
              {t('pages.sharedCosts.rename')}
            </DropdownMenuItem>
            <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => setDeleting(true)}>
              <Trash2 className="mr-2 h-4 w-4" />
              {t('pages.sharedCosts.deletePerson')}
            </DropdownMenuItem>
          </RowMenu>
        </div>
        {balances.length === 1 && actions(balances[0])}
      </div>

      {balances.length === 1 ? (
        <div className="mt-7 sm:mt-10"><Figure balance={balances[0]} /></div>
      ) : (
        balances.length > 1 && (
          <ul className="mt-6 sm:mt-8">
            {balances.map((balance) => (
              <li
                key={balance.direction + balance.currency}
                className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4 border-t border-border py-5"
              >
                <div>
                  <p className="text-[0.8125rem] text-muted-foreground">{directionLabel(balance)}</p>
                  <Figure balance={balance} />
                </div>
                {actions(balance)}
              </li>
            ))}
          </ul>
        )
      )}

      {directions.length === 0 && <p className="mt-6 text-sm text-muted-foreground">{t('pages.sharedCosts.nothingOpen')}</p>}
      {directions.map((direction) => (
        <OpenCosts
          key={direction}
          title={directions.length === 1
            ? t('pages.sharedCosts.open')
            : t(direction === 'owed_to_me' ? 'pages.sharedCosts.owesYou' : 'pages.sharedCosts.youOwe')}
          costs={person.open_costs.filter((cost) => cost.direction === direction)}
          owedToMe={direction === 'owed_to_me'}
          categories={categories}
          onRemove={(cost) => removeOwed.mutate(cost.shared_cost_id)}
        />
      ))}
      <History paybacks={person.history} onUndo={setUndoing} />

      <RequestPaymentDialog balance={requesting} onClose={() => setRequesting(null)} />
      <RecordPaymentDialog balance={paying} onClose={() => setPaying(null)} />
      <RenameDialog person={person} open={renaming} onOpenChange={setRenaming} />
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={t('pages.sharedCosts.deleteTitle', { name: person.person_name })}
        description={t('pages.sharedCosts.deleteDescription')}
        action={t('common.delete')}
        onConfirm={() => remove.mutate()}
      />
      <ConfirmDialog
        open={undoing !== null}
        onOpenChange={(open) => { if (!open) setUndoing(null); }}
        title={t('pages.sharedCosts.undoTitle')}
        description={t('pages.sharedCosts.undoDescription')}
        action={t('pages.sharedCosts.undoPayment')}
        onConfirm={() => { if (undoing) undo.mutate(undoing.payback_id); }}
      />
    </>
  );
}

function Figure({ balance }: { balance: SharedBalance }) {
  return (
    <p
      className={cn(
        'whitespace-nowrap text-[3rem] font-light tracking-[-0.045em] tabular-nums sm:text-[3.625rem]',
        'leading-none',
        balance.direction === 'owed_to_me' ? 'text-success' : 'text-destructive',
      )}
    >
      <SensitiveValue><FigureParts parts={debtParts(balance.open_amount, balance.currency)} currencyScale="0.45em" /></SensitiveValue>
    </p>
  );
}

interface BalanceActionsProps {
  balance: SharedBalance;
  /** The only debt on the page, so its button is the amber one. */
  main: boolean;
  onRequest: (balance: SharedBalance) => void;
  onPay: (balance: SharedBalance) => void;
}

function BalanceActions({ balance, main, onRequest, onPay }: BalanceActionsProps) {
  const { t } = useUser();
  const size = 'h-11 flex-1 px-[1.125rem] sm:flex-none';
  const variant = main ? 'default' : 'outline';
  if (balance.direction === 'i_owe') {
    return (
      <div className="flex w-full flex-wrap gap-2.5 sm:w-auto">
        <Button variant={variant} className={size} onClick={() => onPay(balance)}>
          <Check aria-hidden="true" />
          {t('pages.sharedCosts.recordPayment')}
        </Button>
      </div>
    );
  }
  return (
    <div className="flex w-full flex-wrap gap-2.5 sm:w-auto">
      <Button variant="outline" className={size} onClick={() => onPay(balance)}>
        <Check aria-hidden="true" />
        {t('pages.sharedCosts.markAsPaid')}
      </Button>
      <Button variant={variant} className={size} onClick={() => onRequest(balance)}>
        <QrCode aria-hidden="true" />
        {t('pages.sharedCosts.requestPayment')}
      </Button>
    </div>
  );
}

function RowMenu({ label, children }: { label: string; children: ReactNode }) {
  const { t } = useUser();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={`${t('common.actions')}: ${label}`}
          className="h-9 w-9 shrink-0 text-muted-foreground hover:text-foreground"
        >
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">{children}</DropdownMenuContent>
    </DropdownMenu>
  );
}

const TABLE = 'w-full table-fixed text-sm [&_td]:pl-0 [&_th]:pl-0 [&_td]:border-b [&_td]:border-border [&_td]:py-3.5 [&_td]:align-middle [&_th]:border-b [&_th]:border-border [&_th]:py-2.5 [&_th]:text-left [&_th]:font-normal [&_th]:text-muted-foreground';
const DATE_COLUMN = 'hidden w-[10.5rem] md:table-cell';
const EXTRA_COLUMN = 'hidden w-[22%] pr-4 md:table-cell';
const AMOUNT_COLUMN = 'w-[6.75rem] pr-0 !text-right md:w-[18%]';

interface OpenCostsProps {
  title: string;
  costs: OpenCost[];
  owedToMe: boolean;
  categories: Category[];
  onRemove: (cost: OpenCost) => void;
}

function OpenCosts({ title, costs, owedToMe, categories, onRemove }: OpenCostsProps) {
  const { t, formatDate } = useUser();
  return (
    <section className="mt-9 sm:mt-12">
      <SectionHeading title={title} count={costs.length} />
      <table className={TABLE}>
        <thead className="hidden text-[0.8125rem] md:table-header-group">
          <tr>
            <th scope="col" className={DATE_COLUMN}>{t('common.date')}</th>
            <th scope="col">{t('pages.sharedCosts.expense')}</th>
            {owedToMe && <th scope="col" className={EXTRA_COLUMN}>{t('pages.sharedCosts.youPaid')}</th>}
            <th scope="col" className={AMOUNT_COLUMN}>{t(owedToMe ? 'pages.sharedCosts.theirPart' : 'pages.sharedCosts.yourPart')}</th>
            {!owedToMe && <th className="w-11"><span className="sr-only">{t('common.actions')}</span></th>}
          </tr>
        </thead>
        <tbody>
          {costs.map((cost) => {
            const category = categories.find((c) => c.categories_id_pk === cost.category_id);
            const date = formatDate(plainDate(cost.cost_date), shortDateOptions(cost.cost_date));
            const paid = cost.transaction_amount === null ? null : debtText(cost.transaction_amount, cost.currency);
            const name = cost.label || t('pages.transactions.noDescription');
            return (
              <tr key={cost.shared_cost_id}>
                <td className={cn(DATE_COLUMN, 'text-muted-foreground')}>{date}</td>
                <td className="pr-4">
                  <div className="flex items-center gap-3">
                    <CategoryIcon category={category} size={2.125} />
                    <div className="min-w-0">
                      <p className="truncate text-[0.9375rem] font-medium">{name}</p>
                      {cost.notes && <p className="truncate text-[0.8125rem] text-muted-foreground">{cost.notes}</p>}
                      <p className="truncate text-[0.8125rem] text-muted-foreground md:hidden">
                        {date}
                        {paid && <> · <SensitiveValue>{t('pages.sharedCosts.youPaidAmount', { amount: paid })}</SensitiveValue></>}
                      </p>
                    </div>
                  </div>
                </td>
                {owedToMe && (
                  <td className={cn(EXTRA_COLUMN, 'text-muted-foreground')}>{paid && <SensitiveValue>{paid}</SensitiveValue>}</td>
                )}
                <td className={AMOUNT_COLUMN}>
                  <span className={cn('block whitespace-nowrap text-[0.9375rem]', owedToMe ? 'text-success' : 'text-destructive')}>
                    <SensitiveValue>{debtText(cost.open_amount, cost.currency)}</SensitiveValue>
                  </span>
                  {cost.open_amount < cost.amount && (
                    <span className="block text-[0.8125rem] text-muted-foreground">
                      <SensitiveValue>{t('pages.sharedCosts.partOf', { amount: debtText(cost.amount, cost.currency) })}</SensitiveValue>
                    </span>
                  )}
                </td>
                {!owedToMe && (
                  <td className="w-11 !text-right">
                    <RowMenu label={name}>
                      <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => onRemove(cost)}>
                        <Trash2 className="mr-2 h-4 w-4" />
                        {t('pages.sharedCosts.removeOwed')}
                      </DropdownMenuItem>
                    </RowMenu>
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

function History({ paybacks, onUndo }: { paybacks: Payback[]; onUndo: (payback: Payback) => void }) {
  const { t, formatDate } = useUser();
  return (
    <section className="mt-9 sm:mt-12">
      <SectionHeading title={t('pages.sharedCosts.history')} count={paybacks.length} />
      {paybacks.length === 0 ? (
        <p className="pt-4 text-sm text-muted-foreground">{t('pages.sharedCosts.noHistory')}</p>
      ) : (
        <table className={TABLE}>
          <thead className="hidden text-[0.8125rem] md:table-header-group">
            <tr>
              <th scope="col" className={DATE_COLUMN}>{t('common.date')}</th>
              <th scope="col">{t('pages.sharedCosts.payment')}</th>
              <th scope="col" className={EXTRA_COLUMN}>{t('pages.sharedCosts.forWhat')}</th>
              <th scope="col" className={AMOUNT_COLUMN}>{t('common.amount')}</th>
              <th className="w-11"><span className="sr-only">{t('common.actions')}</span></th>
            </tr>
          </thead>
          <tbody>
            {paybacks.map((payback) => {
              const date = formatDate(plainDate(payback.paid_on), shortDateOptions(payback.paid_on));
              const labels = payback.labels.join(', ');
              const Icon = payback.transaction_id ? Link2 : Check;
              return (
                <tr key={payback.payback_id}>
                  <td className={cn(DATE_COLUMN, 'text-muted-foreground')}>{date}</td>
                  <td className="pr-4">
                    <div className="flex items-center gap-3">
                      <span aria-hidden="true" className="flex h-[2.125rem] w-[2.125rem] shrink-0 items-center justify-center rounded-[0.5rem] bg-foreground/[0.06] text-foreground/70">
                        <Icon className="h-[1.0625rem] w-[1.0625rem]" strokeWidth={1.75} />
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-[0.9375rem] font-medium">
                          {t(payback.direction === 'received' ? 'pages.sharedCosts.paidBack' : 'pages.sharedCosts.youPaidBack')}
                        </p>
                        <p className="truncate text-[0.8125rem] text-muted-foreground">
                          {payback.transaction_id
                            ? t('pages.sharedCosts.linkedTo', { account: payback.account_name ?? '' })
                            : t('pages.sharedCosts.markedAsPaid')}
                        </p>
                        <p className="truncate text-[0.8125rem] text-muted-foreground md:hidden">{[date, labels].filter(Boolean).join(' · ')}</p>
                      </div>
                    </div>
                  </td>
                  <td className={cn(EXTRA_COLUMN, 'truncate text-muted-foreground')} title={labels}>{labels}</td>
                  <td className={cn(AMOUNT_COLUMN, 'whitespace-nowrap text-[0.9375rem]')}>
                    <SensitiveValue>−{debtText(payback.amount, payback.currency)}</SensitiveValue>
                  </td>
                  <td className="w-11 !text-right">
                    <RowMenu label={`${t('pages.sharedCosts.payment')} ${date}`}>
                      <DropdownMenuItem onClick={() => onUndo(payback)}>
                        <Undo2 className="mr-2 h-4 w-4" />
                        {t('pages.sharedCosts.undoPayment')}
                      </DropdownMenuItem>
                    </RowMenu>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}

function ConfirmDialog({ open, onOpenChange, title, description, action, onConfirm }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  action: string;
  onConfirm: () => void;
}) {
  const { t } = useUser();
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
          <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={onConfirm}>
            {action}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function RenameDialog({ person, open, onOpenChange }: {
  person: SharedPersonDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <RenameForm person={person} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function RenameForm({ person, onClose }: { person: SharedPersonDetail; onClose: () => void }) {
  const { t } = useUser();
  const queryClient = useQueryClient();
  const [name, setName] = useState(person.person_name);
  const rename = useMutation({
    mutationFn: () => sharedCostsApi.renamePerson(person.person_id, name),
    onSuccess: () => {
      invalidateTransactionData(queryClient);
      onClose();
      notify.success(t('pages.sharedCosts.renamed'));
    },
  });
  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('pages.sharedCosts.renameTitle')}</DialogTitle>
        <DialogDescription className="sr-only">{t('pages.sharedCosts.renameTitle')}</DialogDescription>
      </DialogHeader>
      <form noValidate onSubmit={(event) => { event.preventDefault(); if (name.trim() && !rename.isPending) rename.mutate(); }}>
        <div className="space-y-[1.125rem]">
          <FormAlert>{rename.error ? getErrorMessage(rename.error, t('pages.sharedCosts.renameFailed')) : null}</FormAlert>
          <Field htmlFor="person-name" label={t('common.name')}>
            <Input id="person-name" autoComplete="off" maxLength={80} value={name} onChange={(event) => setName(event.target.value)} />
          </Field>
        </div>
        <DialogFooter className="mt-6 sm:gap-2 sm:space-x-0">
          <Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" disabled={!name.trim() || rename.isPending}>
            {rename.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
            {t('common.save')}
          </Button>
        </DialogFooter>
      </form>
    </>
  );
}
