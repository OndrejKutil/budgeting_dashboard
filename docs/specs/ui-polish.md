# Spec: UI polish, links between pages, profile editing

Status: **draft for review, not implemented** · Branch: `claude/gallant-archimedes-ch16wt`

## 1. Why

The app is complete feature-wise but in places it still reads like a set of separate reports. A
figure on one page doesn't take you to the transactions behind it, the transaction list is a flat
spreadsheet, and some everyday actions (renaming yourself, undoing a delete) aren't possible or
take a confirm dialog. This wave fixes those without changing the editorial, text-first look.

Already done on this branch: Trading 212 value in the asset's own currency, P/L in %, and a phone
list for positions.

## 2. Decisions made

| # | Item | Decision |
|---|------|----------|
| 1 | "Where it went" rows on Overview link to their transactions | **Wave 1** |
| 2 | Category / account / fund in a transaction row filter the list | **Wave 1, desktop only** |
| 3 | "Latest" items on Overview open the transaction | No |
| 4 | Trading 212 balance links to the T212 page | No |
| 5 | Category icons | **Not now.** Options in section 6; pick one later. |
| 6 | Ticker badges on Trading 212 | **Not now.** Same as 5. |
| 7 | Transactions grouped by day | **Wave 1** |
| 8 | Swipe actions on phone rows | **Wave 2** |
| 9 | Undo after delete instead of a confirm dialog | **Wave 1** |
| 10 | Upcoming recurring on Overview | No |
| P1 | Edit display name on Profile | **Wave 1** (see 3.5) |
| I1 | Suggest a category from the description | Explained in 5.1, awaiting decision |
| 5 | Category icons, option D | **Liked.** Default icons in 6.1; when to build is open |
| I2 | Instrument names on Trading 212 (option B) | **Wave 1** (see 3.6) |
| I5 | Deposits on the Trading 212 chart | **Wave 1** (see 3.7) |
| — | Command palette, payday month, Fio, calendar feed, iOS share | No / not now |

## 3. Wave 1

### 3.1 "Where it went" rows link to their transactions (#1)

Each category row on Overview becomes a link to
`/dashboard/transactions?category=<id>&year=<Y>&month=<M>` for the month being viewed. The
Transactions page already reads every filter from the URL (`useUrlState`), so it needs no change.

- **Backend:** `expense_categories` in the summary response carries only `name` and `total`. Add
  `category_id` so the link doesn't depend on matching names.
- **"Other" row:** it groups several categories, so it links to the month with the type filter set
  to expense and no category filter.
- **Look:** the whole row is the link. On hover the label is underlined and the bar brightens.
  No chevrons or arrows, matching how "View all" works today.
- **Accessibility:** a real `<a>`. Its accessible name is "Groceries, 6 104 Kč, view transactions".

### 3.2 Filter by clicking a value in a row (#2, desktop only)

In the desktop table, clicking the **category**, **account** or **fund** cell sets that filter on the
same page. It updates the URL, resets to page 1 and scrolls to the top of the list. Phone rows are
unchanged, because a tap on a phone row opens the row, and in wave 2 swiping does too.

- Cells look the same at rest. On hover they get a dotted underline and the pointer cursor.
- When that filter is already active the cell is not clickable. Clicking the same value again
  would do nothing.
- They are `<button>`s inside the cell, so the row's own click (edit) doesn't fire as well.

### 3.3 Transactions grouped by day (#7)

The list is split into days, each with a header:

```
Today · −1 723 Kč
  Books              Shopping · Cash          −1 099 Kč
  Fuel               Transport · Main         −624 Kč
Yesterday · +62 000 Kč
  Salary             ...
Sat 11 Oct · −2 818 Kč
```

- **Labels:** "Today", "Yesterday", then the weekday and date. The year is added only when it
  isn't the current year. Labels use the user's locale (Czech: "Dnes", "Včera", "so 11. 10.").
