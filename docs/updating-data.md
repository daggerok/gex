# Updating the data and publishing

Running the fetcher by hand and the settings of GitHub Pages. The workflows are in [automations](automations.md). Back to the [README](../README.md)

Scripts are executable and run directly (bun shebang): `./scripts/options-data.ts` and `./scripts/options-local-proxy.ts`. The fetcher has no dependencies, Bun is enough.

```bash
./scripts/options-data.ts                      # default: only SPX, NDX, DJX, RUT, IWM, SPY, QQQ, DIA, NVDA, AAPL, MSFT, AMZN, GOOGL, TSM, GOOG, META, AVGO, LLY, MU, WMT, AMD, JPM, V, BRK-B, XOM, ASML, JNJ
./scripts/options-data.ts all                  # the default set plus the full auto-universe (everything)
TICKERS="PLTR HOOD" ./scripts/options-data.ts  # the default set plus these tickers
DEFAULT_TICKERS="AAPL MSFT" TICKERS= ./scripts/options-data.ts  # only these: DEFAULT_TICKERS replaces the default set
CONCURRENCY=3 DEFAULT_TICKERS=AAPL,MSFT,NVDA ./scripts/options-data.ts
```

- Every run covers the default set: the main indices and their ETFs (S&P 500, Nasdaq 100, Dow Jones, Russell 2000) and the mega caps, written once in `scripts/options-data.ts` (`DEFAULT_SYMBOLS`) and saved to `api/options/index.json` as `defaults`, where the app reads the hint of the empty ticker search field and the backup preset (an older index without the field: a plain "Ticker" hint, no preset). `TICKERS` adds tickers on top of it (it never replaces it, so a workflow can list the tickers being traded and they are refreshed with the default set), `DEFAULT_TICKERS` replaces the default set itself (rarely needed; blank keeps the built-in list). Pass `all` for the smart auto-universe run after the default set and `TICKERS`: missing symbols first, then the oldest cached files. Any other argument is an error
- `COMP`, `DJIA`, `INDU` and `NYA` are not in the default set: on Yahoo and Cboe `COMP` is Compass, Inc. and `DJIA` the Global X Dow 30 Covered Call ETF, `INDU` and `NYA` have no listed options. The Dow is covered by `DJX` and `DIA`, the Nasdaq by `NDX` and `QQQ`
- SPY, SPX, QQQ and NDX are always queued first
- Every cache file carries `date`, the trading day its data belongs to (market time, before 9:30 and on weekends it is still the previous weekday). The **final runs of the trading day** (any scheduled run from 16:30 to 23:59 New York time, `HISTORY=1` in the workflow) writes the files of the default set into the zip of that day, `api/history/<YYYY-MM>/<YYYY-MM-DD>.zip` (entries `<day>/<SYM>.json` and `<day>/manifest.json`, the last state of the day), and `api/history/index.json` lists the days and tickers. Running again with the same files changes nothing. A day whose last run did not happen has no zip (the sources only give the current chain, a missed day cannot be fetched later). The daily zips of the last 14 days are kept (`HISTORY_KEEP_DAYS`, default 14, `0` = keep all), older ones are deleted by that same run; backups made on demand rotate the same way (`HISTORY_KEEP_BACKUP_DAYS`, default 14, by the date in their id, repository variables `HISTORY_KEEP_DAYS` and `HISTORY_KEEP_BACKUP_DAYS` override, `0` keeps forever). `HISTORY` is off by default (a local run does not write archives). The zips are deployed with the site (about 3.4 MB a day with the 27 default tickers). Holidays are not known, a holiday run keeps the weekday label
- **Backtest backups (on demand).** `bun run backtest:backup` copies the cache files into one zip, `api/history/<YYYY-MM>/<YYYY-MM-DD-HH-mm>.zip` (New York time, to the minute), and never overwrites: run it as often as you like, also for the same date, and every backup stays. With no arguments it backs up the preset of required tickers (`DEFAULT_SYMBOLS` of `scripts/options-data.ts`, the same 27 the partial refresh keeps fresh, one without a file is left out), with `all` all available data, with tickers (`bun run backtest:backup SPY NDX`, space or comma separated) only those; a ticker without a file is an error. The backup is a byte for byte copy of the files at that moment. In CI: the **Backtest backup** workflow (Actions tab, run by hand) takes `tickers` (empty = the preset of required tickers, `all` = all data) and `refresh` (fetch fresh data first, for those tickers or the preset); the hourly default refresh also makes a backup when the repository variable `BACKTEST_TICKERS` is set (`all` or a list like `SPY NDX`), off by default because a backup of everything every hour adds tens of MB per hour. A day's automatic end-of-day archive is `YYYY-MM-DD.zip`, a backup is `YYYY-MM-DD-HH-mm.zip`, they live side by side. Size: a ticker file is 0.1 to 3 MB, about 7 times less zipped
- **Backtest in the app ("As of"):** archived days and backups open in the "As of" selector of the top bar, see [docs/usage.md](usage.md#backtest-as-of)
- **Cleaning up the archive is deleting files.** Drop a month with `rm -r api/history/2026-08`, a single snapshot with `rm api/history/2026-08/2026-08-14-15-42.zip`, then commit and push. `index.json` follows the disk: the next run drops the snapshots that are gone (one still listed whose zip is missing is shown as unavailable in the meantime). Never edit the zips or `index.json` by hand. A ticker whose own file has not been refreshed since that day would be archived into its day again by the next run, which only happens for a ticker that stopped being updated
- `KEEP_EXPIRATIONS=1` (default off) keeps the later expirations that a ticker's file already holds: the nearest `MAX_EXPIRATIONS` dates are fetched again as usual, the rest stay, and only their Cboe greeks, open interest and volume are refreshed (their bid, ask, last and IV stay as of the last run that covered them). Without it a run keeps only the nearest `MAX_EXPIRATIONS` dates
- After the options pass every cached ticker gets `api/charts/<SYM>.json` (1 year of daily bars, about 11 KB each, `CHART_MAX_FETCHES` per run; the weekly `ROTATE_STALE` picks get theirs on top, so every cached ticker has candles within about 6 weeks), so the Chart tab works from CACHE without a proxy. Every run also writes the candles (only the candles) of the Yahoo futures `ES=F`, `NQ=F`, `YM=F`, `RTY=F`, `MES=F`, `MNQ=F`, `MYM=F`, `M2K=F` (`api/charts/ES=F.json`, ...)
- `CONCURRENCY` is an integer >= 1 (default 1), each worker waits `REQUEST_SLEEP` after its own write. Cboe requests share one throttle (`CBOE_MIN_INTERVAL`, default 1 s) and on a 429 every worker pauses (`CBOE_BACKOFF`, `CBOE_RETRIES`), so more workers do not raise the Cboe request rate. A ticker whose Cboe retries run out fails and keeps its old file. When every Cboe symbol of a ticker answers 403 before Cboe answered once in the run (Cloudflare refuses the fetcher since 2026-11-19), the rest of the run asks Cboe nothing and logs one line; after a successful answer a 403 only means an unknown symbol (`BRK-B` before `BRK.B`)
- `SOFT_DEADLINE_SECONDS` (default 0, off) stops starting new tickers after that many seconds. `VERBOSE=1` also prints the old timestamped progress lines
- The run prints a `[ config   ]` block, one status line per ticker (`new`, `updated`, `unchanged`, `no-options`, `failed`) and a `[ done     ]` summary
- The full list of tunables (`MAX_FETCHES`, `MAX_EXPIRATIONS`, `UNIVERSE_SIZE`, `SKIP_RECHECK_DAYS` and others) is in the header comment of `scripts/options-data.ts`
- Running the fetcher changes tracked files in `api/`. For a local check discard them before committing (`git checkout -- api`), a commit should contain only the source change

<!-- toc -->
<a id="toc"></a>

**Contents**

- [Deploy to GitHub Pages](#deploy-to-github-pages)
<!-- /toc -->

<a id="deploy-to-github-pages"></a>
## Deploy to GitHub Pages

1. Enable Pages in repo **Settings, Pages** (source: GitHub Actions)
2. Allow Actions to commit: **Settings, Actions, General, Workflow permissions, Read and write permissions**
3. Every push to `main` deploys through `github-pages.yml`, the data workflows deploy by themselves, see [Automations](automations.md)

[back to contents](#toc)
