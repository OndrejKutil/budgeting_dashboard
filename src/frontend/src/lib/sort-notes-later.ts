/**
 * "Later" on the page that sorts old notes into merchants: how many notes were left then, on this
 * device. The link to the page stays hidden until there are more, e.g. from an AI import.
 */
const KEY = 'sort_notes_later';

export function postponeSortingNotes(count: number) {
  try {
    localStorage.setItem(KEY, String(count));
  } catch {
    // Private mode or storage full: the link just stays.
  }
}

export function isSortingNotesPostponed(count: number): boolean {
  try {
    return count <= Number(localStorage.getItem(KEY) ?? 0);
  } catch {
    return false;
  }
}