- **Day total:** the net of the day's transactions across all of the day, not just this page.
  The backend returns it: add `day_totals: { [date]: number }` to the list response for the dates
  on the page, computed with the same filters. Otherwise a day split across two pages would show
  the wrong total. Transfers between your own accounts (the `exclude` type) don't count.
- **Phone:** the day header sticks to the top while scrolling. The date leaves each row's meta
  line, which becomes "Category · Account".
- **Desktop:** the day header is a full-width row in the table, and the Date column is removed.
- **Pagination:** unchanged, 20 transactions per page. A day can continue on the next page: that
  page repeats the header with the same total.
- Only when the list is in date order, which it always is today. If sorting by amount is added
  later, grouping switches off.

### 3.4 Undo instead of the delete dialog (#9)

Deleting a transaction no longer asks first. The row disappears at once, and a toast says
"Transaction deleted" with an **Undo** button for 6 seconds.

- **How:** deleting is delayed, not reversed. The row is hidden locally right away and the
  `DELETE` request goes out when the toast closes. Undo cancels it and nothing reaches the server.
  Re-creating a deleted row instead would give it a new id and lose its links to tags and
  recurring rules.
- **Leaving early:** if the page is closed or the app goes to the background (`pagehide`,
  `visibilitychange`) while a delete is waiting, it is sent at once with `fetch(..., { keepalive: true })`.
- **Several deletes in a row:** the toaster shows one toast at a time, so deletes made while
  others are still waiting share one toast ("3 transactions deleted"). Its Undo restores all of
  them, and the 6 seconds start again with each new delete.
- **Leaving within the window:** navigating to another page sends the pending deletes at once,
  and so do closing the tab and backgrounding the app.
- **Failure:** if the request fails, the row comes back with an error toast.
- **Scope:** transactions only in this wave. Accounts, categories and funds keep their dialogs,
  because deleting those removes or reassigns other data.

### 3.5 Edit your name on Profile (P1)

`PUT /profile/me` already accepts `full_name`, but the Profile page only shows it. Make the
"Full name" row editable in place: an **Edit** link, then an input with Save and Cancel. Enter
saves and Esc cancels. 1-80 characters, surrounding spaces trimmed. The initials in the avatar in
the top bar update without a reload, because `updateProfile` already refreshes the user context.

### 3.6 Instrument names on Trading 212 (option B)

Under each ticker, show the instrument's name ("Vanguard FTSE All-World (Acc)") instead of
quantity × price on phones, and as a second line in the Ticker cell on desktop. Also show clean
tickers: `VWCEd_EQ` becomes `VWCE`.

- The sync already downloads T212's instrument catalogue (`/equity/metadata/instruments`) to
  find each position's currency. Read `name` and `shortName` from the same response, and store
  `instrument_name` next to `instrument_currency` in `fct_t212_positions`. That needs one
  migration and no extra API call.
- **Clean ticker:** `shortName` from the catalogue, falling back to the part before the first `_`
  with a lowercase venue suffix removed (`VWCEd` → `VWCE`).
- When the name is missing, show the ticker alone, as today.

### 3.7 Deposits and cash on the Trading 212 chart (I5)

**Goal:** see how much of the portfolio value is money you put in, how much is uninvested cash,
and how much the portfolio made on top.

**Source: Trading 212 only.** The ledger is not used: a T212 deposit recorded in the budget is
not guaranteed to match one in T212.

- **Deposits.** T212's transaction list (`GET /api/v0/history/transactions`; one docs page puts
  it under `/equity/history/…`, so check the real path) lists movements in and out of the account.
  It is paged with a cursor (`nextPagePath`) and limited to about 6 requests a minute.
  - Before building, confirm three things with a real key: the type values for deposits and
    withdrawals, whether amounts are in the account currency, and that history starts at the
    first deposit.
- **Cash.** Already stored. Every sync writes `cash_value` and `invested_value` next to
  `total_value` in `fct_t212_value_history`, so the chart can split value into invested and cash
  for every snapshot since the connection. No backfill is needed.
- **Realised P/L.** The account summary also returns `investments.realizedProfitLoss`. Store it in
  each snapshot from now on, to cross-check: total gain should be close to realised + unrealised
  + dividends.

