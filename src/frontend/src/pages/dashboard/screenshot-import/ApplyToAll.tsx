import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { AccountSelect } from '@/components/AccountSelect';
import { TagMultiSelect } from '@/components/TagMultiSelect';
import { CategorySelectItems } from '@/components/import/CategorySelectItems';
import { useUser } from '@/contexts/user-context';
import type { Account, Category, SavingsFund, Tag } from '@/lib/api/types';
import { EMPTY_BULK, KEEP, NO_FUND, type BulkEdit } from './draft';

interface Props {
  accounts: Account[];
  categories: Category[];
  funds: SavingsFund[];
  tags: Tag[];
  onApply: (bulk: BulkEdit) => void;
}

/** One set of values for every draft at once; fields left alone stay as they are on each draft. */
export function ApplyToAll({ accounts, categories, funds, tags, onApply }: Props) {
  const { t } = useUser();
  const [bulk, setBulk] = useState<BulkEdit>(EMPTY_BULK);

  const bulkIsEmpty =
    bulk.account_id_fk === KEEP &&
    bulk.category_id_fk === KEEP &&
    bulk.savings_fund_id_fk === KEEP &&
    bulk.tags.length === 0 &&
    bulk.new_tag_names.length === 0;

  const apply = () => {
    onApply(bulk);
    setBulk(EMPTY_BULK);
  };

  return (
    <div className="border-b border-border py-6">
      <h3 className="text-[0.9375rem]">{t('pages.screenshotImport.applyToAllTitle')}</h3>
      <p className="mt-0.5 text-[0.8125rem] text-muted-foreground">{t('pages.screenshotImport.applyToAllHint')}</p>
      <div className="mt-4 grid grid-cols-1 gap-x-8 gap-y-5 sm:grid-cols-2 xl:grid-cols-4">
        <Field htmlFor="bulk-account" label={t('common.account')}>
          <AccountSelect
            id="bulk-account"
            accounts={accounts}
            value={bulk.account_id_fk}
            onValueChange={(value) => setBulk((b) => ({ ...b, account_id_fk: value }))}
            placeholder={t('pages.screenshotImport.keepAsIs')}
          />
        </Field>
        <Field htmlFor="bulk-category" label={t('common.category')}>
          <Select value={bulk.category_id_fk} onValueChange={(value) => setBulk((b) => ({ ...b, category_id_fk: value }))}>
            <SelectTrigger id="bulk-category">
              <SelectValue placeholder={t('pages.screenshotImport.keepAsIs')} />
            </SelectTrigger>
            <SelectContent>
              <CategorySelectItems categories={categories} t={t} />
            </SelectContent>
          </Select>
        </Field>
        <Field htmlFor="bulk-fund" label={t('pages.transactions.savingsFundOptional')}>
          <Select value={bulk.savings_fund_id_fk} onValueChange={(value) => setBulk((b) => ({ ...b, savings_fund_id_fk: value }))}>
            <SelectTrigger id="bulk-fund">
              <SelectValue placeholder={t('pages.screenshotImport.keepAsIs')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_FUND}>{t('common.none')}</SelectItem>
              {funds.map((fund) => (
                <SelectItem key={fund.savings_funds_id_pk} value={fund.savings_funds_id_pk}>
                  {fund.fund_name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field htmlFor="bulk-tags" label={t('pages.transactions.tags')}>
          <TagMultiSelect
            id="bulk-tags"
            tags={tags}
            value={bulk.tags}
            onChange={(ids) => setBulk((b) => ({ ...b, tags: ids }))}
            pendingNames={bulk.new_tag_names}
            onPendingNamesChange={(names) => setBulk((b) => ({ ...b, new_tag_names: names }))}
            pendingLabel={t('pages.screenshotImport.newTag')}
          />
        </Field>
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <Button type="button" variant="ghost" disabled={bulkIsEmpty} onClick={() => setBulk(EMPTY_BULK)}>
          {t('common.cancel')}
        </Button>
        <Button type="button" variant="outline" disabled={bulkIsEmpty} onClick={apply}>
          {t('pages.screenshotImport.applyToAllButton')}
        </Button>
      </div>
    </div>
  );
}
