import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { PublicLayout, PublicPageTitle } from '@/components/public/PublicLayout';
import { useAuth } from '@/contexts/auth-context';
import { AI_SETUP_PATH } from '@/lib/mcp';

const primaryButton =
  'inline-flex h-12 items-center rounded-full bg-primary px-6 text-[0.9375rem] font-semibold text-primary-foreground transition-colors hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background';
const secondaryButton =
  'inline-flex h-12 items-center rounded-full border border-foreground/20 px-6 text-[0.9375rem] text-foreground transition-colors hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

// Sample eating-out spending per month (Kč) for the chart in the example chat. September to
// November average 4 100, the "Now" figure of the first cut in the trip plan.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov'];
const EATING_OUT = [2900, 3150, 2800, 3300, 3050, 3600, 3400, 3850, 3950, 4250, 4100];
const AVERAGE = EATING_OUT.reduce((sum, v) => sum + v, 0) / EATING_OUT.length;

const USE_CASES: ReadonlyArray<readonly [string, string]> = [
  ['Understand your money', 'Ask where it went, why a month cost more, or how this year compares with the last. It reads your own numbers and explains them.'],
  ['See it as a chart', 'Spending by month, categories over time, savings progress: describe the chart you want and it draws it from your data.'],
  ['Plan ahead', 'Work out a budget from what you really earn and spend, see how long a savings goal takes, or what a new cost would change.'],
  ['Catch what slips by', 'Subscriptions that crept up, a category that keeps growing, months that went over budget, payments you forgot about.'],
  ['Get your history in', 'Give it a bank export and it imports years of transactions into your categories, asking you about anything unclear first.'],
  ['Keep things tidy', 'Find categories you never use, ones that overlap, and transactions that look filed in the wrong place.'],
];

function Question({ children }: { children: string }) {
  return <p className="max-w-[85%] self-end rounded-2xl bg-muted px-3.5 py-2.5 text-sm leading-relaxed">{children}</p>;
}

function Answer({ children }: { children: ReactNode }) {
  return <p className="text-sm leading-relaxed text-muted-foreground">{children}</p>;
}

function EatingOutChart() {
  const low = 2400;
  const high = 4600;
  const height = 180;
  const y = (value: number) => 10 + ((high - value) / (high - low)) * (height - 10);
  const x = (index: number) => 50 + index * 85;
  const last = EATING_OUT.length - 1;
  return (
    <figure className="rounded-xl border border-border bg-muted/30 p-4 sm:p-5">
      <figcaption className="mb-3 text-[0.8125rem] text-muted-foreground">Eating out by month, 2026 (Kč)</figcaption>
      <svg
        viewBox="-30 0 1000 205"
        className="h-auto w-full"
        role="img"
        aria-label="Line chart of eating out per month on sample data: from about 2 900 Kč in January to 4 100 Kč in November, above the 3 500 Kč average since August."
      >
        {[3000, 4000].map((value) => (
          <g key={value}>
            <line x1={30} x2={950} y1={y(value)} y2={y(value)} className="stroke-border" />
            <text x={24} y={y(value) + 4} textAnchor="end" className="fill-muted-foreground text-[12px]">
              {value.toLocaleString('cs-CZ')}
            </text>
          </g>
        ))}
        <line x1={30} x2={950} y1={y(AVERAGE)} y2={y(AVERAGE)} className="stroke-muted-foreground" strokeWidth={1.2} strokeDasharray="5 5" />
        <text x={950} y={y(AVERAGE) - 6} textAnchor="end" className="fill-muted-foreground text-[12px]">average 3 500</text>
        <polyline
          points={EATING_OUT.map((value, i) => `${x(i)},${y(value)}`).join(' ')}
          fill="none"
          className="stroke-primary"
          strokeWidth={2.5}
          strokeLinejoin="round"
        />
        {EATING_OUT.map((value, i) => (
          <circle key={MONTHS[i]} cx={x(i)} cy={y(value)} r={4} className="fill-primary" />
        ))}
        <text x={x(last)} y={y(EATING_OUT[last]) - 12} textAnchor="middle" className="fill-foreground text-[12px]">4 100</text>
        {MONTHS.map((month, i) => (
          <text key={month} x={x(i)} y={height + 20} textAnchor="middle" className="fill-muted-foreground text-[12px]">
            {month}
          </text>
        ))}
      </svg>
    </figure>
  );
}

/**
 * /ai: the AI assistant (MCP connector) for visitors. Setting it up happens in Profile; this
 * page says what it is for. Examples use sample data.
 */
