# Automations

Everything that runs by itself or with one command: the GitHub Actions workflows, the data fetcher, the archive and backup scripts, the local run commands and the tests. Back to the [README](../README.md)

TradingView futures and live mode: [README, Local proxy and TradingView live mode](../README.md#local-proxy-and-tradingview-live-mode). The proxy's live mode and the `tv:*` scripts run only on your computer with your session file `~/.config/gex/tradingview.env`, never in GitHub Actions (CI has no session)

## Contents

- [Workflows at a glance](#workflows-at-a-glance)
- [CI (`ci.yaml`)](#ci-ciyaml)
- [GitHub Pages (`github-pages.yml`)](#github-pages-github-pagesyml)
- [Update partial options data (`update-partial-data.yml`)](#update-partial-options-data-update-partial-datayml)
- [Update options data (`update-data.yml`)](#update-options-data-update-datayml)
- [Backtest backup (`backtest-backup.yml`)](#backtest-backup-backtest-backupyml)
- [Dependency Updates and npm-check-updates](#dependency-updates-and-npm-check-updates)
- [The data fetcher `scripts/options-data.ts`](#the-data-fetcher-scriptsoptions-datats)
- [Archive and backups (`api/history`)](#archive-and-backups-apihistory)
- [Data sizes and the Pages limit](#data-sizes-and-the-pages-limit)
- [Local data runner (`bun run data:*`)](#local-data-runner-bun-run-data)
- [Local run commands](#local-run-commands)
- [Tests](#tests)

## Workflows at a glance

Times are New York time (ET). Durations are wall-clock times of the last runs (`gh run list --workflow <file> --limit 10`, measured 2026-10-26)

| Workflow | Trigger | What it does | Commits | Deploys | Typical duration |
|---|---|---|---|---|---|
| `ci.yaml` (CI) | every pull request to `main`, manual | unit tests, fetcher bundle, both builds (job `build`), browser tests (job `e2e`) | nothing | nothing | 2.5 to 3.5 min |
| `github-pages.yml` (GitHub Pages) | every push to `main` except archive-only pushes, manual, started by `update-data.yml` and `dependency-updates.yml` | refreshes the 27 default tickers, builds with `/gex/`, deploys `dist/` | nothing | yes | 1 to 2 min |
| `update-partial-data.yml` (Update partial options data) | Mon-Fri 9:45 and 16:45 ET (the other hourly slots run on the owner's Mac, see [Local data runner](#local-data-runner-bun-run-data)); manual | refreshes the 27 default tickers, builds and deploys the site itself | only the day zip and `api/cache.json` (final runs from 16:30 ET), a backtest backup when `BACKTEST_TICKERS` is set | yes (own `deploy` job) | 1 to 1.5 min, 8 s when the window guard skips |
| `update-data.yml` (Update options data) | Saturday 10:00 ET; manual | the default list plus `api/All.txt`, 500 stale other files (`ROTATE_STALE`) | `api/` (options, charts, index) | starts `github-pages.yml` when it pushed | 9 to 14 min |
| `backtest-backup.yml` (Backtest backup) | Saturday 12:00 ET (the preset, from the committed files); manual | optional fresh fetch, then one backup zip | the zip and `api/history/index.json` | no (archive-only pushes are not deployed) | not run yet |
| `dependency-updates.yml` (Dependency Updates) | manual only | `npm-check-updates -u`, install, tests, both builds, push to the branch | `package.json`, `bun.lock` | starts `github-pages.yml` when it pushed | not run yet |
| `npm-check-updates.yml` | Sunday 10:00 ET; manual | the same bump as a dry check, nothing is pushed | nothing | nothing | not run yet |

Common to all: `ubuntu-latest`, Bun pinned to `1.4.x` (`oven-sh/setup-bun@v2`) so a new Bun release cannot break the unattended data runs. The three data workflows share the concurrency group `data-refresh` (a run waits for the other, none is cancelled); the two deploys share the group `pages`

### Schedules are best effort

GitHub drops many scheduled runs and starts others late. Observed in October 2026: the hourly workflow fired 2 or 3 of its 9 weekday slots, 40 minutes to almost 3 hours late (runs at 13:25, 16:37 and 19:28 ET on 2026-10-23), and the weekly run started at 12:50 and 13:12 ET instead of 10:00. That is why every run from 16:30 to 23:59 ET counts as final (the day archive is idempotent). Since 2026-10-26 GitHub keeps only rare schedules (the hourly workflow at 9:45 and 16:45, the weekly refresh and the backup on Saturday, the dependency check on Sunday) and the owner's Mac runs every hourly slot through the [local data runner](#local-data-runner-bun-run-data); its pushes also keep the repository active, so GitHub never disables the schedules (it does after 60 days without activity in a public repository). The cron lines carry `timezone: America/New_York`, so daylight saving time needs no extra UTC slots

## CI (`ci.yaml`)

- **Trigger:** `pull_request` to `main` and `workflow_dispatch`. Pushes to `main` are not tested here, `github-pages.yml` builds them. Concurrency `ci-<ref>` cancels an older run of the same PR
- **Checkout:** the PR head commit (not GitHub's synthetic merge commit), depth 2
- **Job `build`:** `bun install -E` (Bun cache keyed by `package.json`), `bun run test` (unit tests, a failure stops the pipeline), `bun build --target=bun scripts/options-data.ts --outfile=/dev/null` (the fetcher still bundles), `bun run build`, `bun run build-github-pages`
- **Job `e2e`:** `bunx playwright install --with-deps chromium`, then `bun run test:e2e` (the app is built once, the browser checks run 4 at a time, see [Tests](#tests))
- **Permissions:** `contents: read`, no secrets
- **When it fails:** open the failed job; an e2e failure prints the output of the failing check only, rerun it locally with `bun run test:e2e <part of its file name>`. Two of the last ten runs failed (fixed in the PR, not flaky infrastructure)

## GitHub Pages (`github-pages.yml`)

- **Trigger:** push to `main`, except a push that only touches `api/history/**` or `api/cache.json` (archive zips and backups reach the site with the next deploy); `workflow_dispatch`; started by `update-data.yml` and `dependency-updates.yml` through the API, because a push made with `GITHUB_TOKEN` starts no other workflow
- **Steps:** checkout `main` (always the branch tip, so a deploy requested by a data run builds the data that run pushed), setup Bun, **Refresh the default tickers** (`bun scripts/options-data.ts` with `MAX_EXPIRATIONS=15 KEEP_EXPIRATIONS=1 CONCURRENCY=4 REQUEST_SLEEP=0.1`, `continue-on-error: true`), `bun install -E`, `bun run build-github-pages`, `actions/configure-pages`, `actions/upload-pages-artifact` of `./dist`, `actions/deploy-pages`
- **Why the refresh:** the hourly data is never committed, so the committed default-ticker files are older than the live site. Refreshing before every build means a code deploy never publishes older data than the last hourly run. A rate limit or Yahoo outage only fails that step, the committed files are deployed instead
- **Permissions:** `contents: read`, `pages: write`, `id-token: write`. Concurrency group `pages`, shared with the deploy job of `update-partial-data.yml`
- **When it fails:** the build or deploy step is the problem (the refresh step cannot fail the run). Rerun from the Actions tab or `gh workflow run github-pages.yml -R daggerok/gex`

## Update partial options data (`update-partial-data.yml`)

The hourly refresh of the default tickers during the trading day

- **Schedule:** `45 9,16 * * 1-5` in `America/New_York` (plus the starter line `30 9-15 * * 1-5` of the [intensive mode](#intensive-mode), whose runs stop at the first step while the mode is off): 9:45 (after the open) and 16:45 (final), Monday to Friday, since 2026-10-26 (before: every hour 8:45 to 16:45 plus 17:15, 18:15, 19:15; those slots now run on the owner's Mac, `bun run data:setup`). Market holidays are not skipped, a holiday run refreshes the last prices
- **Market window guard (first step):** a scheduled run that starts before 8:40 ET is skipped (`run=false`, the whole job takes about 8 s). There is no upper bound before midnight; a run GitHub starts after midnight is already the next day (or Saturday) and is skipped by the same check. A manual run always runs
- **Final run:** any run that starts at 16:30 ET or later (`final=true`). Several final runs a day are fine
- **Env:** `MAX_EXPIRATIONS=15` and `KEEP_EXPIRATIONS=1` (they only matter for tickers outside the default list; the defaults keep their expirations by rule, see [Default tickers and their expirations](#default-tickers-and-their-expirations)), `CONCURRENCY=4`, `REQUEST_SLEEP=0.1`, and in the fetch step `HISTORY=1` only on a final run, `HISTORY_KEEP_DAYS` and `HISTORY_KEEP_BACKUP_DAYS` from the repository variables of the same names (default 14)
- **Steps of job `update`:** window guard, checkout (depth 2), setup Bun, `bun scripts/options-data.ts` (no `TICKERS`: only the 27 defaults), an optional **Backtest backup** when the repository variable `BACKTEST_TICKERS` is set (`all` or a list such as `SPY NDX`, off by default: a backup of everything every hour adds tens of MB), `bun install -E && bun run build-github-pages`, upload the Pages artifact, **Commit the archive**
- **What is committed:** in the classic mode never the refreshed `api/options` and `api/charts` files (owner's decision: about 23 MB of JSON an hour would bloat git). Staged are `api/history` (the day zip and its index on a final run, a backup when one was made) and on a final run `api/cache.json`. `scripts/data-commit.ts` commits only files whose values changed, message `chore(data): update data` with `[skip ci]` in the body. When `main` moved during the run (a merge, the weekly refresh), the commit is rebased onto the new tip (`-X theirs`, the fresh data wins; the uncommitted refreshed files are stashed around it), up to 4 attempts
- **Job `deploy`:** runs when `update` decided to run and was not cancelled (also when the commit step failed, the site was already built), deploys the artifact with `actions/deploy-pages`, concurrency group `pages`
- **Duration:** about 30 s of fetching (27 tickers, every rule expiration, measured 2026-10-25), 1 to 1.5 min for the whole run including the deploy job
- **When it fails:** a fetch step failure means Yahoo or Cboe answered badly for every ticker (single failed tickers only print `failed` and keep their old file, the run stays green). A failed **Commit the archive** after 3 attempts leaves the day without a zip until the next final run of the same day; if none follows, that day has no archive (the sources only give the current chain, a missed day cannot be fetched later). Rerun by hand from 16:30 ET on the same day to get the archive: `gh workflow run update-partial-data.yml -R daggerok/gex`

### Intensive mode

Off by default. One switch, a line in the env of job `update` of the workflow file:

```yaml
    env:
      # INTENSIVE: "true"
```

Uncomment it and push to switch the mode on; comment it again (or write `"false"` or `""`) to switch it off. Off means exactly the classic behaviour above

With the switch on:

- **The chain:** during the session (Monday to Friday, 9:30 to 16:00 New York time) the workflow runs again and again. The starter schedule `30 9-15 * * 1-5` starts it at 9:30; every run that ends well starts the next one (job `next`: waits `INTENSIVE_PAUSE` seconds, repository variable, default 180, then `gh workflow run`, permission `actions: write`). At 16:00 the chain ends by itself. With the default pause a cycle is about 4.5 min, about 85 runs a day
- **Restart:** a failed run does not start the next one. The starter slots 10:30 to 15:30 restart a broken chain; while the chain is alive they only take the waiting place of the `data-refresh` group (one run going, one waiting), so there is never a second chain. With the switch off, or outside the session, a starter run stops at its first step (a few seconds)
- **Classic runs go on:** 9:45 and 16:45 as before; inside the session they are one more run of the chain
- **Commits the data:** a run of the chain also stages `api/options`, `api/charts` and `api/cache.json`, message `chore(data): update data` with `[skip ci]` in the body (`scripts/data-commit.ts`, the shared data commit). One commit per run whose values changed
- **Squashes:** the step **Commit the archive** (`bun ./scripts/data-commit.ts`) squashes on every run while the switch is on (otherwise its `SQUASH_AFTER` is 0). Before it pushes the new data commit it counts the `chore(data):` commits that sit one after another at the tip of `main` and replaces that row by one commit `chore(data): update data (squash of N)` when there are `SQUASH_AFTER` of them (repository variable, default 10, `0` = never) or the run is final (16:30 or later, so the classic 16:45 run folds what the chain left) and there are at least 2; the new data commit goes on top. The squash commit has the same tree, so no file changes. A run with no data change commits and squashes nothing. The run stops at the first commit that is not a data commit, so code commits keep their hashes; data commits below a code commit stay as they are
- **Safe push:** `git push --force-with-lease=main:<tip the job saw>`. When `main` moved meanwhile (a merge, the local runner) nothing is rewritten, the data commit is rebased onto the new tip and pushed, and the next run squashes. Clones follow with the steps of [README, After a squash of main](../README.md#after-a-squash-of-main); the local data runner does it by itself
- **Tickers:** the `tickers:` list in `api/Minimums.yml` (`.yaml` works too; any letter case; comment a line out with `#` to skip a ticker, a ticker YAML reads as `true`, `null` or a number goes in quotes). Edit the file and push to change it, the next run of the chain reads the new list. A file with no ticker, or no file, means the 27 defaults. Classic runs never read it and always fetch the 27 defaults
- **How fast the site shows it:** the app asks for its data files with `cache: 'no-cache'` (a conditional request, so the 10 minute browser cache of GitHub Pages does not delay a new file), and an open page asks for the open ticker's file again every 2 minutes and when its tab becomes visible; a newer file is swapped in place (`src/cache-refresh.ts`). Tickers served live through the local proxy are not touched by this
- **Holidays** are not known: on a weekday holiday the chain runs too (the data does not change, so nothing is committed)
- **One manual intensive run:** `gh workflow run update-partial-data.yml -f intensive=true` commits and squashes once at any time, whatever the switch says; it continues as a chain only when the switch is on and the session is open

Measured on 2026-11-26 (a holiday, the request count is the same as on a trading day), 24 tickers (SPY SPX QQQ NDX DJX RUT and 18 stocks), `REQUEST_SLEEP=0.1`:

| Setting | Fetch time |
|---|---|
| `CONCURRENCY=4` (the workflow) | 32 s |
| `CONCURRENCY=8` | 30 s |
| `CONCURRENCY=8 CBOE_MIN_INTERVAL=0.25` | 11 s |

The fetch time is set by the 1 s pause between Cboe requests (`CBOE_MIN_INTERVAL`), not by the worker count. A whole run on GitHub is about 1.5 min (checkout 14 s, fetch 38 s, build 8 s, upload 7 s, commit 3 s, deploy job 20 s), so the site cannot be fresher than that. GitHub starts scheduled runs late and drops some (see [Schedules are best effort](#schedules-are-best-effort)), which is why the chain starts its own next run and the schedule only starts and restarts it

Costs to know before switching it on:

- **Rewritten history:** every squash changes the hashes at the tip of `main`; a clone that is not reset first runs into conflicts in `api/`
- **Repository size on GitHub:** one data commit is about 3 MB packed, 85 runs a day are about 250 MB pushed a day. After a squash those objects are unreachable but GitHub deletes them only at its own garbage collection, so the size GitHub reports grows faster than a fresh clone does
- **Requests:** about 85 runs a day against Yahoo and Cboe from GitHub addresses instead of 2 (raise `INTENSIVE_PAUSE` when tickers start to fail); a rate limit fails single tickers (they keep their old file)

## Update options data (`update-data.yml`)

The weekly full refresh of everything the published cache holds

- **Schedule:** `0 10 * * 6` in `America/New_York`, Saturday 10:00 ET: the market is closed and the hourly workflow does not run. Also `workflow_dispatch`
- **Job env:** `MAX_FETCHES=500` (writes per step for the fixed list), `MAX_EXPIRATIONS=50` (non-default tickers), `REQUEST_SLEEP=0.5`, and for a manual `all` run only `UNIVERSE_SIZE=5000`, `MIN_MARKET_CAP=9000000` (the workflow never passes `all`, so those two are unused)
- **Step 1, Fetch option chains:** `TICKERS=$(cat api/All.txt) ROTATE_STALE=500 bun scripts/options-data.ts`. The universe is the 27 defaults plus the tickers of `api/All.txt` (356 lines, 332 new after the aliases and duplicates, 359 symbols). Then the stale cache rotation (PR #216): the 500 cached tickers outside that list with the oldest `updated` stamp, with their own budget of 500 writes on top of `MAX_FETCHES`. The cash indices SPX, NDX, DJX and RUT are default tickers, so they are refreshed in the list with their expiration rule; XSP (cached, no longer a default) is picked by the rotation like any other file, with `MAX_EXPIRATIONS=50`. The separate `api/Indices.txt` step was removed on 2026-10-26 (it only refreshed XSP). With about 2,700 other cached files, every file is refreshed within about 6 weeks; until then a file keeps the data of the run that last wrote it (its `updated` field says when)
- **Step 2, Commit updated data:** `bun ./scripts/data-commit.ts --skip-ci api` (the shared data commit, no squash here): only files whose values changed, commit `chore(data): update data` with `[skip ci]` in the body, push. A rejected push (`main` moved during the run) is rebased (`-X theirs`, the fresh data wins a conflict) and retried, up to 4 attempts; a failed rebase or the last failed push fails the run (red), nothing is lost silently
- **Step 3, Deploy the site:** only when step 2 pushed, `gh workflow run github-pages.yml`
- **Duration:** 9 to 14 min (6 runs so far)
- **When it fails:** a stopped run prints `[ stop     ] 3 consecutive errors, assuming rate-limited or blocked` (Yahoo or Cboe blocked the runner); what was written before the stop is committed. Rerun later by hand. A red run with `push failed twice` or `rebase ... failed` pushed nothing: rerun the workflow (fresh files are skipped only inside the weekend window, see [Freshness](#freshness-which-files-a-run-skips))

## Backtest backup (`backtest-backup.yml`)

- **Trigger:** Saturday 12:00 ET (`0 12 * * 6`, after the weekly refresh; with empty inputs: the preset from the committed files, no fresh fetch) and `workflow_dispatch` with the inputs `tickers` (space or comma separated; empty = the preset, the 27 default tickers; `all` = every file of `api/options`) and `refresh` (fetch fresh data first; refused together with `all`, that would be the whole universe)
- **Steps:** input check, checkout, setup Bun, with `refresh` `bun scripts/options-data.ts` (with `TICKERS` = the input, or no `TICKERS` for the preset), `bun scripts/backtest-backup.ts $BACKUP_TICKERS | tee -a $GITHUB_STEP_SUMMARY` (with `pipefail`), commit `chore(data): backtest backup [skip ci]` and push with up to 3 rebase retries (`git rebase -X theirs`)
- **Result:** `api/history/<YYYY-MM>/<YYYY-MM-DD-HH-mm>.zip` (ET, to the minute, never overwritten; a taken minute moves forward) and `api/history/index.json`. Not deployed by itself (archive-only push), it reaches the site with the next deploy
- **Timeout:** 30 min. **Concurrency:** `data-refresh`
- **When it fails:** `not a ticker name` or `no file in api/options for: X` means a wrong input (nothing is written); fix the input and run again

## Dependency Updates and npm-check-updates

- **`dependency-updates.yml`:** manual, inputs `target_branch` (default `main`) and `commit_message` (default `chore(deps): update dependencies`). Runs `bunx npm-check-updates -u`, `bun install -E`, `bun run test`, `bun run build`, `bun run build-github-pages`; when anything changed, commits `package.json` and `bun.lock` and pushes straight to the target branch, then starts `github-pages.yml` for that branch (`curl --fail-with-body`, an API error fails the step). A rejected push is retried once after `git pull --rebase`; a rebase conflict (`package.json`, `bun.lock`) or a second failed push fails the run. It does not run the browser tests and opens no PR: a PR with auto-merge needs repository settings that are off today (see the open question below)
- **`npm-check-updates.yml`:** Sunday 10:00 ET (`0 10 * * 0`) and manual, the same bump followed by `bun install -E` (exact versions, like CI), tests, build, `clean`, Pages build; nothing is committed. Use it to see whether the newest versions still pass before running `dependency-updates.yml`
- **Open question (2026-10-26): dependency updates through a PR with auto-merge.** Not possible with today's repository settings (checked with `gh api`): `allow_auto_merge` is `false`; "Allow GitHub Actions to create and approve pull requests" is off (`can_approve_pull_request_reviews: false`), so `gh pr create` with `GITHUB_TOKEN` is refused; `main` has no branch protection or ruleset, so `gh pr merge --auto` would merge at once without waiting for CI; and a PR opened with `GITHUB_TOKEN` starts no `pull_request` workflow, so `ci.yaml` would not run on it at all. It needs the owner's decision on all four (enable auto-merge, allow Actions to create PRs, a ruleset that requires the `build` and `e2e` checks, and a PAT or GitHub App token for the PR so CI starts)

## The data fetcher `scripts/options-data.ts`

One Bun script, no dependencies. It reads Yahoo (cookie and crumb, `v7/finance/options`, `v8/finance/chart`) and overlays the Cboe delayed greeks, open interest and volume (`cdn.cboe.com/api/global/delayed_quotes/options/<SYM>.json`) by OCC symbol. It writes:

| File | What |
|---|---|
| `api/options/<SYM>.json` | the chain of one ticker: `symbol`, `updated` (ISO time with offset), `date` (the trading day the data belongs to), `underlyingPrice`, `greeks` (Cboe overlay stats), `expirations`, `quotes` |
| `api/options/index.json` | `files` (cached tickers), `count`, `names` (company names), `no_options` (tickers checked without listed options, with the check date), `defaults` (the built-in default list). Rewritten only when one of them changed |
| `api/charts/<SYM>.json` | 1 year of daily bars for the Chart tab (`CHART_CACHE`), also for the Yahoo futures `ES=F NQ=F YM=F RTY=F MES=F MNQ=F MYM=F M2K=F` on every run (PR #214, candles only) |
| `api/cache.json` | `{ "version": 1, "date": "<trading day>" }`, the newest data day, written when any chain was written |
| `api/history/<YYYY-MM>/<day>.zip` and `api/history/index.json` | the day archive, only with `HISTORY=1` |

The run prints a `[ config   ]` block with every setting, `[ universe ]`, `[ queue    ]` (and `[ rotate   ]`), one line per ticker (`new`, `updated`, `unchanged`, `no-options`, `failed`), `[ done     ]`, the chart pass and the list of written files. New tickers are appended to `$GITHUB_STEP_SUMMARY` in CI. Every file is written atomically (`<file>.tmp`, then rename). The process exits with 1 only on an unexpected error; failed tickers keep their old file and do not fail the run

### What a run covers

- **Universe:** the default list (`DEFAULT_SYMBOLS`, or `DEFAULT_TICKERS` when set), then `TICKERS` added on top (never replacing the defaults). With the argument `all` the discovered universe follows: the NASDAQ screener by market cap merged with the Cboe optionable list (else Cboe alone, else a tiny built-in list), `UNIVERSE_SIZE` symbols, `MIN_MARKET_CAP` floor. Any other argument is an error
- **Queue:** SPY, SPX, QQQ, NDX first (unless fresh; with a fixed list only those in it), then missing files (universe order), then stale files oldest `updated` first, then with `ROTATE_STALE=N` the N rotation picks. Tickers on the no-options skiplist without a cached file are not retried for `SKIP_RECHECK_DAYS`, also when a fixed list (`TICKERS`) names them
- **Stops:** at `MAX_FETCHES` written files (plus N for the rotation), after `RATE_LIMIT_HITS` consecutive failures (the chart pass is then skipped too), or after `SOFT_DEADLINE_SECONDS`
- **Per ticker:** the expirations (by rule for a default ticker, else the nearest `MAX_EXPIRATIONS`), one Yahoo request per expiration, the spot from the last daily close, the Cboe overlay. A rate limit, an HTTP error (except 404), a timeout or a non-JSON answer fails the whole ticker (its old file stays); only an answer of the wrong shape skips one expiration. "No options" is recorded only when the chain is really empty
- **Chart pass:** after the options pass, priority symbols and the 8 futures first, then tickers without a chart file, then stale ones oldest first, at most `CHART_MAX_FETCHES`. With a fixed list (every workflow run) the list itself, then the `ROTATE_STALE` picks whose chain the run wrote, with their own budget on top of `CHART_MAX_FETCHES` (t20, same file format and pacing), so within the ~6 week rotation cycle every cached ticker gets candles. A `failed no chart data` line (Yahoo answered 404 or an empty body, often a delisted ticker) does not count toward `RATE_LIMIT_HITS`, only HTTP errors, timeouts and rate limits stop the pass

### Default tickers and their expirations

The 27 defaults, written once in `DEFAULT_SYMBOLS` and published as `defaults` in `api/options/index.json` (the app's ticker hint and backup preset read it there):

`SPX NDX DJX RUT IWM SPY QQQ DIA NVDA AAPL MSFT AMZN GOOGL TSM GOOG META AVGO LLY MU WMT AMD JPM V BRK-B XOM ASML JNJ`

A default ticker keeps its expirations by rule (`selectDefaultExpirations`, PR #196), not by `MAX_EXPIRATIONS`:

1. every listed expiration up to 42 calendar days out (the dailies)
2. weeklies up to 92 days: Fridays, or the Thursday before a Friday holiday
3. monthlies (the 3rd Friday, the Thursday before it when that Friday is a holiday) and quarter-ends (the last business day of March, June, September, December) up to 366 days
4. no LEAPS beyond a year

That is about 40 expirations for SPX, 20 for SPY and QQQ, 10 to 17 for a stock. `KEEP_EXPIRATIONS=1` never keeps for a default what the rule drops. `EXPIRATION_RULE=0` gives the defaults `MAX_EXPIRATIONS` too (a quick local run). The holiday calendar (`US_MARKET_HOLIDAYS`) covers 2025 to 2028 and must be extended for later years

### Freshness: which files a run skips

A file counts as fresh only inside the weekend window: from Friday 20:00 to Sunday 18:00 ET, a file written after Friday 20:00 is fresh and skipped (`isFreshAt`). Every other time every file is stale. In practice the Saturday weekly run does not refetch what an earlier step or a rerun that weekend already wrote, and every weekday run fetches everything it queues

### Environment variables and arguments

| Variable | Default | Meaning |
|---|---|---|
| argument `all` | off | append the discovered auto-universe after the defaults and `TICKERS`; any other argument is an error |
| `DEFAULT_TICKERS` | built-in list | replaces the default list for this run (space or comma separated); blank keeps the built-in list. `index.json` `defaults` always holds the built-in list |
| `TICKERS` (or `TICKER`) | none | tickers added on top of the default list |
| `MAX_FETCHES` | 500 | successful writes per run (the rotation brings its own budget) |
| `MAX_EXPIRATIONS` | 12 | expirations per non-default ticker (the nearest ones) |
| `EXPIRATION_RULE` | 1 | 0 = the defaults use `MAX_EXPIRATIONS` too |
| `KEEP_EXPIRATIONS` | 0 | 1 = keep the later expirations already in the file; they get the Cboe overlay (greeks, OI, volume) but keep their old bid, ask, last and IV |
| `ROTATE_STALE` | 0 | with a fixed list: also refresh the N oldest other cached tickers, own budget of N writes; off with `all` |
| `DRY_RUN` | 0 | 1 = print the work queue with its phases (priority, coverage, refresh, rotate) and stop; nothing is fetched or written |
| `CONCURRENCY` | 1 | parallel ticker workers (integer >= 1) |
| `REQUEST_SLEEP` | 0.6 | seconds each worker waits after a written file |
| `RATE_LIMIT_HITS` | 3 | consecutive failures that stop the run |
| `SOFT_DEADLINE_SECONDS` | 0 | stop starting new tickers after this many seconds (0 = off) |
| `SKIP_RECHECK_DAYS` | 30 | days before a no-options ticker is tried again |
| `CBOE_GREEKS` | 1 | 0 = no Cboe overlay |
| `CBOE_GREEKS_TIMEOUT` | 10 | seconds per Cboe request |
| `CBOE_MIN_INTERVAL` | 1 | minimum seconds between Cboe requests, shared by all workers |
| `CBOE_BACKOFF` | 30 | first pause after a Cboe 429 (doubles per retry, every worker waits) |
| `CBOE_RETRIES` | 3 | retries after a 429; then the ticker fails and keeps its old file |
| `CHART_CACHE` | 1 | 0 = no chart pass |
| `CHART_MAX_FETCHES` | 500 | chart files written per run; the rotation picks bring their own budget on top |
| `HISTORY` | 0 | 1 = write the default tickers into the day zip and rotate old zips |
| `HISTORY_KEEP_DAYS` | 14 | daily zips older than this many days are deleted (0 = keep all) |
| `HISTORY_KEEP_BACKUP_DAYS` | 14 | the same for backups (by the date in their name) |
| `UNIVERSE_SIZE` | 6000 | `all` only: symbols considered |
| `MIN_MARKET_CAP` | 9000000 | `all` only: USD floor for the NASDAQ screener rows |
| `NASDAQ_TIMEOUT` | 20 | `all` only: seconds before the NASDAQ screener counts as failed |
| `SYMBOL_ALIASES` | none | extra `SCREENER=YAHOO` pairs, comma separated (built in: `BRK.B`, `BRKB` -> `BRK-B` and a few more) |
| `TIMEZONE` | `America/New_York` | market time zone for "today", the trading day and freshness |
| `VERBOSE` | off | also print the old timestamped progress lines |

### Build your own cache locally

```bash
bun install -E
DRY_RUN=1 ./scripts/options-data.ts                     # see what would be fetched, writes nothing
./scripts/options-data.ts                               # the 27 default tickers, one at a time
CONCURRENCY=4 REQUEST_SLEEP=0.1 ./scripts/options-data.ts   # the same, like the hourly workflow
TICKERS="PLTR HOOD" ./scripts/options-data.ts           # the defaults plus these
DEFAULT_TICKERS="SPY" TICKERS= ./scripts/options-data.ts    # only SPY
EXPIRATION_RULE=0 MAX_EXPIRATIONS=5 ./scripts/options-data.ts   # quick: 5 expirations per ticker
./scripts/options-data.ts all                           # everything (hours, rate limits likely)
bun run app                                             # the app reads your fresh api/
```

Then open the app and choose Settings -> Data source -> Advanced -> **Always cache** if a local proxy is running, otherwise the app uses the cache by itself. The fetcher changes tracked files in `api/`: discard them before committing (`git checkout -- api`), the workflows publish the cache

## Archive and backups (`api/history`)

- **Day archive:** a final hourly run (`HISTORY=1`) writes the files of the default tickers into `api/history/<YYYY-MM>/<YYYY-MM-DD>.zip` (entries `<day>/<SYM>.json` plus `<day>/manifest.json`), the last state of that trading day. A ticker whose new file differs from its zip entry only in the `updated` stamp keeps the entry, so a later final run with unchanged data commits nothing. A damaged day zip is started afresh (the old one stays in git history) and the run goes on
- **Backups:** `bun run backtest:backup` (no arguments = the 27 defaults, a default without a file is left out; `all` = every file; `SPY NDX` = only those, a ticker without a file is an error). A byte-for-byte copy into `api/history/<YYYY-MM>/<YYYY-MM-DD-HH-mm>.zip`, never overwritten
- **Rotation:** on every final run, daily zips older than `HISTORY_KEEP_DAYS` (14) calendar days and backups older than `HISTORY_KEEP_BACKUP_DAYS` (14) are deleted, an emptied month folder too; `0` keeps forever. The repository variables of the same names override the 14
- **Index:** `api/history/index.json` lists every snapshot on disk and its tickers; it follows the disk, so cleaning up is deleting a zip or a month folder and committing
- **In the app:** the "As of" selector lists them; see [Usage](usage.md#backtest-as-of)

## Data sizes and the Pages limit

Measured on `main` 2026-10-26:

| Part | Size |
|---|---|
| `api/options` (3,060 ticker files) | 212 MB |
| `api/charts` (792 files) | 9.3 MB on disk, 8.6 MB of JSON, about 10.8 KB a file (one year of daily bars) |
| `api/history` (6 day zips) | 18 MB, 2.9 to 3.4 MB a day |
| `api/` in total | 240 MB |
| one chain file | 0.1 to 3 MB (SPY 2.7 MB, SPX 1.3 MB in the committed weekly state), about 7 times less zipped |

**Candles for every cached ticker:** since the chart pass covers the rotation, the 2,278 cached tickers without a chart file get one within about 6 weeks: 2,278 x 10.8 KB = about 25 MB more, so `api/charts` ends near 33 MB (3 % of the 1 GB limit). Each weekly run then rewrites about 870 chart files (the list plus 500 rotated), about 9 MB of JSON, which grows the git history (not the site) by a few MB a week. The weekly run gets about 5 minutes longer (500 more chart requests at `REQUEST_SLEEP=0.5`)

The site deploys all of `api/` with the app (`bun run build` copies it to `dist/api`). GitHub Pages publishes at most 1 GB per site, so about 750 MB are left. Watch the daily zips (about 3.4 MB a day with the 27 defaults, kept 14 days, so about 50 MB) and especially `BACKTEST_TICKERS=all` (tens of MB per hour, rotated after 14 days): with hourly backups of everything the limit is reached within days

## Local data runner (`bun run data:*`)

The frequent data work runs on the owner's Mac (owner, 2026-10-26): every hourly slot of the old schedule, while GitHub keeps the rare ones above. One module, `scripts/data-local.ts` (Bun, node built-ins only, tests in `scripts/data-local.test.ts`). All fetch logic stays in `scripts/options-data.ts`; the runner only schedules it, commits the same files the workflows commit and pushes them

### Commands

| Command | What it does |
|---|---|
| `bun run data:setup` | first time and repair, safe to run again: checks bun, git, `gh auth status` and the network, creates or repairs the runner worktree, writes the launchd agent, checks it with `plutil -lint` and loads it, runs a dry check of the partial job, prints the status |
| `bun run data:status` | one screen: schedule installed, running or paused; next partial run (New York and local time); last run of every job (start, duration, ok / failed / skipped and why); last data commit on `origin/main`; the lock; the log size |
| `bun run data:logs` | follows the log (`tail -f`); `bun run data:logs -n 200` prints the last 200 lines and stops |
| `bun run data:run <job>` | runs a job now in the foreground with live output, exactly what launchd runs (also appended to the log); `--dry-run` fetches and commits nothing |
| `bun run data:pause` / `data:resume` | unloads / loads the launchd agent, the plist stays |
| `bun run data:uninstall` | unloads the agent and deletes its plist |
| `bun run data:help` | this list |

Advanced (part of setup or of every run, rarely needed by hand): `bun scripts/data-local.ts install [--no-load]` (rewrite the plist; `--no-load` leaves launchd alone), `unlock` (removes a lock whose process is gone), `runner` (create or repair the worktree only). `pause`, `resume` and `uninstall` take `--dry-run` (print the `launchctl` command only)

### Jobs

| Job | Same work as | Scheduled here | Commits | Then |
|---|---|---|---|---|
| `partial` | `update-partial-data.yml` | Mon-Fri 8:45, 9:45 ... 16:45, 17:15, 18:15, 19:15 New York time | from 16:30 New York time (final run): the day zip in `api/history` and `api/cache.json`, like the workflow; the hourly JSON never | asks GitHub for a Pages deploy (`gh workflow run github-pages.yml`), which refreshes the default tickers itself and publishes |
| `weekly` | `update-data.yml` (defaults + `api/All.txt` + `ROTATE_STALE=500`) | no (GitHub, Saturday) | all of `api/` | Pages deploy when it pushed |
| `backup [tickers]` | `backtest-backup.yml` | no (GitHub, Saturday) | `api/history` | nothing (reaches the site with the next deploy) |
| `deps` | `npm-check-updates.yml` | no (GitHub, Sunday) | nothing, lists newer versions | nothing |

### How a run works

1. A scheduled partial run first checks the New York window (the workflow's guard): weekdays from 8:40, final from 16:30; outside it the run is `skipped` (a slot launchd catches up on Saturday after the Mac slept)
2. Lock `run.lock` with the pid: a run that finds a live lock is `skipped` (`locked by pid ...`); a lock whose process is gone is removed and the run goes on
3. Offline (github.com or Yahoo cannot be resolved): `skipped`, nothing else happens
4. The runner worktree (default `.worktrees/gex/data-runner` next to the checkout, a detached HEAD, never your own `gex/` checkout; after a squash of `main` its old tip counts as pushed, `unpushedCommits`) is created when missing, re-linked when broken, then reset to the newest `origin/main` and its untracked `api/` files removed. When it holds a commit that is not on `origin/main` (a push failed twice earlier) the run stops (`failed`) and prints the two commands to push or drop it: data commits are never thrown away silently
5. The fetcher runs with the workflow's settings (`bun scripts/options-data.ts`), output live in the terminal or in the log
6. Commit of the job's paths (nothing changed -> no commit), push to `main`; a rejected push is retried once after `git rebase -X theirs origin/main` (the fresh data wins a conflict), a second failure marks the run `failed`
7. The Pages deploy request (needs `gh auth login`; a failure is only a warning), the runner is reset to `origin/main`, the result goes to `state.json` (what `data:status` shows)

### launchd

- **Agent:** `~/Library/LaunchAgents/com.daggerok.gex-data.plist`, label `com.daggerok.gex-data`, domain `gui/<uid>`. It runs `bun <runner>/scripts/data-local.ts run partial --scheduled` in the runner (so the runner's script, always `origin/main`, updates itself), `PATH` with the folders of bun, git and gh, no `RunAtLoad`
- **Slots:** `StartCalendarInterval`, 60 entries (5 weekdays x 12 slots) in the Mac's local time. The Mac is on New York time (`date +%Z` -> EDT / EST), so they are the New York slots as written and daylight saving needs nothing. On a Mac in another zone `data:setup` converts them for the current DST state; in the weeks when the two zones switch on different dates they are an hour off and the New York window guard skips the early ones; run `data:setup` again after a switch
- **Sleep:** launchd runs a slot missed while the Mac slept once after it wakes (several missed slots give one run); a Mac that is off misses them
- **Logs and state:** in `gex-data-state/` next to the gex checkout, outside every repo: if you are in `gex`, it is `../gex-data-state` (resolved from the main checkout through `git rev-parse --git-common-dir`, never from the runner worktree, which is reset every run). Inside: `gex-data.log` (launchd stdout and stderr, `data:logs`), `state.json` and `run.lock`. `data:status` prints the absolute path. The folder is never committed and no run deletes it
- **Migration:** the first version kept them in `~/Library/Logs/gex-data.log` and `~/Library/Application Support/gex-data/`; `data:setup` (or `bun scripts/data-local.ts migrate`) moves the log and `state.json` once, drops a stale old lock and the empty old folder, and stops while an old run still holds the lock. A file already in `gex-data-state/` wins, the old one stays and setup says so

### First-time setup

1. `cd gex && git pull` (the runner scripts must be on `main`)
2. `gh auth status` (else `gh auth login`): the Pages deploy after a run uses it
3. `bun run data:setup` and read its last screen: `schedule installed and running`, the next partial run, `partial ... ok: dry run`
4. Wait for the next slot, or try one real run now: `bun run data:run partial` (outside the market hours it runs too: a manual run skips the window guard; from 16:30 it is a final run and commits the archive)
5. Check `bun run data:status` from time to time; `bun run data:logs -n 200` shows the last runs

### Troubleshooting

| You see | Do |
|---|---|
| `schedule not installed` | `bun run data:setup` |
| `installed but PAUSED` | `bun run data:resume` |
| `skipped - offline` | nothing, the next slot runs when online |
| `skipped - locked by pid N` | a run is still going (`bun run data:logs`); a lock left by a crash is removed by the next run |
| `failed - the runner holds 1 commit(s) that are not on origin/main` | run one of the two printed commands (push or drop), then `bun run data:run partial` |
| `failed - ... exited with 1` | the fetcher failed (Yahoo or Cboe blocked): `bun run data:logs -n 200`, the next slot retries |
| `pages: WARNING the deploy request failed` | `gh auth login`; the data was pushed anyway, the next deploy publishes it |
| `<runner> exists but is not a worktree` | move that folder away (it is never deleted for you), `bun run data:setup` |

## Local run commands

| Command | What it starts | Ports |
|---|---|---|
| `bun run all` | the app (Parcel dev server) and the local proxy, foreground, Ctrl+C stops both | 1234 and 8787 |
| `bun run app` | only the app (without a proxy it shows the cache) | 1234 |
| `bun run proxy` | only the local proxy | 8787 |
| `bun run start` | `all` in the background under pm2 (process name `app`); `bun run ps`, `logs`, `restart`, `stop` (`pm2 kill`) manage it | 1234 and 8787 |
| `bun run build` | production build to `dist/` plus a copy of `api/` | |
| `bun run build-github-pages` | the same with the `/gex/` public URL | |
| `bun run backtest:backup [TICKERS or all]` | one backup zip, see above | |
| `bun run status` | nothing: shows what runs, see below | reads 1234 and 8787 |

**Status (`bun run status`, `scripts/status.ts`):** one read-only screen, under 2 s (every probe has a timeout: 0.8 s for HTTP, 1.5 s for a command). Rows: the app (pid and command of the port holder, URL), the local proxy (`/health`), the TradingView live mode (from `/api/futures/status`: live, starting with the progress and the websocket counts like `ES 3,200/5,560`, login needed, rate limited, off; since when, the roots, until when the auth token is valid), the newest CME daily volume file (`api/futures/cme/`), a standalone `tv:futures` process (a warning when it runs next to the proxy's live mode: two websockets on one session), the TradingView session file (path and presence only, never read), the pm2 process `app` (pm2 is asked only when its daemon already runs, so the status never starts one), the data runner (schedule, next partial run, last runs, lock, the same facts as `data:status` without its dry run) and the age of `api/futures/*.json` with whether they differ from git (a commit publishes them). The futures files are those of the checkout the running proxy works in (its cwd), else this one. Every part that does not run names the command that starts it; the last line sums up: `Everything for live data is running`, `Live data is off: run bun run proxy` (or `bun run all`), `Live data is starting (...)` or what TradingView needs. Colour only in a terminal (`NO_COLOR` turns it off). `--json` prints the facts for scripts (exit code 0 either way). The proxy's status carries `tokenValidUntil` (the expiry time, never the token) since this command

**Port pre-check (PR #224):** `app`, `proxy`, `all` and `start` first run `scripts/check-ports.ts`. When a port is taken it prints the port, the pid and command of the holder (`lsof` and `ps`) and a hint, exits with 1 and starts nothing (`all` and `start` check both ports before either starts, so half a stack never runs). `APP_PORT` moves the app (Parcel gets `--port ${APP_PORT:-1234}`), `PORT` moves the proxy; the same port for both is refused. A moved proxy also needs its URL in Settings -> Advanced

**The proxy** (`scripts/options-local-proxy.ts`) listens on `127.0.0.1` only (`HOST=0.0.0.0` opens it to the LAN on purpose; it relays your own Yahoo session and IP) and answers `/health`, `/api/options`, `/api/cboe`, `/api/chart`, `/api/nasdaq`, `/api/search`. **CORS allowlist (PR #207, `scripts/proxy-cors.ts`):** a browser page may use it only when served from `localhost` or `127.0.0.1` (http or https, any port) or from exactly `https://daggerok.github.io`; any other origin gets 403 and no CORS header. Requests without an `Origin` (curl) are served. Only allowed origins get `Access-Control-Allow-Private-Network: true` on Chrome's private network preflight

**How the app finds it (PR #210, #212):** see [Usage: data sources](usage.md#where-the-data-comes-from) and [Configuration](configuration.md#data-source)

## Tests

| Command | What runs | Where |
|---|---|---|
| `bun test` | every `*.test.ts` (unit tests: `src/`, `src/*/`, `scripts/`) | locally and CI job `build` |
| `bun run test:e2e` | every `src/*.e2e.ts` in headless Chromium (Playwright) | locally and CI job `e2e` |
| `bun run test:e2e board` | only the e2e checks whose file name contains `board` | locally |
| `bun build --target=bun scripts/options-data.ts --outfile=/dev/null` | the fetcher still bundles | locally and CI job `build` |

- **e2e runner (`src/e2e-run.ts`):** builds the app once into a temp folder, then runs each check in its own process with its own browser, copy of the build and port (`src/e2e-site.ts` serves it with the SPY and QQQ data), `min(4, CPU count)` at a time (`E2E_JOBS=1` for one at a time). Output of a check is printed when it ends, the exit code is 1 when any failed
- **Helpers:** `noProxy(page)` makes the default proxy port fail so the app uses the cache; `startFakeProxy()` stands in for the local proxy
- **Layout guard:** `src/layout.e2e.ts` checks at three window sizes that no tab scrolls the page, the footer sits at the bottom with no gap above it and looks the same on every tab
- **Setup once:** `bunx playwright install chromium`. Browser checks run with `--mute-audio`
- **Naming:** unit tests `*.test.ts`, browser tests `*.e2e.ts`, never the other way, so `bun test` never starts a browser
