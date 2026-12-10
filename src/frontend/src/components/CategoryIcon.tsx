import { CATEGORY_ICONS, categoryIconName } from '@/lib/category-icons';
import { cn } from '@/lib/utils';

interface CategoryIconProps {
  category: { category_name?: string | null; icon?: string | null; type?: string | null } | null | undefined;
  /** Tile edge in rem; 2 (32 px) in lists. */
  size?: number;
  className?: string;
}

/**
 * The category's icon on a neutral tile -- no per-category colours, so a list of transactions
 * reads as one calm column rather than confetti. Decorative: the category name is always next
 * to it, so it is hidden from screen readers.
 */
export function CategoryIcon({ category, size = 2, className }: CategoryIconProps) {
  const Icon = CATEGORY_ICONS[category ? categoryIconName(category) : 'circle'];
  return (
    <span
      aria-hidden="true"
      className={cn('inline-flex shrink-0 items-center justify-center bg-foreground/[0.06] text-foreground/70', className)}
      style={{ width: `${size}rem`, height: `${size}rem`, borderRadius: `${size * 0.28}rem` }}
    >
      <Icon style={{ width: `${size * 0.5}rem`, height: `${size * 0.5}rem` }} strokeWidth={1.75} />
    </span>
  );
}