**Backfill**

| Series | Backfill? |
|--------|-----------|
| Deposits / withdrawals | **Yes, in full.** On the first sync after release (and on every new connection), page through the whole list. A few pages at 6 requests a minute take under a minute, run in the background cron, not in the request. Later syncs only fetch until they reach an entry already stored. |
| Cash / invested split | Already there since the connection date. |
| Portfolio value before the connection | **No.** T212 has no endpoint for past portfolio value. It could be rebuilt from order history plus historical prices, but T212 doesn't provide prices, so this is out of scope. |

So the deposits line can start before the value line. On the **All** range the chart starts at
the first value snapshot, and the deposits line starts at the total deposited by that date.

**Storage:** new table `fct_t212_cash_flows` (`user_id_fk`, `t212_reference` unique, `type`,
`amount`, `currency`, `occurred_at`), plus a `realized_pnl` column on `fct_t212_value_history`.
Deleted along with the history on disconnect when "delete history" is ticked.

**API:** `GET /trading212/history` adds `net_deposits` and `cash_value` to each point (both in the
base currency), plus `net_deposits_total`.

**Chart**
- The value line as today.
- A flat-stepped **Deposited** line underneath. The gap is lightly shaded green, or red where
  the value is below what went in.
- Cash is a tooltip row, shown only on days with any. (Built this way instead of a band: the value
  axis doesn't start at zero, so a band at the bottom would not show cash at its real size.)
- Tooltip: "Value 49 249 Kč · Cash 0 Kč · Deposited 42 050 Kč · Gain +7 199 Kč (+17.1 %)".

**Metrics row:** a **Total gain** tile: value minus net deposits, with the % of net deposits.
Unrealised P/L stays in the positions table.

**As built**
- The sync reads at most 5 pages per run (one page = 50 items). A longer history finishes over
  the next syncs: `fct_t212_connection.cash_flows_cursor` keeps the place, and
  `cash_flows_backfilled_at` marks it done. A 429 stops reading for that run and keeps the place.
- It tries `/equity/history/transactions` first and falls back to `/history/transactions` on a 404.
- DEPOSIT counts in and WITHDRAW out, whatever sign T212 gives. TRANSFER keeps its sign. Fees and
  everything else are stored but count zero.
- Migration: `20261210104028_add_t212_cash_flows.sql`. Apply it **before** deploying the backend:
  the sync writes `realized_pnl`, which fails without the column.

**Edge cases**
- Deposits are stored in the account currency and converted at the current rate, the same as the
  value history, so the gap between the two lines is never an exchange-rate artefact.
- Net deposits of zero or below (everything withdrawn) show the gain without a %.
- Until the first full backfill finishes, the tile and line are hidden. They are never shown as
  zero.

## 4. Wave 2

### 4.1 Swipe actions on phone rows (#8)

- Swipe left on a transaction for **Delete**. A short swipe shows the button; a long swipe
  deletes, using the undo toast from 3.4. Swipe right for **Duplicate**.
- Built on pointer events, with no new library. Only one row is open at a time, and scrolling
  the list closes it.
- The existing "⋯" row menu stays, so every action can still be reached without swiping, which
  matters for accessibility.
- On iOS (Capacitor) a light haptic tap marks the point where a long swipe will delete.

### 4.2 Profile: the rest of the account settings

| Setting | Notes |
|---------|-------|
| Change email | Supabase `updateUser({ email })` sends a confirmation to the new address and, with "Secure email change" on, to the old one too. The address shown doesn't change until it is confirmed. Show a "Check your inbox" state. |
| Change password | For accounts with an email identity: current password, then new password. |
| Set a password | For Google/GitHub-only accounts, so they can also sign in with email. |
| Profile photo | Upload to Supabase Storage (`avatars/<user_id>`), resized and cropped square in the browser to 256 px before upload. Falls back to the provider's photo, then to initials (today's order). |
| Sign out everywhere | `signOut({ scope: 'global' })`. Useful after logging in on a shared computer. |

