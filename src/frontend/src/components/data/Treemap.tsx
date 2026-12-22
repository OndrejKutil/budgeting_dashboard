import { useElementWidth, useRootScale } from '@/components/data/chart-geometry';
import { treemap } from '@/lib/treemap';
import { cn } from '@/lib/utils';

export interface TreemapItem {
  key: string;
  label: string;
  /** Above zero, on any scale. */
  value: number;
  /** The value as shown. */
  text: string;
  /** Tailwind classes for the tile's fill and for text on it. */
  className: string;
}

/** In rem. */
const HEIGHT = 15;
/** The smallest tile that still fits its name, in rem. */
const NAMED = { width: 5.25, height: 3.75 };

/** Tiles sized by value. The ones too small for a name are named under the chart. */
export function Treemap({ items, ariaLabel }: { items: TreemapItem[]; ariaLabel: string }) {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const rem = useRootScale() * 16;
  const tiles = treemap(items.map((item) => item.value), width, HEIGHT * rem);
  const named = (index: number) => tiles[index].width >= NAMED.width * rem && tiles[index].height >= NAMED.height * rem;
  const unnamed = width > 0 ? items.filter((_, index) => !named(index)) : [];

  return (
    <div>
      <div
        ref={ref}
        role="img"
        aria-label={`${ariaLabel}: ${items.map((item) => `${item.label} ${item.text}`).join(', ')}`}
        className="relative -mx-px"
        style={{ height: `${HEIGHT}rem` }}
      >
        {width > 0 && items.map((item, index) => (
          <div
            key={item.key}
            title={`${item.label} ${item.text}`}
            className="absolute p-px transition-all duration-200 motion-reduce:transition-none"
            style={{ left: tiles[index].x, top: tiles[index].y, width: tiles[index].width, height: tiles[index].height }}
          >
            <div className={cn('h-full overflow-hidden rounded-[0.5rem] text-sm leading-snug', item.className)}>
              {named(index) && (
                <div className="px-3 py-2.5">
                  <div className="break-words font-medium">{item.label}</div>
                  <div className="tabular-nums">{item.text}</div>
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
      {unnamed.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-1.5 text-sm" aria-hidden="true">
          {unnamed.map((item) => (
            <li key={item.key} className="inline-flex items-center gap-2">
              <span className={cn('h-2.5 w-2.5 rounded-[0.1875rem]', item.className)} />
              {item.label}
              <span className="tabular-nums text-muted-foreground">{item.text}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
