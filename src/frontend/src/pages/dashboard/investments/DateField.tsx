import { useState } from 'react';
import { Calendar as CalendarIcon } from 'lucide-react';
import { Calendar } from '@/components/ui/calendar';
import { fieldLine } from '@/components/ui/field-line';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useUser } from '@/contexts/user-context';
import { toLocalDateString } from '@/lib/dates';
import { cn } from '@/lib/utils';

/** Date picker for a day up to today, as YYYY-MM-DD. */
export function DateField({ id, value, onChange }: { id: string; value: string; onChange: (value: string) => void }) {
  const { formatDate } = useUser();
  const [open, setOpen] = useState(false);
  // Noon, so no time zone moves it to the day before.
  const selected = new Date(`${value}T12:00:00`);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          id={id}
          type="button"
          className={cn('flex h-[2.625rem] w-full items-center justify-between gap-2 text-left text-base md:text-[0.9375rem]', fieldLine)}
        >
          <span className="truncate">{formatDate(selected, { dateStyle: 'medium' })}</span>
          <CalendarIcon className="h-4 w-4 shrink-0 opacity-60" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar
          mode="single"
          selected={selected}
          defaultMonth={selected}
          onSelect={(date) => {
            if (date) onChange(toLocalDateString(date));
            setOpen(false);
          }}
          disabled={(date) => date > new Date() || date < new Date('1900-01-01')}
          initialFocus
        />
      </PopoverContent>
    </Popover>
  );
}
