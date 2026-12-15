/**
 * Where to go after signing in, when sign-in interrupted something (today: the OAuth consent
 * page, reached from an app like Claude while signed out). `RequireAuth` remembers the page it
 * redirected away from; the login page and the GitHub/Google callback go back there.
 *
 * Kept in sessionStorage with a time limit rather than cleared on read: the login page reads
 * it from more than one place, and an abandoned sign-in must not send a later, ordinary sign-in
 * to a stale page. Supabase's authorization requests expire after 10 minutes anyway.
 */

const KEY = 'post_login_redirect';
const MAX_AGE_MS = 10 * 60 * 1000;
const DEFAULT_TARGET = '/dashboard';

export function rememberPostLoginTarget(path: string): void {
  sessionStorage.setItem(KEY, JSON.stringify({ path, at: Date.now() }));
}

export function forgetPostLoginTarget(): void {
  sessionStorage.removeItem(KEY);
}

/** The remembered page if it's recent and on this site, else the dashboard. */
export function postLoginTarget(): string {
  try {
    const stored = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as { path?: unknown; at?: unknown } | null;
    if (
      stored &&
      typeof stored.path === 'string' &&
      typeof stored.at === 'number' &&
      Date.now() - stored.at < MAX_AGE_MS &&
      // Same-site paths only: "//evil.com" and "/\evil.com" are protocol-relative URLs.
      stored.path.startsWith('/') &&
      !stored.path.startsWith('//') &&
      !stored.path.startsWith('/\\')
    ) {
      return stored.path;
    }
  } catch {
    // Unparseable leftovers fall through to the default.
  }
  return DEFAULT_TARGET;
}
