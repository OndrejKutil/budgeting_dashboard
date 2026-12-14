import { toast } from 'sonner';

/**
 * The single way to show a transient success/error message.
 *
 * Thin wrapper over Sonner so every call site gets the same rules:
 * - success/info are compact and short-lived (they never need to be read twice);
 * - errors stay until dismissed (close button is on by default via the Toaster) and are
 *   deduplicated: identical errors share an id, so a burst of the same failure shows one toast;
 * - a toast with an action (e.g. Undo) lives for the length of that action's window.
 */

/** Default lifetime of a success/info toast. */
export const NOTIFY_DURATION_MS = 2500;
/** Default lifetime of a toast that carries an action (the user needs time to reach it). */
export const NOTIFY_ACTION_DURATION_MS = 6000;

export interface NotifyOptions {
  description?: string;
  action?: { label: string; onClick: () => void };
  /** Re-using an id replaces the toast with that id instead of stacking a new one. */
  id?: string | number;
  duration?: number;
}

function build(opts: NotifyOptions = {}, fallbackDuration: number) {
  const { description, action, id, duration } = opts;
  return {
    description,
    id,
    duration: duration ?? (action ? Math.max(fallbackDuration, NOTIFY_ACTION_DURATION_MS) : fallbackDuration),
    action: action && { label: action.label, onClick: action.onClick },
  };
}

export const notify = {
  success: (title: string, opts?: NotifyOptions) => toast.success(title, build(opts, NOTIFY_DURATION_MS)),
  info: (title: string, opts?: NotifyOptions) => toast.info(title, build(opts, NOTIFY_DURATION_MS)),
  error: (title: string, opts?: NotifyOptions) => {
    const { description, action, id, duration } = opts ?? {};
    return toast.error(title, {
      description,
      // Same title + description => same toast, however many times it fires.
      id: id ?? `error:${title}:${description ?? ''}`,
      duration: duration ?? Infinity,
      closeButton: true,
      action: action && { label: action.label, onClick: action.onClick },
    });
  },
  dismiss: (id?: string | number) => toast.dismiss(id),
};
