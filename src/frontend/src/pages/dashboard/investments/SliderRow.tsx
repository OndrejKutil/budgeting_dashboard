import type { CSSProperties } from 'react';
import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { cn } from '@/lib/utils';

interface SliderRowProps {
  label: string;
  /** The value as shown and as read out by a screen reader. */
  text: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
  sensitive?: boolean;
}

// Drawn by hand: the browser's own track turns nearly black next to amber in the light theme.
const TRACK =
  'appearance-none bg-transparent [--track:linear-gradient(to_right,hsl(var(--primary))_var(--filled),hsl(var(--foreground)/0.2)_var(--filled))] '
  + '[&::-webkit-slider-runnable-track]:h-1.5 [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:[background-image:var(--track)] '
  + '[&::-webkit-slider-thumb]:-mt-[0.3125rem] [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-primary '
  + '[&::-moz-range-track]:h-1.5 [&::-moz-range-track]:rounded-full [&::-moz-range-track]:[background-image:var(--track)] '
  + '[&::-moz-range-thumb]:h-4 [&::-moz-range-thumb]:w-4 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-primary';

export function SliderRow({ label, text, value, min, max, step, onChange, sensitive = false }: SliderRowProps) {
  const share = max > min ? (value - min) / (max - min) : 0;

  return (
    <label className="flex flex-col gap-0.5">
      <span className="flex items-baseline justify-between gap-3 text-sm text-muted-foreground">
        {label}
        <span className="whitespace-nowrap text-xl font-light text-foreground">
          <SensitiveValue disabled={!sensitive}>{text}</SensitiveValue>
        </span>
      </span>
      <input
        type="range"
        aria-label={label}
        aria-valuetext={text}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        // The thumb's middle travels from half its width to half its width before the end.
        style={{ '--filled': `calc(0.5rem + ${share} * (100% - 1rem))` } as CSSProperties}
        className={cn(TRACK, 'm-0 h-8 w-full cursor-pointer rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring')}
      />
    </label>
  );
}
