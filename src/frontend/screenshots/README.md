# PR screenshots

Every PR that changes `src/frontend/` gets screenshots of the app compared with `main`. They're posted as one comment on the PR, and the comment is updated on each push (`.github/workflows/pr-screenshots.yml`). The comment shows only pages that changed, zoomed in on the part that changed, with links to the whole page before, after and with the changes marked in red.

- **Sizes:** desktop (1440 px wide, Chromium) and iPhone (390 px, WebKit, the engine the iOS app uses).
- **Theme:** dark. Add the `screenshots: light` label to a PR to add light mode; removing the label goes back to dark only. To always include light, set `THEMES` in `config.mjs`.
- **Data:** fake and fixed (`fixtures.mjs`), with the date frozen at `TODAY` in `config.mjs`. No backend, login or secrets are involved, so a screenshot only changes when the UI does.
- **Images:** pushed to the branch `screenshots-pr-<number>`, which is deleted when the PR closes. Images in old comments stop loading after that.
- **Notes:** the comment also lists pages that a PR makes wider than the screen, page errors, and API calls with no fake data yet.

## Files

| File | What it does |
|---|---|
| `config.mjs` | Pages, sizes, themes and the frozen date |
| `fixtures.mjs` | The fake API: answers every request the app makes |
| `capture.mjs` | Serves a built site, opens each page and saves screenshots |
| `compare.mjs` | Compares two folders of screenshots, writes diff images and zoomed crops of changed areas |
| `report.mjs` | Writes the PR comment |

## Adding a page

Add it to `PAGES` in `config.mjs` (`auth: true` for pages behind login). If the page calls an endpoint that `fixtures.mjs` doesn't answer, the run prints it under "Unmocked API calls" and the comment says so. Add a `case` for it in `respond()`.

## Running it locally

```bash
cd src/frontend/screenshots && npm ci && npx playwright install chromium webkit
```

```bash
cd src/frontend && VITE_API_BASE_URL=http://api.mock npx vite build --outDir /tmp/shots-dist
```

```bash
cd src/frontend/screenshots && node capture.mjs --dist /tmp/shots-dist --out /tmp/shots/after
```

`--only overview,budget` limits the run to some pages, `--themes dark,light` sets themes, and `--browser chromium` uses Chromium for every size when WebKit isn't installed. `node compare.mjs --before <dir> --after <dir> --out <dir>` compares two runs.
