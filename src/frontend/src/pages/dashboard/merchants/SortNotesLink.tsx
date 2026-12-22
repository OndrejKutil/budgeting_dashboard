import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';

import { MERCHANTS_PATH } from '@/components/layout/nav-config';
import { useUser } from '@/contexts/user-context';
import { merchantsApi } from '@/lib/api/endpoints';
import { isSortingNotesPostponed, postponeSortingNotes } from '@/lib/sort-notes-later';
import { OLD_NOTES_KEY } from './helpers';

/** One quiet line on Transactions, shown only while old notes could still become merchants. */
export function SortNotesLink() {
  const { t } = useUser();
  const [hidden, setHidden] = useState(false);
  const { data: notes = [] } = useQuery({ queryKey: OLD_NOTES_KEY, queryFn: merchantsApi.getOldNotes });
  const count = notes.filter((note) => note.merchant).length;
  if (hidden || count === 0 || isSortingNotesPostponed(count)) return null;

  const linkClass =
    'rounded-sm underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
  return (
    <p className="flex flex-wrap items-center gap-x-4 text-[0.8125rem] text-muted-foreground">
      <Link to={`${MERCHANTS_PATH}/sort`} className={`${linkClass} text-foreground underline decoration-foreground/30`}>
        {t('pages.merchants.sortTitle')}
      </Link>
      <button
        type="button"
        className={linkClass}
        onClick={() => {
          postponeSortingNotes(count);
          setHidden(true);
        }}
      >
        {t('pages.merchants.later')}
      </button>
    </p>
  );
}
