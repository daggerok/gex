# Development

Stack, tests, pre-PR checks, project structure, privacy and troubleshooting. Back to the [README](../README.md)

Stack: React 19, TypeScript, Tailwind CSS v4, Recharts, lightweight-charts (Chart tab), Parcel 2, Bun, GitHub Pages.

```bash
bun i -E            # install dependencies
bun run all         # app together with the local proxy (see [running](running.md))
bun run stop ; bun run start ; sleep 3 ; bun run ps ; bun run logs   # pm2 restart cycle (logs keeps following, Ctrl+C)
```

<!-- toc -->
<a id="toc"></a>

**Contents**

- [After a squash of main](#after-a-squash-of-main)
- [Tests](#tests)
- [Pre-PR checks](#pre-pr-checks)
- [Project structure](#project-structure)
- [Privacy and keys](#privacy-and-keys)
- [Troubleshooting](#troubleshooting)
<!-- /toc -->

<a id="after-a-squash-of-main"></a>
## After a squash of main

In the [intensive mode](automations.md#intensive-mode) the data workflow replaces the data commits at the tip of `main` by one commit and force-pushes the branch. Only `chore(data):` commits at the tip are rewritten, the files stay the same and a code commit never changes its hash. Your clone still holds the old commits, so before you change anything bring it in line:

```bash
git fetch origin
git status -sb          # "ahead N, behind 1" on main with no work of yours = main was squashed
```

On `main` with nothing of yours to keep (the `ahead` commits are the old data commits):

```bash
git switch main
git reset --hard origin/main
```

On a feature branch (also one cut from the old `main`):

```bash
git fetch origin
git rebase --fork-point origin/main   # replays only your commits, drops the old data commits
git push --force-with-lease           # only if the branch was pushed before
```

- Never `git pull` with a merge and never plain `git rebase origin/main` here: both try to keep the old data commits and end in conflicts in `api/`. If you see such conflicts, `git rebase --abort` (or `git merge --abort`) and use the commands above
- `--fork-point` reads the local history of `origin/main` (its reflog, kept 90 days). In a fresh clone or after a long break name your first commit yourself: `git rebase --onto origin/main <your first commit>^`
- Start new work from the fresh tip: `git fetch origin && git switch -c <branch> origin/main`
- Uncommitted changes: `git stash push -u` first, `git stash pop` after
- The local data runner (`bun run data:setup`) follows a squash by itself

[back to contents](#toc)

<a id="tests"></a>
## Tests

- **Unit tests:** `bun test` runs every `src/*.test.ts`
- **Browser (e2e) tests:** `bun run test:e2e` runs `src/*.e2e.ts` in headless Chromium through Playwright (needs `bunx playwright install chromium` once; `bun run test:e2e proxy-auto` runs only the checks whose name contains that text). `src/e2e-site.ts` builds the app into a temp folder and serves it with the SPY and QQQ data; `noProxy(page)` makes the default proxy port fail (the app then uses the cache), `startFakeProxy()` stands in for the local proxy
- `src/layout.e2e.ts` guards the page layout at three window sizes: no page scroll on any tab (only the Desk and Board tables, the GEX sidebar and the Cursor list scroll inside), the footer pressed to the bottom, no empty space above it, one footer design on all tabs. Its error message lists what is wrong, what was expected and measured, and which files to look at
- Naming: unit tests are `*.test.ts`, e2e are `*.e2e.ts`, never the other way, so `bun test` does not run browsers
- CI (`.github/workflows/ci.yaml`, pull requests only) runs the unit tests, the e2e tests, `bun build` of the fetcher and both builds. `main` is built and deployed by `github-pages.yml`

[back to contents](#toc)

<a id="pre-pr-checks"></a>
## Pre-PR checks

1. Unit tests pass: `bun test`
2. Browser tests pass: `bun run test:e2e`
3. The project builds: `bun run build`
4. The fetcher bundles: `bun build --target=bun scripts/options-data.ts --outfile=/dev/null`
5. No secrets, no leftover debug logs, no changed files in `api/` that you did not mean to commit

Every UI string needs an `en` and a `ru` entry in `src/i18n.tsx`. Never commit `dist/`, `node_modules/` or `.parcel-cache/`.

[back to contents](#toc)

<a id="project-structure"></a>
## Project structure

```text
docs/                         # usage, levels, configuration, automations (linked from Documentation above)
src/
  index.html                  # Parcel entry shell
  index.css                   # Tailwind v4, theme tokens, scrollbar and table-desk CSS
  main.tsx                    # App shell: state (incl. active tab), effects, render
  types.ts                    # domain and settings types
  i18n.tsx                    # en and ru dictionaries, I18nProvider, useI18n()
  utils.ts                    # debug logger, formatting and parsing helpers, friendlyError
  proxy-discovery.ts          # auto data source: proxy /health probe, CBOE -> YAHOO -> NASDAQ -> CACHE, source label
  greeks.ts                   # client-side Black-Scholes model greeks (single source of truth)
  gex.ts                      # GEX profile and key levels (pure functions)
  vix-pricing.ts              # Black-76 pricing for futures-priced symbols (VIX, VXN) and the live futures greeks from mids
  futures-live.ts             # TradingView live mode in the app: the proxy's stream applied in place
  use-gex-levels.ts           # levels computed once, shared by the GEX and Chart tabs
  use-ohlc.ts                 # the daily candles of the loaded symbol, fetched once for every tab
  opex.ts                     # the monthly OPEX days of the candles (OPEX low and high, the Chart's verticals)
  market-holidays.ts          # US market holidays, shared by the app and the fetcher
  custom-levels.ts            # custom chart levels: names, storage, platform helper
  use-custom-levels.ts        # shared store of the custom levels (Chart edits, GEX shows)
  gex-colors.ts               # level colors, the only place for them
  theme.ts                    # theme controller hook and palette accent classes
  settings-store.ts           # persisted settings and the IndexedDB query cache
  providers/                  # CACHE, CBOE, NASDAQ, YAHOO providers, registry, loaders, chart data
  components/                 # TopBar, TabSwitcher, SettingsPanel, ChainTable, ToolbarRow, Metrics and Levels panels, Tip, switches, icons
  views/                      # DeskView, BoardView, GexView, ChartView
  *.test.ts                   # unit tests
  history-zip.ts              # zip format of the daily archives (read in the app, built by the fetcher)
  *.e2e.ts, e2e-site.ts       # browser tests and their site helper (e2e-run.ts runs them, bun run test:e2e)
api/
  options/                    # one option-chain cache file per ticker, plus index.json
  charts/                     # one file of 1 year of daily bars per ticker
  history/                    # index.json plus one folder per month, in it one zip per earlier day (last state of the default tickers)
  futures/                    # ES.json, NQ.json, YM.json, RTY.json of the TradingView live mode or bun run tv:futures, committed by hand and published
  All.txt                     # ticker list of the weekly update workflow
  Minimums.yml                # tickers of the intensive data runs (a YAML list; empty = the defaults)
scripts/
  options-data.ts             # the fetcher: Yahoo and Cboe -> api/options and api/charts
  history-archive.ts          # writes the day zip api/history/<month>/<day>.zip (last run of the day), prunes old days, keeps index.json in step with the disk
  backtest-backup.ts          # makes an on-demand backup zip (all data or chosen tickers)
  data-commit.ts              # shared data commit (etf-std block, never edited here): no-op check, chore(data): update data, squash (force-with-lease), push
  # src/backtest/: snapshot format, zip reading and writing in the browser, controller (the logic of the As of feature), store (IndexedDB)
  options-local-proxy.ts      # local Bun proxy: health, Yahoo, chart, NASDAQ, CBOE, search
  proxy-cors.ts               # the proxy's CORS allowlist and private network preflight answer
  check-ports.ts              # port pre-check of bun run app, proxy, all, start
  tv/                         # TradingView futures options: tv:session, tv:check, tv:futures and the proxy's live mode (live.ts); on your computer, never in CI; fake-tv.ts is a local fake of TradingView for the tests
.github/workflows/
  ci.yaml                     # pull request checks
  update-data.yml             # data refresh of all tickers (weekly, also manual)
  update-partial-data.yml     # hourly refresh of the default set (+ optional backtest backup)
  backtest-backup.yml         # backtest backup by hand
  github-pages.yml            # Pages deployment
  dependency-updates.yml, npm-check-updates.yml
package.json                  # Bun and Parcel scripts
```

[back to contents](#toc)

<a id="privacy-and-keys"></a>
## Privacy and keys

- Browser settings and tokens are stored in the browser only
- No application backend exists unless you run or deploy the optional proxy
- On shared computers, clear keys and settings from the app settings or the browser storage
- The published site never contacts your computer unless you turn **Auto** on; the proxy listens on `127.0.0.1` only and answers browsers only for the local app and the published site

[back to contents](#toc)

<a id="troubleshooting"></a>
## Troubleshooting

- **Nothing loads on open:** expected on the first visit. Type a ticker and press Enter
- **The label says CACHE although the proxy runs:** turn **Auto** on in the top bar (off never uses the proxy). Check `curl http://localhost:8787/health`, the proxy URL in Settings -> Advanced, and that the override there is **Auto**. On the published site, if Settings says the proxy did not answer or Chrome blocked the site, allow Local network access in the address bar site settings
- **403 "origin not allowed" from the proxy:** the page is not served from `localhost` / `127.0.0.1` or `https://daggerok.github.io` (allowlist in `scripts/proxy-cors.ts`)
- **`Unexpected token '<'`:** a proxy or server returned HTML instead of JSON. Check the proxy URL in Settings -> Advanced
- **CACHE says not cached:** the ticker is absent from `api/options/*.json`. Start the local proxy, or run the fetcher for it (`TICKERS=XYZ ./scripts/options-data.ts`)
- **`(no options)` suggestion:** the ticker is valid in the local manifest, but the latest data scan found no listed options
- **Port 1234 or 8787 in use:** the run command names the process holding it. Stop it, or move the app with `APP_PORT=3000` and the proxy with `PORT=9000` (then set `http://localhost:9000` in Settings -> Advanced)
- **Chart tab empty for a ticker:** no proxy found and no `api/charts/<SYM>.json` yet (the fetcher writes it after the options pass)

[back to contents](#toc)
