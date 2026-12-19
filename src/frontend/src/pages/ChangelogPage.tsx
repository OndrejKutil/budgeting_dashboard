import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { PublicLayout, PublicPageTitle } from '@/components/public/PublicLayout';
import { GITHUB_REPO } from '@/components/public/PublicFooter';
import { CHANGELOG, type ChangeKind, type Release } from '@/content/changelog';
import { markChangelogSeen } from '@/lib/changelog-seen';
import { cn } from '@/lib/utils';

/** Releases shown open; older ones are folded under one toggle. */
const OPEN_COUNT = 3;

const KIND_LABEL: Record<ChangeKind, string> = { new: 'New', improved: 'Improved', fixed: 'Fixed' };
const KIND_CLASS: Record<ChangeKind, string> = {
  new: 'text-primary',
  improved: 'text-foreground/70',
  fixed: 'text-muted-foreground',
};

const inlineLink =
  'text-foreground underline decoration-foreground/30 underline-offset-4 transition-colors hover:decoration-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

function formatDate(iso: string) {
  return new Date(`${iso}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
}

function ReleaseBlock({ release }: { release: Release }) {
  return (
    <section
      aria-labelledby={`v${release.version}`}
      className="grid gap-x-14 gap-y-3 border-t border-border py-8 md:grid-cols-[11rem_1fr]"
    >
      <div>
        <p id={`v${release.version}`} className="text-[1.125rem] font-medium tabular-nums">
          {release.version}
        </p>
        <p className="mt-1 text-[0.875rem] text-muted-foreground">
          <time dateTime={release.date}>{formatDate(release.date)}</time>
        </p>
      </div>
      <div className="max-w-[42rem]">
        <h2 className="text-[1.125rem] font-medium">{release.title}</h2>
        <ul className="mt-3 flex flex-col gap-2.5">
          {release.changes.map((change) => (
            <li key={change.text} className="grid grid-cols-[4.25rem_1fr] gap-3 sm:grid-cols-[5.5rem_1fr] text-[0.9375rem] leading-relaxed">
              <span className={cn('pt-px text-[0.8125rem] font-medium', KIND_CLASS[change.kind])}>
                {KIND_LABEL[change.kind]}
              </span>
              <span className="text-muted-foreground">{change.text}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

export default function ChangelogPage() {
  useEffect(() => {
    markChangelogSeen();
  }, []);

  const open = CHANGELOG.slice(0, OPEN_COUNT);
  const folded = CHANGELOG.slice(OPEN_COUNT);

  return (
    <PublicLayout showCta={false}>
      <PublicPageTitle
        title="What's new"
        lead={
          <>
            Every update that changed what you can see or do in the app, newest first. For how it looked before, see{' '}
            <Link to="/about#journey" className={inlineLink}>
              the journey
            </Link>{' '}
            on the About page.
          </>
        }
      />

      <div className="mt-12">
        {open.map((release) => (
          <ReleaseBlock key={release.version} release={release} />
        ))}

        {folded.length > 0 && (
          <details className="group border-t border-border">
            <summary className="flex cursor-pointer list-none items-center gap-2 py-6 text-[0.9375rem] text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
              <ChevronRight className="h-4 w-4 transition-transform group-open:rotate-90" aria-hidden />
              Earlier versions ({folded[folded.length - 1].version} to {folded[0].version})
            </summary>
            {folded.map((release) => (
              <ReleaseBlock key={release.version} release={release} />
            ))}
          </details>
        )}

        <p className="border-t border-border pt-8 text-[0.875rem] text-muted-foreground">
          Older history, from before the React version, is in the{' '}
          <a href={`${GITHUB_REPO}/commits/main`} target="_blank" rel="noreferrer" className={inlineLink}>
            commit log on GitHub
          </a>
          .
        </p>
      </div>
    </PublicLayout>
  );
}