## 5. Other ideas (not decided)

Ordered by value for the effort.

### 5.1 Suggest a category from the description (I1)

**User flow (Add transaction, also the duplicate and edit dialogs)**

1. You type a description. A list of your matching past descriptions opens under the field, most
   used first ("Max Fitness Dejvice · 46×"). Arrow keys and Enter, or a tap, pick one.
2. As soon as the description matches a known one (picked from the list or typed in full), the
   **category** and **account** fill in. A small note under the category says "From 214 earlier
   'Albert'".
   - Both fill in only if you haven't set them yourself in this dialog. Your own choice is never
     overwritten.
   - If you clear the description, only the values that were filled in are removed.
3. The amount and date are never suggested.
4. You save as usual. The saved transaction becomes part of the history at once, so the next
   "Albert" counts it.

**When it suggests:** at least 2 earlier transactions with that description, and at least 70 % of
them in one category, with recent ones weighted more. The account works the same way.

**Matching:** lowercase, trimmed, extra spaces collapsed, and trailing location noise removed
("Bageterie Boulevard Prague 8, Prague" → "bageterie boulevard"). A typo-tolerant match is used
only for the list in step 1, never to fill fields on its own.

**Performance: it all runs on the device**
- **Data:** one request downloads a compact list of your descriptions with their category and
  account counts. For the current largest account (2 007 transactions, 701 distinct descriptions)
  that's about 30 KB of JSON, about 8 KB compressed.
- **When it loads:** fetched when the transaction dialog first opens and cached (React Query,
  1 h stale time). A save marks it stale with the other transaction data, so the next time the
  dialog opens it is fetched again (one small request) and includes the new transaction.
- **Wait time:** none. Matching about 700 strings per keystroke takes well under a millisecond, so
  the list and the filled-in fields appear as you type, with no debounce or spinner. Nothing
  runs on the server per keystroke.
- **Server cost:** one grouped query per user per session (`GROUP BY` normalised notes, category,
  account), a few milliseconds on 2 000 rows. No new index is needed.
- **Scale:** at 10× the history, about 7 000 descriptions and around 80 KB, it's still instant on a
  phone. Beyond that, keep only descriptions from the last 2 years, or used at least twice.

**Expected hit rate (replayed on real history, exact matches only):** of 1 468 transactions with a
description, 593 (40 %) would have been suggested a category, and 571 of those (96 %) were right.
The rest are one-off descriptions, which the description list in step 1 still helps with.

**Endpoint:** `GET /transactions/description-index` → `[{ key, text, count, last_used, categories:
{id: weight}, accounts: {id: weight} }]`, the last two years. Weights are counts halved per year of
age. `key` is `normalize_merchant(text)`; `src/frontend/src/lib/merchant.ts` has a copy of that
function for what you type, and the two must change together.

**As built:** the list matches typed word prefixes ("bag bou" → "Bageterie Boulevard"), from the
first letter. Escape closes the list first, then the dialog. No new migration.

**Other ideas inside the app**
1. **Suggest a category from the description:** see 5.1.
2. **Instrument names on Trading 212:** decided, see 3.6.
3. **Command palette (Ctrl/Cmd + K).** Jump to a page, search transactions, or run "Add
   transaction". The `command` UI component is already in the codebase, unused. Desktop only.
4. **Budget month that starts on payday** (e.g. the 25th), as a Profile setting. Very common in
   real budgeting apps, but it touches every monthly calculation, so it's a project of its own.

**Connections to other systems**
5. **Trading 212 dividends and deposits.** T212's API has dividend and transaction history.
   Dividends received could appear on the Dividend calculator page (real versus projected).
   Deposits could be matched to the bank transfer that funded them.
6. **Automatic import for Fio banka.** Fio gives every customer a free, read-only API token
   for their transactions, which is real bank sync with no paid provider. Raiffeisenbank has no
   equivalent for personal accounts. Other banks would need a licensed aggregator (Salt Edge,
   Tink, Enable Banking), which costs money and involves legal agreements, so they stay on
   statement import.
