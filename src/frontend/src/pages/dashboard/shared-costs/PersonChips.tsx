import type { SharedPerson } from '@/lib/api/types';

/** Known people under a name field, so a name already on the list isn't typed again. */
export function PersonChips({ people, onPick }: { people: SharedPerson[]; onPick: (person: SharedPerson) => void }) {
  if (people.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-2 pt-1">
      {people.map((person) => (
        <button
          key={person.person_id}
          type="button"
          // Keeps focus in the name field until the click lands, so its blur doesn't remove this button.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onPick(person)}
          className="min-h-8 rounded-full bg-foreground/[0.08] px-3 text-[0.8125rem] transition-colors hover:bg-foreground/[0.14] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {person.person_name}
        </button>
      ))}
    </div>
  );
}
