import { useCallback, useState } from 'react';
import { useAuth } from '@/contexts/auth-context';

function read<T extends object>(key: string): Partial<T> {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) ?? '{}');
    return stored && typeof stored === 'object' ? (stored as Partial<T>) : {};
  } catch {
    return {};
  }
}

/** What this person last set in one part of the page, remembered in this browser. Only what they changed is stored. */
export function useSavedSettings<T extends object>(name: string): [Partial<T>, (changes: Partial<T>) => void] {
  const { userId } = useAuth();
  const key = `investments-${name}:${userId}`;
  const [settings, setSettings] = useState<Partial<T>>(() => read<T>(key));

  const update = useCallback((changes: Partial<T>) => {
    setSettings((previous) => {
      const next = { ...previous, ...changes };
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch {
        // Storage is full or blocked: the choice still holds until the page is closed.
      }
      return next;
    });
  }, [key]);

  return [settings, update];
}
