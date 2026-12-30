import { useState } from 'react';
import libraries from 'virtual:third-party-licenses';
import { PublicLayout, PublicPageTitle } from '@/components/public/PublicLayout';

export default function LicencesPage() {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const wanted = query.trim().toLowerCase();
  const shown = libraries.filter((library) => library.name.toLowerCase().includes(wanted));

  return (
    <PublicLayout showCta={false}>
      <PublicPageTitle
        title="Third-party licences"
        lead={`The app in your browser is built with ${libraries.length} open source libraries. Thank you to the people who make them.`}
      />

      <div className="mt-10 max-w-[48rem]">
        <label htmlFor="library-search" className="mb-2 block text-sm text-muted-foreground">Find a library</label>
        <input
          id="library-search"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          autoComplete="off"
          spellCheck={false}
          className="h-12 w-full rounded-xl border border-border bg-card px-4 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />

        <ul className="mt-4 border-t border-border">
          {shown.map((library) => {
            const id = `${library.name} ${library.version}`;
            const expanded = open === id;
            return (
              <li key={id} className="border-b border-border">
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => setOpen(expanded ? null : id)}
                  className="flex min-h-14 w-full flex-col justify-center gap-0.5 rounded-sm py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:flex-row sm:items-center sm:justify-between sm:gap-4"
                >
                  <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{library.name}</span>
                  <span className="shrink-0 text-sm text-muted-foreground">{library.version} · {library.licence}</span>
                </button>
                {expanded && (
                  <div className="mb-4 whitespace-pre-wrap rounded-xl bg-card p-4 text-[0.8125rem] leading-relaxed text-foreground/75 [overflow-wrap:anywhere]">
                    {library.notice}
                  </div>
                )}
              </li>
            );
          })}
        </ul>

        {shown.length === 0 && (
          <p role="status" className="mt-4 text-muted-foreground">No library matches “{query.trim()}”.</p>
        )}

        <p className="mt-5 text-[0.9375rem]">
          <a
            href="/third-party-licenses.txt"
            className="rounded-sm underline decoration-foreground/30 underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Download all notices as a text file
          </a>
        </p>
      </div>
    </PublicLayout>
  );
}
