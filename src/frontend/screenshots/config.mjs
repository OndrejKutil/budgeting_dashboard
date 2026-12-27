// What the PR screenshot job captures. See README.md.

/** The app's clock is frozen here, so dates, "this month" and charts are the same on every run. */
export const TODAY = '2026-10-15T10:00:00';

/**
 * Themes captured on every PR. Light is added on a PR that has the label in LIGHT_LABEL.
 * To capture light on every PR, set this to ['dark', 'light'].
 */
export const THEMES = ['dark'];
export const LIGHT_LABEL = 'screenshots: light';

/** Sizes. `browser` is the Playwright engine: WebKit is what the iOS app's web view uses. */
export const VIEWPORTS = [
  { name: 'desktop', browser: 'chromium', width: 1440, height: 900, deviceScaleFactor: 1 },
  { name: 'iphone', browser: 'webkit', width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
];

/** Pages, in the order they appear in the PR comment. `auth: true` pages get a fake logged-in session. */
export const PAGES = [
  { name: 'Landing', path: '/' },
  { name: 'Login', path: '/auth/login' },
  { name: 'Register', path: '/auth/register' },
  { name: 'How it works', path: '/how-it-works' },
  { name: 'AI assistant', path: '/ai' },
  { name: 'FAQ', path: '/faq' },
  { name: 'About', path: '/about' },
  { name: "What's new", path: '/changelog' },
  { name: 'Overview', path: '/dashboard', auth: true },
  { name: 'Transactions', path: '/dashboard/transactions', auth: true },
  { name: 'Merchant', path: '/dashboard/merchants/Billa', auth: true },
  { name: 'Sort old notes', path: '/dashboard/merchants/sort', auth: true },
  { name: 'Recurring', path: '/dashboard/recurring', auth: true },
  { name: 'Shared costs', path: '/dashboard/shared-costs', auth: true },
  { name: 'Shared costs person', path: '/dashboard/shared-costs/p-tomas', auth: true },
  { name: 'Accounts', path: '/dashboard/accounts', auth: true },
  { name: 'Categories', path: '/dashboard/categories', auth: true },
  { name: 'Funds', path: '/dashboard/funds', auth: true },
  { name: 'Budget', path: '/dashboard/budget-maker', auth: true },
  { name: 'Monthly analytics', path: '/dashboard/analytics/monthly', auth: true },
  { name: 'Yearly analytics', path: '/dashboard/analytics/yearly', auth: true },
  { name: 'Emergency fund', path: '/dashboard/analytics/emergency-fund', auth: true },
  { name: 'Cash flow', path: '/dashboard/analytics/cashflow', auth: true },
  { name: 'Dividend calculator', path: '/dashboard/dividend-calculator', auth: true },
  { name: 'Investments', path: '/dashboard/investments', auth: true },
  { name: 'Investments performance', path: '/dashboard/investments?tab=performance', auth: true },
  { name: 'Investments holdings', path: '/dashboard/investments?tab=holdings', auth: true },
  { name: 'Investments what to buy', path: '/dashboard/investments?tab=holdings&view=buy', auth: true },
  { name: 'Investments forecast', path: '/dashboard/investments?tab=forecast', auth: true },
  {
    name: 'Investments modeling', path: '/dashboard/investments?tab=modeling', auth: true,
    // The idea a person would have saved in their browser; without it the tab is empty.
    storage: {
      'investments-modeling:00000000-0000-4000-8000-000000000001': {
        currency: 'CZK',
        stocks: [
          { symbol: 'AAPL', name: 'Apple', exchange: 'NASDAQ', amount: 20000 },
          { symbol: 'ASML.AS', name: 'ASML', exchange: 'Amsterdam', amount: 10000 },
        ],
      },
    },
  },
  { name: 'Investments tax', path: '/dashboard/investments?tab=tax', auth: true },
  { name: 'Screenshot import', path: '/dashboard/import/screenshot', auth: true },
  { name: 'Statement import', path: '/dashboard/import/statement', auth: true },
  { name: 'Profile', path: '/dashboard/profile', auth: true },
];

/** Address the app is built with (VITE_API_BASE_URL). Requests to it are answered by fixtures.mjs. */
export const MOCK_API = 'http://api.mock';

/** Extra wait after the page goes quiet, for chart animations to finish. */
export const SETTLE_MS = 1000;
