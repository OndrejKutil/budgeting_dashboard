/**
 * Whether the main pointer is a finger, where focusing a text field opens the keyboard. Read at the
 * moment of asking, so it is right on a component's first render too.
 */
export function isTouchScreen(): boolean {
  return window.matchMedia('(pointer: coarse)').matches;
}

/** For `onOpenAutoFocus`: on a touch screen focus the panel itself, so the choices are seen before any keyboard. */
export function focusPanelOnTouch(event: Event): void {
  if (!isTouchScreen()) return;
  event.preventDefault();
  (event.currentTarget as HTMLElement | null)?.focus({ preventScroll: true });
}
