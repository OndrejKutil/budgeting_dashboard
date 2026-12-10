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
- **Several deletes in a row:** each gets its own toast. Undo restores only that row.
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

### 3.7 Deposits on the Trading 212 chart (I5)

**Goal:** see how much of the portfolio value is money you put in, and how much the portfolio
made on top.

**Can it be calculated today?** Only roughly. T212's account summary gives the cost of the
*open* positions (`investments.totalCost`), but that leaves out sold positions, dividends and
cash. The ledger already holds your transfers to T212 ("Trading 212" under Monthly / Other
Investing: 42 050 Kč against a value of 49 249 Kč today). But that depends on every deposit being
recorded, and on each one being for T212 and not some other broker.

**Proposal:** take deposits and withdrawals from T212 itself.

- **Sync:** read T212's transaction history (deposits, withdrawals and transfers, a paginated
  list). The first sync reads it in full; later syncs read only new entries. Store it in a new
  table, `fct_t212_cash_flows` (`user_id_fk`, `t212_reference` unique, `type`, `amount`,
  `currency`, `occurred_at`).
  - Before building, check the endpoint's rate limit and that its history goes back to the
    account's first deposit. History from T212 can then go back further than our value history,
    which only starts at the connection date.
- **API:** `GET /trading212/history` adds `net_deposits` to every point: the running total of
  deposits minus withdrawals up to that snapshot, converted to the base currency. It also
  returns `net_deposits_total` for the headline.
- **Chart:** the value line as today, plus a flat-stepped "Deposited" line underneath. The gap
  between them is lightly shaded green, or red where the value is below what went in. The tooltip
  shows "Value 49 249 Kč · Deposited 42 050 Kč · Gain +7 199 Kč (+17.1 %)".
- **Metrics row:** one tile becomes **Total gain**: value minus net deposits, with the % of net
  deposits. That includes realised gains, dividends and interest, which unrealised P/L doesn't.
  Unrealised P/L stays in the positions table.
- **Edge cases:**
  - Deposits in another currency are converted with the stored historical rate for their date, so
    the figure doesn't move when today's rate changes.
  - A full withdrawal can make net deposits negative. Then the gain is shown without a %.
- **Fallback** if the endpoint turns out unusable: use the ledger. Transactions in an account
  marked as the Trading 212 account count as deposits, with that limitation stated in the UI.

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

### 5.1 Suggest a category from the description (I1): how it would work

When you type a description in Add transaction, the app looks at your own past transactions
with the same or a very similar description and fills in the category, and the account too, if
you always use the same one. Nothing leaves the app, and there's no AI call.

1. **Match.** The description is normalised: lowercase, accents and surrounding spaces kept, and
   trailing location noise removed ("Bageterie Boulevard Prague 8, Prague" → "bageterie
   boulevard"). It's then compared with your past descriptions: exact match first, then
   similarity using the `pg_trgm` extension the database already has.
2. **Pick.** Each candidate category is scored by how often you used it for that description, with
   recent use counting more. It's suggested only when it clearly wins: at least 2 matches and
   at least 70 % of them. "Albert" (Groceries every time) is suggested. "Trading 212", which is
   split between Monthly and Other Investing, suggests Monthly Investing, the one you use more
   often. A description seen once is not enough.
3. **Show.** The category field is filled only if you haven't touched it. A small note under it
   says "Suggested from 214 earlier "Albert" transactions", and changing the category replaces it
   silently. The same rule fills the account when one account clearly wins (Albert → Moneta).
4. **Autocomplete.** As you type, the description field also offers your most-used matching
   descriptions ("Max Fitness Dejvice"), so you type "max" and pick it.

Backend: `GET /transactions/suggest?notes=…` returns `{ category_id, account_id, match_count,
descriptions[] }`. The frontend calls it 250 ms after you stop typing. Screenshot and statement
import can use the same function in place of, or before, their model call.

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
