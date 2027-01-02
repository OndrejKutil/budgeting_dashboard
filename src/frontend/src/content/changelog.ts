/**
 * The app's update log, newest first. Shown on /changelog ("What's new") and used as the
 * GitHub Release notes when a version is tagged.
 *
 * What goes in: new features and improvements someone using the app would notice.
 * What stays out: bug fixes, small tweaks and internal work (CI, tests, refactors, migrations).
 *
 * How to add to it:
 * - A PR with a feature or a noticeable improvement adds its bullets here, in the same PR.
 * - Version numbers are MAJOR.MINOR.PATCH:
 *     MAJOR  a big overhaul, or a change to how you use the app or record money (3.x -> 4.0.0)
 *     MINOR  a new page or feature (3.12.x -> 3.13.0)
 *     PATCH  improvements to what is already there (3.12.0 -> 3.12.1)
 *   A release takes the highest level among its changes, and the numbers after it restart at 0.
 * - Add to the top release while it isn't tagged yet and its number still fits; otherwise start a
 *   new one.
 * - Write for someone using the app, not for a developer: what they can now do, in plain words.
 * - `date` is the day the release went live (YYYY-MM-DD). Bump it when you add to an untagged release.
 */

export type ChangeKind = 'new' | 'improved';

export interface Change {
  kind: ChangeKind;
  text: string;
}

export interface Release {
  version: string;
  date: string;
  /** A few words that sum the release up. */
  title: string;
  changes: Change[];
}

