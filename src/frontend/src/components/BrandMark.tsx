/** The logo without its tile: a month's income splitting into what is spent and what is left. */
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg viewBox="200 160 624 700" className={className} aria-hidden="true">
      <path d="M300 236C540 236 540 176 812 176V424C540 424 540 500 300 500Z" className="fill-foreground/40" />
      <path d="M300 524C540 524 540 640 812 640V848C540 848 540 788 300 788Z" fill="hsl(var(--primary))" />
      <rect x="212" y="236" width="88" height="552" rx="16" className="fill-foreground" />
    </svg>
  );
}