export default function AiAssistantPage() {
  const { isAuthenticated } = useAuth();

  return (
    <PublicLayout>
      <PublicPageTitle
        title="Your budget, in your AI assistant"
        lead="Connect Claude, ChatGPT or another AI app to Budgeting Dashboard. Ask about your money in plain words, get charts of it, and let it import years of bank history for you. It only sees your own data, and only after you allow it."
      />
      <div className="mt-7 flex flex-wrap gap-2.5">
        {isAuthenticated ? (
          <Link to={AI_SETUP_PATH} className={primaryButton}>Set it up</Link>
        ) : (
          <>
            <Link to="/auth/register" className={primaryButton}>Create account</Link>
            <a href="#connect" className={secondaryButton}>How to connect</a>
          </>
        )}
      </div>

      <section aria-labelledby="ai-ask" className="mt-20">
        <h2 id="ai-ask" className="text-[1.375rem] font-medium tracking-[-0.01em]">What a conversation looks like</h2>
        <div className="mt-6 flex max-w-[46rem] flex-col gap-5 rounded-2xl border border-border p-5 sm:p-7">
          <Question>How am I doing this year?</Question>
          <Answer>
            Through November you earned 572 000 Kč, spent 334 000 Kč (about 30 400 a month, under your 32 000 budget on average) and
            put 198 000 Kč into savings and investments. That leaves about 3 600 Kč of free cash flow a month.
          </Answer>
          <Question>Show me how my eating out changed this year.</Question>
          <EatingOutChart />
          <Answer>It crept up: about 3 000 Kč a month in spring, over 4 000 since September. The average is 3 500 Kč.</Answer>
          <Question>I want to go to Japan in May, about 1 500 €. What should I cut to afford it?</Question>
          <div className="space-y-3 text-sm leading-relaxed text-muted-foreground">
            <p>
              1 500 € is about 37 500 Kč, so 7 500 Kč a month for the next five months. With 3 600 Kč free each month you are 3 900 Kč
              short, so here is where it could come from without touching your savings:
            </p>
            <table className="w-full text-left">
              <caption className="sr-only">Monthly cuts to afford the trip</caption>
              <thead>
                <tr className="text-[0.8125rem]">
                  <th scope="col" className="pb-1.5 font-normal">Cut</th>
                  <th scope="col" className="pb-1.5 text-right font-normal">Now</th>
                  <th scope="col" className="pb-1.5 text-right font-normal">Saves / month</th>
                </tr>
              </thead>
              <tbody className="tabular-nums text-foreground">
                <tr className="border-t border-border"><td className="py-1.5">Eating out down to 2 500 Kč</td><td className="py-1.5 text-right">4 100</td><td className="py-1.5 text-right">1 600</td></tr>
                <tr className="border-t border-border"><td className="py-1.5">Cancel Disney+ and the gym (2 visits since July)</td><td className="py-1.5 text-right">1 250</td><td className="py-1.5 text-right">1 250</td></tr>
                <tr className="border-t border-border"><td className="py-1.5">Shopping and tech down to 1 900 Kč</td><td className="py-1.5 text-right">2 950</td><td className="py-1.5 text-right">1 050</td></tr>
                <tr className="border-t border-foreground/30 font-medium"><td className="py-1.5">Together</td><td /><td className="py-1.5 text-right">3 900</td></tr>
              </tbody>
            </table>
            <p>That gets you to 7 500 Kč a month, and Japan is paid for by May. Want me to turn this into next month&apos;s budget?</p>
          </div>
        </div>
        <p className="mt-3 text-[0.8125rem] text-muted-foreground">An example on sample data.</p>
      </section>

      <section aria-labelledby="ai-can" className="mt-20">
        <h2 id="ai-can" className="text-[1.375rem] font-medium tracking-[-0.01em]">What you can use it for</h2>
        <div className="mt-5 grid gap-x-10 gap-y-7 sm:grid-cols-2 lg:grid-cols-3">
          {USE_CASES.map(([title, text]) => (
            <div key={title}>
              <h3 className="text-[1rem] font-medium">{title}</h3>
              <p className="mt-1.5 text-[0.9375rem] leading-relaxed text-muted-foreground">{text}</p>
            </div>
          ))}
        </div>
      </section>

      <section id="connect" aria-labelledby="ai-connect" className="mt-20 grid scroll-mt-28 gap-8 rounded-2xl border border-border p-6 sm:p-8 md:grid-cols-2">
        <div>
          <h2 id="ai-connect" className="text-[1.375rem] font-medium tracking-[-0.01em]">How to connect</h2>
          <p className="mt-2.5 text-[0.9375rem] leading-relaxed text-muted-foreground">
            Works with any AI app that can add a custom connector (MCP), such as Claude and ChatGPT on their paid plans. You need a
            Budgeting Dashboard account.
          </p>
        </div>
        <ol className="list-decimal space-y-1 pl-5 text-[0.9375rem] leading-relaxed">
          <li>Create an account and sign in.</li>
          <li>Open Profile → AI assistant and copy the connector address.</li>
          <li>Add it as a custom connector in your AI app.</li>
          <li>Allow access on the page it opens. That's it.</li>
        </ol>
      </section>

      <section aria-labelledby="ai-data" className="mt-20 max-w-[46rem]">
        <h2 id="ai-data" className="text-[1.375rem] font-medium tracking-[-0.01em]">Your data</h2>
        <p className="mt-2.5 text-[0.9375rem] leading-relaxed text-muted-foreground">
          Connecting doesn't send anything by itself. Your AI app reads your data only when it needs it in a chat you start, and it
          handles it under that app's own privacy terms. Remove the connector in your AI app to stop access.{' '}
          <Link to="/privacy" className="text-foreground underline decoration-foreground/30 underline-offset-4 hover:decoration-foreground">
            Privacy policy
          </Link>
        </p>
      </section>
    </PublicLayout>
  );
}
