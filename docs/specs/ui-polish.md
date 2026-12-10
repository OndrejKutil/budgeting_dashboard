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
| P1 | Edit display name on Profile | **Wave 1** (proposed, see 4.5) |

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

**Inside the app**
1. **Suggest a category from the description.** When you type "Lidl" in Add transaction, the
   category is preselected from your most recent transaction with the same description. It's
   the biggest everyday time-saver, and it's purely local: one query over your own history.
2. **Instrument names on Trading 212.** Show "Vanguard FTSE All-World (Acc)" under `VWCE`, and
   clean up the raw `VWCEd_EQ` tickers. Trading 212's instrument catalogue, which the sync
   already downloads to look up currencies, also has `name`, `shortName` and `isin`, so this is
   one extra column. See option B in the mockup.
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
