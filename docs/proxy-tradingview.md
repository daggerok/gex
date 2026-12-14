# Local proxy and TradingView live mode

The local proxy, the TradingView live mode for futures and stocks, the source labels, security and troubleshooting. Back to the [README](../README.md)

The browser cannot call Cboe, Yahoo, NASDAQ or TradingView directly (no CORS, cookies, a websocket), so live data goes through a small Bun proxy on your own computer, `scripts/options-local-proxy.ts`. The same process runs the **TradingView live mode** for the index futures options (`/ES`, `/NQ`, `/YM`, `/RTY`). Without the proxy the app shows the cache published with the site.

<!-- toc -->
<a id="toc"></a>

**Contents**

- [What runs where](#what-runs-where)
- [Commands](#commands)
- [First-time setup](#first-time-setup)
- [The source label next to the ticker](#the-source-label-next-to-the-ticker)
- [What the TradingView live mode does](#what-the-tradingview-live-mode-does)
- [Stocks and indices (TradingView hybrid)](#stocks-and-indices-tradingview-hybrid)
- [CME open interest cross-check](#cme-open-interest-cross-check)
- [What auto-discovery does](#what-auto-discovery-does)
- [On GitHub Pages](#on-github-pages)
- [Publishing the futures files](#publishing-the-futures-files)
- [Status lines of tv:check and tv:futures](#status-lines-of-tv-check-and-tv-futures)
- [Troubleshooting](#troubleshooting)
- [Security](#security)
<!-- /toc -->

<a id="what-runs-where"></a>
## What runs where

```text
 your computer                                                                 internet
 ┌──────────────────────────────────────────────────────────┐
 │ browser: the app (http://localhost:1234 or GitHub Pages)  │
 │   options tickers ── GET /api/cboe, /api/options ...  ─┐  │
 │   /ES, /NQ ...    ── GET /api/futures/live?root=ES ──┐ │  │
 └──────────────────────────────────────────────────────┼─┼──┘
 ┌──────────────────────────────────────────────────────┼─┼──┐
 │ bun run proxy (127.0.0.1:8787, one process)          │ │  │
 │   relays ───────────────────────────────────────────────┴──┼──> Cboe, Yahoo, NASDAQ
 │   TradingView live mode (scripts/tv/live.ts)         │    │
 │     session: ~/.config/gex/tradingview.env (600)     │    │
 │              or imported from Chrome by itself       │    │
 │     1 websocket, quote sessions of <= 3,000 options ─┼────┼──> data.tradingview.com (bid, ask, OI, volume)
 │     scanner at start + every minute ─────────────────┼────┼──> scanner.tradingview.com (bid, ask, greeks)
 │     server-sent events to the page <─────────────────┘    │
 │     api/futures/<ROOT>.json rewritten on change (15 s)     │
 └────────────────────────────────────────────────────────────┘
```

[back to contents](#toc)

<a id="commands"></a>
## Commands

| Command | What it does |
|---------|--------------|
| `bun run all` | the app (http://localhost:1234) and the proxy (http://localhost:8787) with the TradingView live mode, in the foreground; Ctrl+C stops both |
| `bun run proxy` | only the proxy, with the TradingView live mode (`GEX_TV=0 bun run proxy` leaves the live mode off) |
| `bun run app` | only the app (no proxy: the cache) |
| `bun run start` | the same as `all` under pm2 in the background; `bun run ps`, `bun run logs`, `bun run restart`, `bun run stop` |
| `bun run tv:session` | imports the TradingView session cookie from Chrome into `~/.config/gex/tradingview.env` (`--probe` lists the Chrome profiles, `--dry-run` writes nothing, `--prompt` asks for the value instead) |
| `bun run tv:check` | checks the session: one status line (below) |
| `bun run tv:futures --once` | writes `api/futures/<ROOT>.json` once and exits, for publishing (`--once ES` one root, `--micros` adds MES, MNQ, MYM, M2K) |
| `bun run tv:futures` | the files only, without the proxy: keeps running and rewrites them every minute (`--watch 2m`, `--refresh 10m` change the intervals) |

Ports: `APP_PORT` moves the app, `PORT` the proxy; each command checks its ports first and starts nothing when one is taken (it names the process holding it)

[back to contents](#toc)

<a id="first-time-setup"></a>
## First-time setup

1. `bun install -E`
2. Log in to https://www.tradingview.com in **Chrome** (the account needs CME data for realtime futures options; without it quotes are 10 minutes delayed)
3. `bun run tv:session`: reads the session cookie of the Chrome profile that used TradingView last. macOS asks once to allow access to the Keychain item "Chrome Safe Storage" (click **Always Allow**); the value is written to `~/.config/gex/tradingview.env` (mode 600) and never printed. You can skip this step: the proxy imports the session by itself when the file is missing
4. `bun run tv:check` must print `ok`
5. `bun run all`, open http://localhost:1234, enter **`/ES`** (or `ES1!`, `/NQ`, `/YM`, `/RTY`, `/MES`...). A plain `ES` stays the Eversource Energy stock. Right after the start the page shows the last file, and within a few seconds the label turns `LIVE TV hh:mm:ss` by itself (a TradingView scanner snapshot first, then the options join the stream one by one, see [fast start](#what-the-tradingview-live-mode-does))

[back to contents](#toc)

<a id="the-source-label-next-to-the-ticker"></a>
## The source label next to the ticker

| Label | Meaning |
|-------|---------|
| `LIVE CBOE`, `LIVE YAHOO`, `LIVE NASDAQ` | an options ticker loaded through the proxy from that provider |
| `CACHE 2026-10-23` | an options ticker from the cache published with the site, of that trading day (amber when it is not today's) |
| `CACHE 2026-10-25 21:40` | a futures ticker from its file `api/futures/<ROOT>.json`, written at that New York time (no proxy, or before the live stream sent its first snapshot) |
| `TV starting… ES 1/4` | the live mode is reading the futures right after the proxy started (front contract, option list, scanner snapshot, the open future first; a few seconds): the file is shown meanwhile and the page switches to live by itself, no reload |
| `LIVE TV 10:05:07` | a futures ticker in the TradingView live mode: the time (New York) of the last update, it changes every few seconds while the market moves; the Desk header says the same (`as of 2026-10-26 10:05:07 ET · LIVE TV`). While the proxy still adds options to its stream the tooltip says how far it is (`ES 3,200/5,560`): those stream tick by tick, the rest show the scanner snapshot |
| `TV 15m delayed 10:05:07` | a stock or index (SPY, SPX, NVDA...) through the TradingView hybrid: OPRA option quotes 15 minutes late, greeks from TradingView's scanner, open interest from Cboe; the time of the last update (New York). Before TradingView delivers, or when it cannot, the provider's own label stays (`LIVE CBOE`) |
| `TV LOGIN` | the live mode has no valid session: log in to tradingview.com in Chrome, the proxy picks it up within 3 minutes (or run `bun run tv:session`); the last file is shown meanwhile |
| `TV PAUSED` | TradingView answered 429 or 403: no requests for 15 minutes, then 30, 60, at most 120 if it repeats; it resumes by itself |
| `TV RECONNECTING` | the websocket dropped (network, sleep): the proxy reconnects by itself (5 s, doubling to 5 min) and subscribes everything again |
| `TV ERROR` | anything else; the tooltip has the message and the proxy retries |

The tooltip of the label says the same in full sentences (English and Russian)

[back to contents](#toc)

<a id="what-the-tradingview-live-mode-does"></a>
## What the TradingView live mode does

- **Session:** the proxy reads `~/.config/gex/tradingview.env` on every token request (so a new `tv:session` needs no restart). Missing or rejected -> it imports the session from Chrome by itself, but only once per new Chrome login (it compares a hash of the encrypted Chrome cookie, so the Keychain dialog shows at most once), and looks again every 3 minutes. The 4-hour auth token is renewed 15 minutes before it expires and sent on the open websocket
- **Fast start:** right after the proxy starts it reads each future (the one a page has open first): front contract, option list, then one or two scanner requests with bid, ask, IV and greeks of the whole window. With the open interest of the last file (`api/futures/<ROOT>.json`, the exchange's daily figure, equal to the CME Daily Bulletin) that is the first snapshot, about a second per future, so the page is `LIVE TV` within a few seconds instead of 1.5 to 3 minutes. Volume and last of the file are used only when it is of the same trading day
- **Data:** one websocket to TradingView, one or more quote sessions per future (at most 3,000 options each: ES about 5,600 options in 2 sessions, NQ about 4,900 in 2, YM and RTY one each), every expiration up to and including the nearest monthly, strikes within ±6% of the forward. The options join the websocket in the background, 50 per message half a second apart (about 3 minutes for all four futures), the most important first: the future the page has open (opening another one moves it to the front), the expirations selected on the page (`GET /api/futures/focus`), then the strikes nearest the forward of every expiration in 1% bands, the nearest expiration first. Each option streams bid, ask, last, volume and open interest from its first answer on; until then it keeps its scanner values. The scanner is read again once a minute per future (also during the subscription, so the options not streaming yet stay fresh)
- **Greeks:** the websocket carries no IV or greeks, so the app prices every option with a two-sided quote itself, Black-76 on its expiration's put-call parity forward (`src/vix-pricing.ts` `liveFuturesGreeks`); options without a two-sided quote keep TradingView's scanner greeks, which also serve as a cross-check
- **To the page:** server-sent events: the whole chain once (a snapshot), then only the changed options every 500 ms. The page applies them in place, keeps the tab, the expirations and the scroll position, and recalculates the levels at most once a second (slower when one update is heavy: it keeps itself under 5% of a CPU core); the Chart tab fetches its candles again every minute
- **Files:** `api/futures/<ROOT>.json` (and `dist/api/futures/` when `dist/api` exists) are rewritten every 15 s when something changed, so a reload, `bun run app` or the published site after a commit show the latest state
- **Without the stream** (no proxy, an older proxy, `GEX_TV=0`): the futures ticker reads its file once per load, as before

Measured on 2026-10-25 (Sunday evening session, ES, MacBook): proxy with the live mode of 4 futures about 2% of one CPU core and 200 MB; the browser tab with one ES expiration 3.8% of a core (an update takes about 15 ms from the event to the redrawn Desk), with all 20 ES expirations 8% (about 115 ms per update, paced to every 2 s); the standalone `tv:futures` about 0.8% of a core and 125 MB

[back to contents](#toc)

<a id="stocks-and-indices-tradingview-hybrid"></a>
## Stocks and indices (TradingView hybrid)

With the proxy running and a TradingView session, a stock or index ticker that loaded live from CBOE (or NASDAQ) switches to a TradingView stream of its options once it delivers (under a minute for SPY, about 2 minutes for SPX), label `TV 15m delayed hh:mm:ss`:

- **What comes from where:** bid, ask, last and volume from TradingView's OPRA feed, **15 minutes delayed** without an OPRA subscription (`delayed_streaming_900`); IV and greeks from TradingView's scanner every 45 s (the websocket has none); open interest from **Cboe** (TradingView keeps each contract's OI of the last day it changed, often weeks old and 9-30% low; where Cboe has no value TradingView's is used, with its day in the tooltip of the Desk OI cell); spot = the put-call parity forward of the options, so it matches their 15-minute delay
- **Window:** expirations within 42 days, strikes within ±6% (SPX about 7,000 options in 3 quote sessions, SPY about 2,400); the window follows the price every 5 minutes
- **Limits:** on demand only (the stream starts when a page opens the ticker and stops 2 minutes after the last page leaves), at most 2 tickers at once, each its own websocket; scanner 429 / 403 back off 15 minutes and more
- **Never stored:** OPRA data is for personal use: the proxy keeps it in memory only, never writes it to `api/` or any file, nothing is committed or published
- `GET /api/tv/live?symbol=SPY` (the same events as the futures stream) and `GET /api/tv/status` (the running feeds); `GEX_TV=0` turns it off together with the futures live mode
- Measured (SPX, 7,002 options, Sunday night GTH session): browser tab 2.6% of a CPU core, about 25 ms per update

[back to contents](#toc)

<a id="cme-open-interest-cross-check"></a>
## CME open interest cross-check

CME publishes, free on its anonymous FTP, the preliminary open interest of every option **product** and side once a day (`ftp://ftp.cmegroup.com/daily_volume/daily_volume_YYYYMMDD.xlsx`, about 100 KB, posted about 03:30 Chicago time the next morning). The TradingView root of a futures option is the CME product code (`E4A`, `EW3`, `ES`, `QN4`, `R4E`...), so the proxy compares the two:

- The proxy downloads the newest file when it is missing (on start and when a page opens a futures ticker; while it is not posted yet, at most once an hour) into `api/futures/cme/` (gitignored, never published) and serves the totals at `GET /api/futures/cme-oi`; the xlsx is read with built-ins (zip + XML), no extra package
- The tooltip of the source label adds a line like `CME open interest of 2026-10-22 (preliminary, per product): the TradingView window holds 28% of it (EW3 put 10%, EW put 29%, ...)`. The window holds only the strikes within ±6% and the expirations through the monthly, while CME counts every strike and every listed expiration of the product, so the share is the window's coverage, not an error: per strike TradingView equals the CME Daily Bulletin (checked on 880 ES calls of 2026-10-23)
- Only the FTP is used: www.cmegroup.com forbids scripts in its terms and blocks non-browser clients, the proxy never contacts it

[back to contents](#toc)

<a id="what-auto-discovery-does"></a>
## What auto-discovery does

- The app asks `{proxy URL}/health` (default `http://localhost:8787`, 500 ms timeout). Found -> live data: each options ticker tries **CBOE -> YAHOO -> NASDAQ -> cache**, a futures ticker subscribes to the live stream. Not found -> the cache, never an error
- **Auto** (the switch in the top bar, the same setting as Settings -> Data source -> Proxy auto-discovery) is the only proxy control. **On:** the proxy is looked for at once, every 30 s and whenever you come back to the tab; live as soon as it answers, back to the cache as soon as it stops, no reload. **Off:** the app never contacts the proxy and uses only the cache, locally and on the published site. Default: on for the app served from this machine (`bun run all`), off on the published site. Settings shows a read-only status line: `Local proxy: in use (...)`, `not in use (Auto is off)` or `not found (Auto is on, checking every 30 s)`
- **Settings -> Data source -> Advanced:** the manual override (**Auto**, **Always cache**, or one provider only) and the **proxy URL**. Always cache works like Auto off (never contacts the proxy, turns the live mode off) and is kept only as an advanced override; a fixed provider applies only while Auto is on
- The **Chart tab** follows the same result: candles through the proxy (`/api/chart`, futures as `ES=F` from Yahoo) when the source is live, otherwise the cached `api/charts/<SYM>.json`

[back to contents](#toc)

<a id="on-github-pages"></a>
## On GitHub Pages

The published site (https://daggerok.github.io/gex/) never contacts your computer by itself: Chrome 142+ asks every visitor for permission to access the local network as soon as a site calls `localhost`. To use your proxy (and the live mode) from the published site:

1. Start the proxy (`bun run proxy`)
2. Turn on **Auto** in the top bar (or in Settings -> Data source): on the published site that is your consent to contact this computer. Remembered in this browser; Auto off and the site never contacts your computer again
3. Allow Chrome's prompt to access devices on your local network. When the proxy does not answer, Settings and the `CACHE` tooltip say "Your local proxy did not answer, or Chrome blocked this site from reaching your computer": start `bun run proxy`, and in the address bar's site settings allow Local network access (the page cannot tell the two apart: Chrome reports the permission as "prompt" also when it blocks). When Chrome does report a denial, the text says "Chrome blocked access to your computer"

The proxy answers browsers only for pages served from `localhost` or `127.0.0.1` (any port) and from `https://daggerok.github.io` (allowlist in `scripts/proxy-cors.ts`, any other page gets 403), and answers Chrome's private network preflight only for those. **Safari is not supported** here (it blocks `http://localhost` from an https page): use the local app (`bun run all`)

[back to contents](#toc)

<a id="publishing-the-futures-files"></a>
## Publishing the futures files

The published site cannot run the live mode for visitors; it shows the futures files as of the last commit:

```bash
bun run tv:futures --once          # or let bun run all run a minute: the files are current
git add api/futures && git commit -m "chore(data): refresh futures options" && git push
```

They stay as of that commit until refreshed by hand again (CI has no session and never runs any of this)

[back to contents](#toc)

<a id="status-lines-of-tv-check-and-tv-futures"></a>
## Status lines of tv:check and tv:futures

| Line | What to do |
|------|------------|
| `ok` | nothing |
| `no session -> run bun run tv:session` | the env file has no `TV_SESSIONID`: run `bun run tv:session` (or start the proxy, it imports by itself) |
| `session expired -> run bun run tv:session` | you logged out of TradingView (that ends the session) or it expired: log in to tradingview.com in Chrome, run `bun run tv:session` |
| `Chrome import failed: Keychain access ... failed` | you denied the Keychain dialog: run `bun run tv:session` again and allow, or `bun run tv:session --prompt` and paste the value (DevTools -> Application -> Cookies -> `https://www.tradingview.com` -> `sessionid`) |
| `no CME entitlement (OI empty)` | the account has no options data for CME futures on TradingView |
| `no realtime CME entitlement (10 min delayed)` | OI works, prices are 10 minutes late (no realtime CME subscription) |
| `rate limited` | TradingView answered 429 or 403: wait 15 minutes, do not retry in a loop |
| `Port 8787 (proxy) is already in use` | another proxy runs (maybe from another checkout): stop it, or `PORT=9000 bun run proxy` and set `http://localhost:9000` in Settings -> Advanced |

[back to contents](#toc)

<a id="troubleshooting"></a>
## Troubleshooting

- `/ES` says its file is missing: the live mode has not written it yet (it writes a future's file once all its options stream, up to 3 minutes after the proxy starts for all four futures) or the session is missing (`curl http://localhost:8787/api/futures/status`)
- The label stays `CACHE <time>` for `/ES` while the proxy runs: turn **Auto** on (off never uses the proxy), check `curl http://localhost:8787/api/futures/status` says `"state":"live"`; with **Always cache** the live mode is off on purpose
- Debug: `kill -USR2 <pid of bun scripts/tv/futures.ts>` drops the websocket of a standalone `tv:futures` to see the reconnect (`websocket closed`, `reconnecting in 5 s`, `subscribed N options in K quote session(s)`, `reconnected`); `TV_RENEW_EVERY_MS=180000 bun run tv:futures` renews the token every 3 minutes instead of 15 minutes before it expires; `GEX_TV_ENV=<file>` reads another env file (a copy with a wrong value shows the "session expired" message without touching the real one)
- Open interest is the exchange's daily figure and lags one or two sessions. TradingView keeps each contract's OI of the last day it changed (`oi.time`, about 9% of the ES OI is dated before the newest day): checked against the CME Daily Bulletin of 2026-10-23, every value is equal, an older day just means no trade changed it since. The Desk names that day in the tooltip of the OI cell (`OI unchanged since <date>`), the files keep it per option (`oiDate`)

[back to contents](#toc)

<a id="security"></a>
## Security

- The session lives only in `~/.config/gex/tradingview.env` (mode 600) outside the repository; the proxy and the scripts never print it or the auth token (every log line goes through `redact()`), never write it anywhere else, and never send it anywhere but tradingview.com
- Never commit the env file, never paste its value into a chat, an issue or a screenshot
- Logging out of TradingView in the browser invalidates the session: log in again (the proxy imports the new one by itself)
- The proxy listens on `127.0.0.1` only (`HOST=0.0.0.0` exposes it on purpose only); the futures data is for your personal use (CME licence, TradingView terms): keep the request rate human, never in CI

[back to contents](#toc)
