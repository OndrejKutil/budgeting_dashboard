import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { PublicLayout, PublicPageTitle } from '@/components/public/PublicLayout';
import { CONTACT_EMAIL, GITHUB_PROFILE } from '@/components/public/PublicFooter';

interface Shot {
  src: string;
  alt: string;
  caption: string;
}

interface Stage {
  period: string;
  title: string;
  text: string;
  shots: Shot[];
}

/** The app's major looks, oldest first. Pictures are in public/journey/, 1600 px wide WebP. */
const JOURNEY: Stage[] = [
  {
    period: '2025',
    title: 'A Python dashboard',
    text: 'It started in summer 2025 as a Python app with Plotly charts on top of a FastAPI backend and Supabase. White cards, coloured numbers and a chart for everything I wanted to see.',
    shots: [
      {
        src: '/journey/2025-python.webp',
        alt: 'The first Python version: white cards with yearly income, expenses, savings and investments over two bar charts.',
        caption: 'Yearly analytics, August 2025',
      },
    ],
  },
  {
    period: '2026',
    title: 'Rebuilt in React',
    text: 'In January 2026 the frontend was rewritten in React with a dark design and a sidebar. Over the year it gained budgets, more currencies, a phone layout, a light theme and an orange palette.',
    shots: [
      {
        src: '/journey/2026-01-react.webp',
        alt: 'The first React version: dark teal design with a sidebar and monthly figures in cards.',
        caption: 'Monthly analytics, January 2026',
      },
      {
        src: '/journey/2026-09-react.webp',
        alt: 'The React version in September 2026: orange highlights, a sidebar and a daily spending chart.',
        caption: 'Monthly analytics, September 2026',
      },
    ],
  },
  {
    period: 'Since November 2026',
    title: 'The glass redesign',
    text: 'In November 2026 every page was redrawn: a glass top bar in place of the sidebar, a dock on phones, quieter pages with fewer boxes, and figures set against a usual month. The iPhone app and widgets followed soon after.',
    shots: [
      {
        src: '/journey/2026-12-glass.webp',
        alt: 'The current version: a glass top bar, large light figures and a chart of the month’s spending with where it is heading.',
        caption: 'Monthly analytics, December 2026',
      },
    ],
  },
];

const inlineLink =
  'text-foreground underline decoration-foreground/30 underline-offset-4 transition-colors hover:decoration-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

export default function AboutPage() {
  // Lazy-loaded page: redo the browser's jump to #journey once the section exists.
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (id) document.getElementById(id)?.scrollIntoView();
  }, []);

  return (
    <PublicLayout>
      <PublicPageTitle
        title="About Budgeting Dashboard"
        lead="Budgeting Dashboard is a personal finance analytics project built by Ondřej Kutil. It turns income, expenses, savings, investments and cash flow into a clear monthly picture without hiding the logic behind the numbers."
      />

      <div className="mt-12 grid max-w-[60rem] gap-x-14 gap-y-10 border-t border-border pt-8 md:grid-cols-2">
        <section>
          <h2 className="text-[1.125rem] font-medium">Why it exists</h2>
          <p className="mt-2 text-[0.9375rem] leading-relaxed text-muted-foreground">
            Many budgeting apps never worked the way I wanted. I wanted clearer control over the calculations, the
            freedom to shape the workflow around my own habits, and the security of understanding exactly how my data
            is stored and used.
          </p>
          <p className="mt-3 text-[0.9375rem] leading-relaxed text-muted-foreground">
            The app keeps income, expenses, transfers, savings, investments and cash flow separate, so the monthly
            result is easier to understand and trust.
          </p>
        </section>
        <section>
          <h2 className="text-[1.125rem] font-medium">Project status</h2>
          <p className="mt-2 text-[0.9375rem] leading-relaxed text-muted-foreground">
            This is a free personal project. It is functional, but it should be treated as an actively developed
            application rather than commercial finance software.
          </p>
          <h2 className="mt-8 text-[1.125rem] font-medium">Contact</h2>
          <p className="mt-2 text-[0.9375rem] leading-relaxed text-muted-foreground">
            Email{' '}
            <a href={`mailto:${CONTACT_EMAIL}`} className={inlineLink}>
              {CONTACT_EMAIL}
            </a>
            , or find the code on{' '}
            <a href={GITHUB_PROFILE} target="_blank" rel="noreferrer" className={inlineLink}>
              GitHub
            </a>
            . The formulas behind every figure are on{' '}
            <Link to="/how-it-works" className={inlineLink}>
              How it works
            </Link>
            .
          </p>
        </section>
      </div>

      <section id="journey" aria-labelledby="journey-title" className="mt-20 scroll-mt-28">
        <div className="max-w-[42rem]">
          <h2 id="journey-title" className="text-[1.75rem] font-light tracking-[-0.03em]">
            How it got here
          </h2>
          <p className="mt-2 text-[0.9375rem] leading-relaxed text-muted-foreground">
            The same app in three looks. Every change since the React version is on{' '}
            <Link to="/changelog" className={inlineLink}>
              What's new
            </Link>
            .
          </p>
        </div>

        <ol className="mt-10">
          {JOURNEY.map((stage) => (
            <li key={stage.title} className="grid gap-x-14 gap-y-5 border-t border-border py-10 lg:grid-cols-[18rem_1fr]">
              <div>
                <p className="text-[0.8125rem] text-muted-foreground">{stage.period}</p>
                <h3 className="mt-1 text-[1.125rem] font-medium">{stage.title}</h3>
                <p className="mt-2 text-[0.9375rem] leading-relaxed text-muted-foreground">{stage.text}</p>
              </div>
              <div className="flex flex-col gap-6">
                {stage.shots.map((shot) => (
                  <figure key={shot.src}>
                    <a href={shot.src} target="_blank" rel="noreferrer" className="block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                      <img
                        src={shot.src}
                        alt={shot.alt}
                        width={1600}
                        height={900}
                        loading="lazy"
                        decoding="async"
                        className="aspect-[16/9] w-full rounded-xl border border-foreground/10 bg-background-secondary object-cover object-top"
                      />
                    </a>
                    <figcaption className="mt-2 text-[0.8125rem] text-muted-foreground">{shot.caption}</figcaption>
                  </figure>
                ))}
              </div>
            </li>
          ))}
        </ol>
      </section>
    </PublicLayout>
  );
}
