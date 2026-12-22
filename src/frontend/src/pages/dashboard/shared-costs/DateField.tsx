import { useState } from 'react';
import { Calendar as CalendarIcon } from 'lucide-react';
import { Calendar } from '@/components/ui/calendar';
import { Field } from '@/components/ui/field';
import { fieldLine } from '@/components/ui/field-line';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useUser } from '@/contexts/user-context';
import { toLocalDateString } from '@/lib/dates';
import { cn } from '@/lib/utils';
import { plainDate } from './helpers';

/** When something was paid: a plain YYYY-MM-DD, today at the latest. */
export function DateField({ id, value, onChange }: { id: string; value: string; onChange: (date: string) => void }) {
  const { t, formatDate } = useUser();
  const [open, setOpen] = useState(false);
  return (
    <Field htmlFor={id} label={t('common.date')}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            id={id}
            type="button"
            className={cn('flex h-[2.625rem] w-full items-center justify-between gap-2 text-left text-base md:text-[0.9375rem]', fieldLine)}
          >
            <span className="truncate">{formatDate(plainDate(value), { dateStyle: 'medium' })}</span>
            <CalendarIcon className="h-4 w-4 shrink-0 opacity-60" aria-hidden="true" />
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-auto p-0" align="start">
          <Calendar
            mode="single"
            selected={plainDate(value)}
            defaultMonth={plainDate(value)}
            onSelect={(date) => {
              if (!date) return;
              onChange(toLocalDateString(date));
              setOpen(false);
            }}
            disabled={(date) => date > new Date()}
            initialFocus
          />
        </PopoverContent>
      </Popover>
    </Field>
  );
}
