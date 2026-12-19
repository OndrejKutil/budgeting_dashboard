import { useSyncExternalStore } from 'react';
import { LATEST_VERSION } from '@/content/changelog';

/** localStorage key holding the newest changelog version this browser has opened. */
const SEEN_KEY = 'changelog_seen_version';
const EVENT = 'changelog-seen';

function read(): string | null {
  try {
    return localStorage.getItem(SEEN_KEY);
  } catch {
    return null;
  }
}

function subscribe(onChange: () => void) {
  window.addEventListener(EVENT, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
}

/** Marks the newest release as seen, so the "What's new" dot goes away. */
export function markChangelogSeen() {
  try {
    if (read() === LATEST_VERSION) return;
    localStorage.setItem(SEEN_KEY, LATEST_VERSION);
    window.dispatchEvent(new Event(EVENT));
  } catch {
    // Private mode or storage full: the dot just stays.
  }
}

/** True while the newest release hasn't been opened on this device yet. */
export function useHasUnseenChangelog(): boolean {
  const seen = useSyncExternalStore(subscribe, read, () => LATEST_VERSION);
  return !!LATEST_VERSION && seen !== LATEST_VERSION;
}