export const CHANGELOG: Release[] = [
  {
    version: '3.13.1',
    date: '2027-01-02',
    title: 'Tags in one place',
    changes: [
      { kind: 'improved', text: 'Tags are picked in the same kind of panel as categories and accounts, and you can create one right there.' },
      { kind: 'improved', text: 'Rename, delete and add tags without leaving the picker, with the number of transactions on each. Also from the Tags filter.' },
    ],
  },
  {
    version: '3.13.0',
    date: '2027-01-02',
    title: 'Quicker to add and find',
    changes: [
      { kind: 'new', text: 'Create a category, account or savings fund right from the form you are filling in.' },
      { kind: 'improved', text: 'Categories are picked from icons with a search, and accounts, funds and filters open the same way, with balances and search. Short choices are all visible at once.' },
      { kind: 'improved', text: 'Show 20, 50 or 100 transactions on a page.' },
      { kind: 'improved', text: 'A new transaction takes its sign from the category: spending, saving and investing start as minus, income as plus. The ± button still flips it.' },
      { kind: 'improved', text: 'The add form opens with the cursor in the amount.' },
      { kind: 'improved', text: 'Searching transactions looks through all years, and the year filter has an “All years” choice.' },
      { kind: 'improved', text: 'Press a transaction on Overview to open it, or an account to see its transactions.' },
    ],
  },
  {
    version: '3.12.1',
    date: '2026-12-30',
    title: 'How it works, explained with pictures',
    changes: [
      { kind: 'improved', text: 'How it works walks through a month in five steps, with moving pictures of adding a payment, saving into a fund and how the figures add up.' },
      { kind: 'improved', text: 'The FAQ is grouped by topic and answers how to save when you have a savings account at your bank.' },
    ],
  },
  {
    version: '3.12.0',
    date: '2026-12-30',
    title: 'A clearer privacy policy',
    changes: [
      { kind: 'improved', text: 'The privacy policy and terms are rewritten in plain words: what is stored, where, who receives it, how long it is kept and what you can ask for.' },
      { kind: 'new', text: 'A Third-party licences page, linked at the bottom of the public pages, lists the open source libraries the app is built with.' },
    ],
  },
  {
    version: '3.11.0',
    date: '2026-12-28',
    title: 'A calendar that starts on Monday',
    changes: [
      { kind: 'improved', text: 'A new calendar for every date: weeks start on Monday, Today and Yesterday are one press away, and it closes once you pick. Press the month’s name to jump to another month or year. When you add a transaction, dots show the days that already have one.' },
      { kind: 'improved', text: 'Overview opens with your cash flow and the month’s spending, and the numbers and the chart move when you change the month.' },
      { kind: 'improved', text: 'Pick a month or a year from one button, on Overview, Budget and the analytics pages.' },
      { kind: 'improved', text: 'A new landing page and log in, with a month’s money drawn as one big picture.' },
    ],
  },
  {
    version: '3.10.0',
    date: '2026-12-27',
    title: 'A year you can read',
    changes: [
      { kind: 'new', text: 'Modeling on the Investments page replaces What if. Pick real stocks and ETFs, any number of them, and see what they would be worth had you bought them years ago, next to your portfolio mix, all-world and a savings account. Claude can do it too.' },
      { kind: 'new', text: 'Mark a transaction as a one-off, like a payout or a big purchase. It stays in your records and totals but no longer distorts averages, rates and comparisons. Claude can do it too.' },
      { kind: 'improved', text: 'The Yearly page compares everything with the same part of last year and shows which categories went up or down the most.' },
      { kind: 'new', text: 'The Yearly page also shows how what you own changed through the year, what your trips and tags cost, and the merchants you spent the most at.' },
      { kind: 'improved', text: 'Click a category, tag, merchant or a day on the Yearly page to see the transactions behind it.' },
    ],
  },
  {
    version: '3.9.1',
    date: '2026-12-26',
    title: 'A clearer budget',
    changes: [
      { kind: 'new', text: 'Plan a different amount for a recurring payment or paycheck in one month only, with the pencil next to it. Claude can do it too.' },
      { kind: 'improved', text: 'The budget’s totals are bigger and easier to read, and recurring payments are listed right away.' },
    ],
  },
  {
    version: '3.9.0',
    date: '2026-12-25',
    title: 'Claude catches up with the app',
    changes: [
      { kind: 'improved', text: 'A merchant\'s page now works for income and investments too. It shows what you spent, received and invested there side by side, with a net when you have both.' },
      { kind: 'new', text: 'Claude can now fill in and search merchants, sort your old notes into merchants, and rename or merge them. It keeps notes to a few words instead of long sentences.' },
      { kind: 'new', text: 'Claude can see who owes you, split an expense with someone, note what you owe, and record or undo a payback.' },
      { kind: 'new', text: 'Claude can read your investments and how they did, and add or update holdings you keep outside Trading 212.' },
      { kind: 'improved', text: 'Totals Claude gives you count only your own part of shared costs, like the app does.' },
    ],
  },
  {
    version: '3.8.0',
    date: '2026-12-22',
    title: 'Investments, shared costs and merchants',
    changes: [
      { kind: 'new', text: 'An Investments page for everyone. Type in your holdings, or connect Trading 212, and see your value, return, and every holding in one place. It replaces the Trading 212 page and the investing calculator.' },
      { kind: 'new', text: 'See where your portfolio could go: the chance of reaching a target, what past crashes would do to it, and how adding a holding or another strategy would change it.' },
      { kind: 'new', text: 'Set a target share for each holding, and the app tells you what to buy with your next deposit.' },
      { kind: 'new', text: 'A tax helper for Czech investors: how much you can still sell this year without tax, and when each purchase becomes tax-free.' },
      { kind: 'new', text: 'Shared costs. Split an expense with people, see who owes you, and send a payment request with a QR code. When the money comes in, the app offers to link it, and only your part counts as spending.' },
      { kind: 'new', text: 'Transactions have a merchant next to the note, with a page for each merchant. Old notes can be sorted into merchants in one go.' },
      { kind: 'new', text: 'Pay for something from a savings fund: the withdrawal is added together with the expense, rounded to whole hundreds if you like.' },
      { kind: 'improved', text: 'The month\'s spending forecast learns from your past months, category by category, and shows a likely range.' },
    ],
  },
  {
    version: '3.7.0',
    date: '2026-12-19',
    title: 'Claude can use your data, and a real look at your portfolio',
    changes: [
      { kind: 'new', text: 'Connect Claude to your account. It can read your months, budgets and accounts, and add or edit transactions, categories, funds, recurring payments and budgets. It asks before every change.' },
      { kind: 'new', text: 'Import a bank statement by handing it to Claude. The whole import can be undone in one step from Your imports.' },
      { kind: 'new', text: 'One Import page for everyone: with your AI assistant, or a statement file you map yourself, no AI needed.' },
      { kind: 'new', text: 'Trading 212 page in tabs: annual return, time-weighted return, where the gain came from, return against a benchmark ETF, drawdown and volatility, and interest and fees by month.' },
      { kind: 'improved', text: 'Trading 212 values can be shown in any currency, with each day converted at its own rate.' },
      { kind: 'improved', text: 'Trading 212 has one period picker for the whole page, next to the currency, and you can pick a past calendar year such as 2025.' },
      { kind: 'new', text: 'Swiss franc (CHF) is now a supported currency for accounts, totals and Trading 212 values.' },
    ],
  },
  {
    version: '3.6.0',
    date: '2026-12-14',
    title: 'Budget meets Recurring, and a polish pass',
    changes: [
      { kind: 'new', text: 'Recurring payments with an approximate amount or a date window, like salary or utility bills. Matching transactions are linked to them on their own.' },
      { kind: 'new', text: 'The budget shows spending in categories it doesn\'t cover, with a + to add a row, and the month\'s real totals next to the plan.' },
      { kind: 'new', text: 'Saving rows in the budget can be linked to a savings fund.' },
      { kind: 'new', text: 'Undo after deleting a transaction, instead of a confirmation dialog.' },
      { kind: 'improved', text: 'Transactions are grouped by day with a total for each day, and a click on a category, account or fund filters by it.' },
      { kind: 'improved', text: 'Category icons, and a suggested category when you type a transaction.' },
      { kind: 'improved', text: 'Trading 212 shows instrument names instead of tickers, your deposits on the chart, and syncs every hour.' },
      { kind: 'improved', text: 'New icons, favicon and app splash in the current look.' },
    ],
  },
  {
    version: '3.5.0',
    date: '2026-11-24',
    title: 'The iPhone app',
    changes: [
      { kind: 'new', text: 'An iPhone app, installed through SideStore, with sign-in inside the app and updates from GitHub.' },
      { kind: 'new', text: 'Face ID lock, page zoom, a daily reminder at 20:00 and a reminder on the day a recurring payment is due.' },
      { kind: 'new', text: 'Home and Lock Screen widgets: this month, pace, upcoming payments, where the money went, month-end forecast, balances and savings rate.' },
      { kind: 'improved', text: 'The landing page is built around the real cash flow chart.' },
      { kind: 'improved', text: 'Screenshot import uses the account\'s own currency and the bank shown on the screenshot.' },
    ],
  },
  {
    version: '3.4.0',
    date: '2026-11-13',
    title: 'The redesign',
    changes: [
      { kind: 'new', text: 'A new look for the whole app: a glass top bar instead of the sidebar, a dock on phones, and every page redrawn to be quieter and easier to read.' },
      { kind: 'new', text: 'The Overview now shows what\'s left this month, how income was split, and spending through the month against a usual month.' },
      { kind: 'new', text: 'Copy a transaction, and date transactions in the future.' },
      { kind: 'improved', text: 'Monthly analytics compares each figure with your six-month average.' },
      { kind: 'improved', text: 'Screenshot import remembers how you categorised a merchant before, takes your own instructions and supports tags.' },
    ],
  },
  {
    version: '3.2.0',
    date: '2026-09-22',
    title: 'Recurring, screenshot import and Trading 212',
    changes: [
      { kind: 'new', text: 'Recurring payments page, with payments posted for you when they\'re due.' },
      { kind: 'new', text: 'Import transactions from a screenshot of your bank app.' },
      { kind: 'new', text: 'Trading 212: connect your account to see your portfolio value and its history next to your net worth.' },
      { kind: 'new', text: 'Group accounts, with a total for each group.' },
      { kind: 'new', text: 'Keyboard shortcuts to move around the app.' },
      { kind: 'improved', text: 'Monthly and yearly analytics updated.' },
    ],
  },
  {
    version: '3.1.0',
    date: '2026-07-28',
    title: 'Tags, cash flow chart and faster saving',
    changes: [
      { kind: 'new', text: 'Tags on transactions, and budget rows that cover several categories or tags.' },
      { kind: 'new', text: 'Cash flow page with a chart of where the money flows, and comparisons with the same month last year.' },
      { kind: 'improved', text: 'Changes show straight away instead of waiting for the server.' },
    ],
  },
  {
    version: '3.0.0',
    date: '2026-06-25',
    title: 'Budgets, more currencies and a new palette',
    changes: [
      { kind: 'new', text: 'Budget Maker: plan a month\'s income, spending and saving and compare it with what happened.' },
      { kind: 'new', text: 'Accounts in more than one currency, converted with daily rates.' },
      { kind: 'new', text: 'Your own categories, data export, and a net worth chart.' },
      { kind: 'new', text: 'Sign in with Google or GitHub, and reset a forgotten password.' },
      { kind: 'new', text: 'Install the site on your phone\'s home screen.' },
      { kind: 'new', text: 'Light theme, Czech language, and a privacy mode that blurs amounts.' },
      { kind: 'new', text: 'Dividend calculator.' },
      { kind: 'improved', text: 'New orange palette, a new landing page and faster loading.' },
      { kind: 'improved', text: 'Accounts, funds and categories can be archived instead of deleted.' },
    ],
  },
  {
    version: '2.1.0',
    date: '2026-01-14',
    title: 'Profile pictures',
    changes: [{ kind: 'new', text: 'Your profile picture from Google or GitHub shows in the app.' }],
  },
  {
    version: '2.0.0',
    date: '2026-01-10',
    title: 'Rebuilt in React',
    changes: [
      { kind: 'new', text: 'The whole app rebuilt as a React site in place of the Python one: faster, with a dark design and a sidebar.' },
      { kind: 'new', text: 'Emergency fund analysis and the investing calculator carried over from the first version.' },
    ],
  },
];

/** Version of the newest entry. Used to tell whether someone has seen it yet. */
export const LATEST_VERSION = CHANGELOG[0]?.version ?? '';