7. **Recurring payments as a calendar feed.** A private `.ics` URL to add to Google or Apple
   Calendar, showing upcoming subscriptions and bills where you already look.
8. **Share to the app on iOS.** Share a payment screenshot from Photos or a banking app straight
   into Screenshot import, using a share extension.

## 6. Icon options (#5, #6, deferred)

![Icon options](../frontend/mockups/icon-options.png)

All in the app's font and colours, using the Lucide icon set it already uses.

Option D applied to all 47 real categories, with suggested icons, was reviewed outside the
repo because the mockup contains real transactions. The proposed default icons are listed in 6.1.

- **Categories:** A colour dot (today) · B small line icon in the meta line · C tinted circle
  (the Revolut/George look) · D neutral tile. **B** keeps the app's own character. **C** is the one
  that most reads as "every fintech app". If you pick B or D, categories get an `icon` column (a
  Lucide name), a picker in Categories, and defaults for the seeded categories.
- **Tickers:** A ticker only (today) · B ticker + instrument name · C neutral monogram · D tinted
  monogram. **B** is the most useful of these (idea 2 above) and works on its own or combined with C.
  Real company logos would need an outside logo service with patchy ETF coverage, so they're
  not proposed.

## 7. Testing

- Backend: unit tests for `category_id` in the summary response, and for `day_totals` with
  filters (account, type, a search term, a day split across pages, the `exclude` type left out).
- Frontend: PR screenshots cover Overview and Transactions on desktop and iPhone. Add fixture
  data for `day_totals`, and a delete-with-undo check in a Playwright script.
- By hand: undo, then close the tab within the 6 seconds (the delete must still go through);
  delete three rows quickly and undo the middle one.

### 6.1 Proposed default icons (option D, Lucide names)

| Type | Category → icon |
|------|-----------------|
| Income | Paycheck `briefcase` · Money from Family `hand-heart` · Savings Funds Withdrawal `hand-coins` · Interest / Dividends `percent` · Other Income `arrow-down-left` · Selling Items `tag` · Business / Freelance `handshake` · Stipends `award` · Tax Refunds `landmark` |
| Expense | Groceries `shopping-cart` · Cafes `coffee` · Restaurants `utensils-crossed` · Sport (Classes) `dumbbell` · Car `car` · Friends `users` · Clothes `shirt` · Beauty / Personal Care `scissors` · Sport Gear `backpack` · Subscriptions (Media) `monitor-play` · Subscriptions (Tech) `cpu` · Long-distance Transport `bus` · Gifts `gift` · Travel `plane` · Health `stethoscope` · Public Transport `tram-front` · Household Supplies `spray-can` · Education `graduation-cap` · Technology `laptop` · Other expenses `ellipsis` · Supplements `pill` · Culture `ticket` · Books `book-open` · Fees `receipt` · Games `gamepad-2` · Insurance `shield-check` · Repairs `wrench` · Wellness `bath` · Internet / Mobile `smartphone` · Utilities `zap` · Rent / Housing `house` |
| Saving | Monthly Saving `piggy-bank` · Other Saving `vault` · Emergency Fund `life-buoy` |
| Investing | Monthly Investing `trending-up` · Crypto `bitcoin` · Other Investing `chart-pie` · Retirement `hourglass` |
| Excluded | Exclude `arrow-left-right` · Starting Balance `flag` |

User-created categories get an icon chosen by keyword from their name, falling back to `circle`,
and can be changed in Categories.

**As built:** migration `20261210104129_add_category_icons.sql` adds `icon` to `dim_categories`
and `dim_categories_users`, fills defaults for every category name in use (the seed names and the renamed variants, 53 in all), and copies the icon
in `seed_default_categories()`. The frontend (`lib/category-icons.ts`) renders ~80 curated Lucide
icons and, for a null or unknown icon, picks one from the name (English and Czech keywords), then
from the type. So icons already show before the migration runs; GET /categories selects `*` so it
works either way. Tiles appear in the transaction list (desktop and phone) and on Categories, where
the edit dialog has an icon picker with "Automatic".
