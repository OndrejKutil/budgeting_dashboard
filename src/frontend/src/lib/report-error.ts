/**
 * Forwards unexpected frontend crashes to the backend (POST /client-errors), which turns them
 * into a developer push notification. No error-tracking service is involved.
 *
 * Best-effort by design: reporting a crash must never cause another one, so every failure is
 * swallowed.
 */

import { ApiError } from '@/lib/api/client';

// Same config as lib/api/client.ts.
const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || '';
const API_KEY = import.meta.env.VITE_API_KEY || '';
const APP_VERSION = import.meta.env.VITE_APP_VERSION || '';

const MAX_MESSAGE_LENGTH = 300;
const MAX_STACK_LENGTH = 1000;

// One report per distinct message per page load: a render loop or a repeating timer would
// otherwise fire the same crash hundreds of times (the backend dedupes too, but not for free).
const reported = new Set<string>();

// Browsers word a failed fetch differently; all of these mean "offline / blocked", not a bug.
const NETWORK_ERROR_PATTERN = /failed to fetch|load failed|networkerror|network request failed/i;
// Benign layout notification some browsers surface as an error event.
const RESIZE_OBSERVER_PATTERN = /ResizeObserver loop/i;

function describe(error: unknown): { message: string; stack?: string } {
  if (error instanceof Error) {
    return { message: error.message || error.name, stack: error.stack };
  }
  if (typeof error === 'string') return { message: error };
  try {
    return { message: JSON.stringify(error) ?? String(error) };
  } catch {
    return { message: String(error) };
  }
}

function shouldIgnore(error: unknown, message: string): boolean {
  // 4xx are expected outcomes (validation, auth, not found) that the UI already handles;
  // 5xx are already alerted on by the backend itself, but a 5xx ApiError that escaped to the
  // top level means the UI didn't handle it, so those are still worth reporting.
  if (error instanceof ApiError && error.status < 500) return true;
  if (error instanceof TypeError && NETWORK_ERROR_PATTERN.test(message)) return true;
  return RESIZE_OBSERVER_PATTERN.test(message);
}

/**
 * Report an error to the backend. `hint` is extra context such as a React component stack.
 * Does nothing in dev builds, for duplicates, and for the noise filtered by `shouldIgnore`.
 */
export function reportError(error: unknown, hint?: string): void {
  try {
    if (import.meta.env.DEV) return;

    const { message, stack } = describe(error);
    if (!message || shouldIgnore(error, message)) return;

    const key = message.slice(0, MAX_MESSAGE_LENGTH);
    if (reported.has(key)) return;
    reported.add(key);

    const body = {
      message: key,
      stack: [hint, stack].filter(Boolean).join('\n').slice(0, MAX_STACK_LENGTH) || undefined,
      // pathname only: the query string can carry tokens (e.g. OAuth callbacks)
      page: window.location.pathname,
      app_version: APP_VERSION || undefined,
    };

    // keepalive lets the request outlive a page that's already unloading or reloading after
    // the crash.
    void fetch(`${API_BASE_URL}/client-errors/`, {
      method: 'POST',
      headers: { 'X-API-KEY': API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Reporting is best-effort, see the file comment.
  }
}
