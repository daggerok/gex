#!/usr/bin/env bun
/**
 * =============================================================================
 * GEX - build-time options data fetcher (Bun TypeScript)
 * =============================================================================
 *
 * The only fetcher (the Python/yfinance version was removed 2026-10-10, history in
 * agentic-workspace docs/repos/gex/spec-ts-fetcher.md). Yahoo is reached with raw calls
 * (cookie + crumb, then v7 options and v8 chart), Cboe delayed greeks are overlaid.
 * Output files keep the byte layout the Python version wrote (key order, Python float
 * repr, ensure_ascii escapes), so existing api/options/*.json files stay valid.
 *
 * Keep this header in sync with behavior on every change.
 * Not part of the app bundle, never imported by src/ (tests import its helpers).
 *
 * CHANGELOG (newest first)
 *   t24 - A failed candle request no longer writes a ticker without its price: the spot falls back to quote.regularMarketPrice of
 *        the options answer. A run that wrote no ticker while at least one failed ends with exit code 1 (runFailed), so
 *        update-partial-data.yml does not replace the site with the older committed files.
 *   t24 - Greeks Cboe did not give are computed here (owner, 2026-12-25, fillModelGreeks) with the app's own src/greeks.ts, at the
 *        time of the quotes, so a published chain has them for everybody. Same fields, `greeksSource: "black-scholes"`.
 *   t23 - The flags of every update-data script (owner, 2026-12-15): -h prints the help, -l N / --limit N is MAX_FETCHES=N (for
 *        tests), -p N / --parallel N is CONCURRENCY=N, a flag beats its env var, a wrong value exits 2. The cli-flags block
 *        of etf-std is pasted between its markers (gex cannot import etf-std); runArgs drops the flags before `all` is read.
 *        -l N caps the whole run (owner, 2026-12-15, limitCaps): also CHART_MAX_FETCHES=N (a smaller env value stays) and
 *        ROTATE_STALE=0, so a limit run fetches at most N option chains and N charts.
 *   t22 - G12: Cloudflare in front of Cboe answers 403 since 2026-11-19. The first ticker whose every Cboe candidate gets
 *        a 403 before Cboe answered once stops every later Cboe request of that run: one error line instead of one per
 *        ticker. Once Cboe answered 200 a 403 still only means an unknown symbol (`BRK-B` before `BRK.B`), as before.
 *        CBOE_GREEKS=false still skips Cboe entirely.
 *   t21 - The rotation includes the cached Cboe cash indices that are not in the run's list (owner, 2026-10-26): the separate
 *        api/Indices.txt step of update-data.yml is gone (SPX, NDX, DJX and RUT are default tickers and keep their expirations
 *        by rule), so XSP, no longer a default, is refreshed by ROTATE_STALE like any other cached file (MAX_EXPIRATIONS).
 *   t20 - Candles for the rotation (owner, 2026-10-26): the chart pass also covers the ROTATE_STALE tickers whose chain this run
 *        wrote, queued after the fixed list with their own budget on top of CHART_MAX_FETCHES (same compact file, same
 *        pacing), so over the ~6 week cycle every cached ticker gets api/charts/<SYM>.json. A definitive "no chart data"
 *        (404 or an empty body) no longer counts toward RATE_LIMIT_HITS: only HTTP errors, timeouts and rate limits do, so a
 *        few delisted tickers in a row cannot stop the pass.
 *   t19 - Stale cache rotation (owner, 2026-10-25): ROTATE_STALE=N appends to a fixed-list run the N cached tickers outside
 *        that list (default list + TICKERS, so api/All.txt is never counted twice) with the oldest `updated`, after the list
 *        itself, with their own N writes on top of MAX_FETCHES (selectRotation; fresh files and the Cboe cash indices left
 *        out). The weekly update-data.yml passes 500, so the ~2,700 other files are refreshed within ~6 weeks. With `all` it
 *        is off (the stale phase already cycles every file). DRY_RUN=1 prints the work queue and stops before any fetch.
 *   t18 - Futures candles (owner, 2026-10-25): the chart pass also writes api/charts/<SYM>.json for the Yahoo futures
 *        ES=F, NQ=F, YM=F, RTY=F, MES=F, MNQ=F, MYM=F, M2K=F (FUTURES_CHART_SYMBOLS) on every run, right after the priority
 *        symbols, so the Chart tab has futures candles without a proxy. Candles only, no options file for them.
 *   t17 - Default tickers keep their expirations by RULE (owner, 2026-10-25, selectDefaultExpirations / EXPIRATION_RULE): every
 *        expiration up to 42 days, Fridays (weeklies) up to 92 days, monthlies and quarter-ends up to 366 days, no LEAPS.
 *        Other tickers keep MAX_EXPIRATIONS. KEEP_EXPIRATIONS never keeps for a default what the rule drops. EXPIRATION_RULE=0
 *        falls back to MAX_EXPIRATIONS for the defaults too (a quick local run). Holidays of 2028 added for the 1-year horizon.
 *   t16 - New default list (owner, 2026-10-25), 27 tickers: SPX, NDX, DJX, RUT, IWM, SPY, QQQ, DIA, then NVDA, AAPL, MSFT, AMZN,
 *        GOOGL, TSM, GOOG, META, AVGO, LLY, MU, WMT, AMD, JPM, V, BRK-B, XOM, ASML, JNJ. XSP removed (SPX and SPY cover it).
 *        BRK-B is the canonical spelling (file name, Yahoo), Cboe resolves it as BRK.B (live check: Cboe overlay 128/128).
 *   t15 - Every file is written atomically (writeFileAtomic: `<file>.tmp`, then a rename), so a killed run never leaves a
 *        truncated chain, index, chart or zip (review F7). The HISTORY step never throws (archiveHistory, review GEX-M5): a
 *        damaged day zip is started afresh and any other error is printed, so index.json and the charts are still written.
 *   t14 - Every scheduled run from 16:30 to 23:59 New York time is final (review GEX-H7, the workflow sets HISTORY=1 for it), so
 *        several runs can archive the same day: a ticker whose new file differs from its zip entry only in the `updated` stamp
 *        keeps the entry (archiveDay `sameData`), and a rerun with unchanged data commits nothing.
 *   t13 - The default list lives only here (DEFAULT_SYMBOLS; src/default-tickers.ts is gone) and index.json carries it as the
 *        additive field `defaults` (the built-in list, not a DEFAULT_TICKERS override of one run), so the app's ticker hint and
 *        backup preset read it from there and the list is written once. COMP, DJIA, INDU and NYA left it again (COMP is
 *        Compass Inc, DJIA a covered call ETF, INDU and NYA have no options; the Dow is DJX, the Nasdaq NDX and QQQ): 19 tickers.
 *   t12 - HTTP errors fail the ticker instead of writing a partial chain or a false "no options" (review GEX-C1, GEX-H3): a
 *        rate limit, an HTTP >= 400 answer (not 404), a timeout or a non-JSON page on any expiration fails the ticker, so its
 *        old file stays and RATE_LIMIT_HITS can halt the run. Only an answer of the wrong shape skips that one date, and the
 *        date is left out of `expirations`. "No options" (skiplist) only when the chain is really empty. A failed crumb request
 *        is no longer used as the crumb, and a 404 (a spelling Yahoo does not know) is not retried with a new session.
 *   t11 - The default list is always fetched. TICKERS no longer replaces it, it ADDS tickers on top of it (a workflow can
 *        hardcode the tickers being traded and they get refreshed with the defaults); the new env DEFAULT_TICKERS replaces the
 *        default list itself (rarely needed; DEFAULT_TICKERS="SPY" TICKERS= runs SPY alone). `all` still discovers the auto-universe,
 *        now with the default list and TICKERS first. The default list grew by XSP, COMP, DJIA, INDU and NYA (23 tickers). HISTORY
 *        archives the default list of the run.
 *   t10 - The daily archive is written by the LAST run of the trading day, not by the first run of the next day: with HISTORY=1 the
 *        files of the DEFAULT_SYMBOLS just written replace their entries in api/history/<YYYY-MM>/<day>.zip (the last state of
 *        the day) and zips older than HISTORY_KEEP_DAYS are deleted. The hourly workflow stopped committing api/options, so the
 *        next day's run no longer finds yesterday's file on disk. HISTORY is off by default (it was on, with the old rule).
 *   t9 - Every cache file now carries `date`, the trading day its data belongs to (market time; before 9:30 and on weekends
 *        the data is still the previous weekday's). At the start of a run the files of the DEFAULT_SYMBOLS that are from an
 *        earlier day than today are added, unchanged, to the zip of their own day, api/history/<YYYY-MM-DD>.zip (entries (the
 *        WHEN of this was replaced by t10: the zip is now written by the last run of the day)
 *        <day>/<SYM>.json plus <day>/manifest.json), and api/history/index.json lists the days. An entry is never overwritten,
 *        so no single run is needed for a day and rerunning changes nothing. The zip format is src/history-zip.ts, the logic
 *        scripts/history-archive.ts. HISTORY=0 turns this off. Holidays are not known, a holiday run keeps the weekday label.
 *   t8 - KEEP_EXPIRATIONS=1 (default off, the hourly default-set workflow sets it): the ticker is refreshed for its nearest
 *        MAX_EXPIRATIONS dates as before, but the later expirations already in its file are kept instead of being cut off.
 *        Kept quotes are not refetched from Yahoo (their bid, ask, last and IV stay as of the last run that covered them), but
 *        they get the Cboe overlay of the same request (greeks, open interest, volume). A full run still refreshes everything.
 *   t7 - DEFAULT_SYMBOLS grows to the 18 tickers the ticker search field hints (SPX, NDX, DJX, RUT, IWM, NVDA, AAPL, MSFT,
 *        AMZN, GOOGL, TSM, META, AVGO, MU, GOOG, SPY, QQQ, DIA). (Until t13 a unit test kept it equal to the i18n hint.)
 *        The hourly workflow `update-partial-data.yml` runs this default set on weekdays during market hours.
 *   t6 - Without TICKERS and without the `all` argument the run only covers DEFAULT_SYMBOLS (see t7 above).
 *        `./scripts/options-data.ts all` restores the full auto-universe run. TICKERS still wins (until t11: it adds now).
 *   t5 - Chart cache: after the options pass every cached ticker (SPY, SPX, QQQ, NDX first) gets
 *        api/charts/<SYM>.json with 1Y of daily bars from Yahoo v8 chart, so the Chart tab works
 *        without a proxy. Missing files first, then oldest, at most CHART_MAX_FETCHES per run.
 *   t4 - SPY, SPX, QQQ and NDX are always queued first (PRIORITY_SYMBOLS, unless fresh), before the
 *        coverage and refresh phases; with an explicit TICKERS list only those in the list.
 *   t3 - Python fetcher removed. Cboe requests share one throttle (CBOE_MIN_INTERVAL), a 429 pauses
 *        every worker (CBOE_BACKOFF, CBOE_RETRIES) and, once retries run out, fails the ticker so its
 *        file is not rewritten without greeks.
 *   t2 - Sibling-style console output ([ config   ] / [ queue    ] / one status line per
 *        ticker / [ done     ]) and CONCURRENCY workers, each with its own REQUEST_SLEEP lane.
 *        The legacy timestamped lines moved behind VERBOSE=1. Files are still written on every
 *        successful fetch (freshness reads `updated`); only the status label is new.
 *   t1 - Initial port of options-data.py v13:
 *        * No dependencies: Bun fetch only (no yfinance, no requests, no pandas).
 *        * Output files are byte-compatible with the Python ones: key order,
 *          Python float repr (1.0, 1e-05), ensure_ascii escapes, indent and
 *          separators, trailing newline in index.json.
 *        * No model greeks here (until t24): Cboe delayed 1st-order greeks are passed
 *          through, higher-order greeks are computed only by the UI.
 *
 * WHAT IT DOES
 *   1. Builds a UNIVERSE: the default list (DEFAULT_SYMBOLS, or the DEFAULT_TICKERS env) plus the TICKERS env on top.
 *      With the `all` argument the discovered tickers follow: the NASDAQ screener (market-cap order) merged
 *      with the Cboe optionable directory, else Cboe alone, else the tiny built-in list.
 *   2. Builds a WORK QUEUE: missing symbols first (universe order), then stale
 *      cached files oldest-updated first. The skiplist of no-options tickers is
 *      honored for SKIP_RECHECK_DAYS.
 *   3. Fetches the chain from Yahoo, overlays Cboe delayed greeks, open
 *      interest and volume by OCC symbol, writes api/options/{SYMBOL}.json.
 *      Stops at MAX_FETCHES writes or after RATE_LIMIT_HITS consecutive errors.
 *   3b. ROTATE_STALE=N (fixed list only): the N oldest other cached files follow the list in the queue (see t19).
 *   4. Rewrites api/options/index.json only when the ticker set, names or
 *      skiplist changed.
 *   5. Writes api/charts/{SYMBOL}.json (1Y of daily bars): the priority symbols and FUTURES_CHART_SYMBOLS first, then with a
 *      fixed list that list plus the ROTATE_STALE picks written in step 3b (own budget, t20), with `all` every cached ticker;
 *      missing files first, then the oldest (CHART_CACHE, CHART_MAX_FETCHES). With HISTORY=1 the day zip. Files count as fresh only inside the weekend
 *      window (isFreshAt: written after Friday 20:00, until Sunday 18:00 market time), every other time all are refetched.
 *
 * YAHOO ENDPOINT MAPPING (what yfinance did, now done directly)
 *   Ticker(sym).options        GET query2/v7/finance/options/{sym}?crumb=...
 *   Ticker.option_chain(date)  GET query2/v7/finance/options/{sym}?date={unix}&crumb=...
 *   _spot -> history("1d")     GET query2/v8/finance/chart/{sym}?range=1d&interval=1d
 *                              &includePrePost=false&events=div,splits,capitalGains
 *   cookie + crumb             GET fc.yahoo.com (Set-Cookie), then
 *                              GET query1/v1/test/getcrumb with that cookie
 *   NOTE: the Python _spot calls fast_info.get("last_price"), but FastInfo.get
 *   only knows camelCase keys, so it always returns None and the spot has always
 *   come from history(period="1d") (the auto-adjusted Close of the last daily
 *   bar, that is Yahoo's adjclose). This port does the same on purpose.
 *
 * USAGE
 *   ./scripts/options-data.ts                       # only the default list (DEFAULT_SYMBOLS: indices, ETFs, mega caps)
 *   ./scripts/options-data.ts all                   # the default list plus the smart auto-universe (everything)
 *   TICKERS="AAPL MSFT" ./scripts/options-data.ts   # the default list plus these
 *   DEFAULT_TICKERS="AAPL" TICKERS= ./scripts/options-data.ts   # only AAPL (the default list replaced)
 *   MAX_FETCHES=50 MAX_EXPIRATIONS=8 ./scripts/options-data.ts
 *   ./scripts/options-data.ts -h                    # help: the shared flags, then this usage
 *   ./scripts/options-data.ts -l 3 -p 2             # for tests: -l N, --limit N = MAX_FETCHES=N; -p N, --parallel N = CONCURRENCY=N
 *                                                   # (the cli-flags block of etf-std, a flag beats its env var; wrong value -> exit 2)
 *
 * TUNABLES (env, identical to the Python script)
 *   MAX_FETCHES        default 500       successful writes per run
 *   UNIVERSE_SIZE      default 6000      symbols considered
 *   MIN_MARKET_CAP     default 9000000   USD floor for NASDAQ rows
 *   NASDAQ_TIMEOUT     default 20        seconds before falling back to Cboe
 *   MAX_EXPIRATIONS    default 12        expirations stored per non-default ticker (the nearest ones are fetched; see t17)
 *   KEEP_EXPIRATIONS   default 0         1 = keep the later expirations already cached for the ticker (see t8)
 *   EXPIRATION_RULE    default 1         default tickers keep expirations by rule (see t17); 0 = MAX_EXPIRATIONS for them too
 *   HISTORY            default 0         1 = after the run write the files of the DEFAULT_SYMBOLS into the zip of the day (see t10)
 *   HISTORY_KEEP_DAYS  default 14        daily archives older than this many days are deleted (0 = keep all)
 *   HISTORY_KEEP_BACKUP_DAYS default 14  the same for backups made on demand (YYYY-MM-DD-HH-mm.zip, by the date in the id; 0 = keep all)
 *   RATE_LIMIT_HITS    default 3         consecutive errors that mean "blocked"
 *   REQUEST_SLEEP      default 0.6       seconds after each successful write
 *   SKIP_RECHECK_DAYS  default 30        days before a no-options ticker is retried
 *   CBOE_GREEKS        default 1         Cboe delayed greeks overlay
 *   CBOE_GREEKS_TIMEOUT default 10       seconds per Cboe request
 *   CBOE_MIN_INTERVAL  default 1         min seconds between Cboe requests, shared by all workers (0 = off)
 *   CBOE_BACKOFF       default 30        first pause after a Cboe 429, doubles per retry; all workers wait
 *   CBOE_RETRIES       default 3         retries of one Cboe request after 429; then the ticker fails
 *                                        (counts toward RATE_LIMIT_HITS and its file is NOT overwritten)
 *   SYMBOL_ALIASES     default ""        "SCREENER=YAHOO" pairs, comma separated
 *   TIMEZONE           default America/New_York   market tz for today / working days
 *   CHART_CACHE        default 1         also write api/charts/<SYM>.json (1Y of daily bars) after the options pass
 *   CHART_MAX_FETCHES  default 500       chart files written per run (priority and futures first, then missing, then oldest; the rotation adds its own)
 *   CONCURRENCY        default 1         parallel ticker workers (integer >= 1), 1 = old sequential run
 *   SOFT_DEADLINE_SECONDS default 0      stop starting new tickers after N seconds (0 = off)
 *   VERBOSE            default off       also print the legacy timestamped progress lines
 *   ROTATE_STALE       default 0         with a fixed list: also refresh the N oldest other cached tickers, +N write budget (t19)
 *   DRY_RUN            default 0         1 = print the work queue (phases, rotation pick) and stop, nothing fetched or written
 *   DEFAULT_TICKERS    default ""        replaces the built-in default list (space or comma separated); blank = built-in list
 *   DEFAULT_TICKERS_FILE default ""      a YAML file with a `tickers:` list that replaces the built-in default list (with or without
 *                                        .yml / .yaml; no file or an empty list = built-in list); DEFAULT_TICKERS wins over it
 *   TICKERS / TICKER   default ""        tickers ADDED on top of the default list (also with `all`); never replaces it
 * =============================================================================
 */

/// <reference types="node" />
import { archiveDay, pruneArchives, writeFileAtomic } from "./history-archive";
import { futuresRoot } from "../src/gex";
import { enrichQuotesWithModelGreeks, FETCHER_MODEL_SOURCE, isFuturesPricedSymbol, PLACEHOLDER_IV_REASON, quoteTime, valuedAt } from "../src/greeks";
import type { GreeksSource } from "../src/types";
import { heldTickers } from "./tv/hold";
import { marketDay as sharedMarketDay } from "../src/backtest/snapshot";
import { outputPrefixConsole, wantsColumn } from "./output-column";
import { US_MARKET_HOLIDAYS } from "../src/market-holidays";
import { dailyCloses } from "../src/yahoo-bars";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync } from "node:fs";
import { dirname, join, relative } from "node:path";

// The shared flags (-h, -l N, -p N) run here, before `cfg` below reads MAX_FETCHES and CONCURRENCY, so a flag beats its env var.
// gex cannot import etf-std, so the block is pasted; keep it byte-identical to the template.
// <cli-flags> shared block of .claude/tools/etfs/etf-std/cli-flags.block.ts, applied by apply-block.ts: never edit it in one repo
/** Flags of every updater (owner 2026-12-15): each flag is a short way to its env var and beats it */
export const CLI_FLAGS_HELP = [
  'Flags (each one sets its env var, a flag beats the env var):',
  '  -h, --help            this help',
  '  -l N, --limit N       for tests: at most N funds or stocks per run (MAX_FETCHES=N)',
  '  -p N, --parallel N    N funds or stocks at the same time (CONCURRENCY=N)',
].join('\n');
/** Pure: -l N, --limit N, --limit=N, -lN -> MAX_FETCHES; -p N, --parallel N, --parallel=N, -pN -> CONCURRENCY; -h, --help,
 *  help -> help. Every other argument is left to the updater. A missing or non-positive value is an error */
export function cliFlags(argv: readonly string[]): { env: Record<string, string>; help: boolean; error: string | null } {
  const env: Record<string, string> = {};
  const names: Record<string, [string, string]> = { l: ['-l', 'MAX_FETCHES'], limit: ['-l', 'MAX_FETCHES'], p: ['-p', 'CONCURRENCY'], parallel: ['-p', 'CONCURRENCY'] };
  let help = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help' || arg === 'help') { help = true; continue; }
    const m = /^(?:-(l|p)(.*)|--(limit|parallel)(?:=(.*))?)$/.exec(arg);
    if (!m) continue;
    const name = names[m[1] ?? m[3] ?? ''];
    const inline = m[1] ? m[2] : m[4];
    const value = inline !== undefined && inline !== '' ? inline : m[3] !== undefined && m[4] !== undefined ? '' : argv[++i] ?? '';
    if (!/^[1-9][0-9]*$/.test(value)) return { env, help, error: `${name[0]} needs a positive number, got '${value}'` };
    env[name[1]] = value;
  }
  return { env, help, error: null };
}
if (typeof require !== 'undefined' && require.main === module) {
  const cliFlagsRun = cliFlags(process.argv.slice(2));
  if (cliFlagsRun.error) { console.error(`update-data: ${cliFlagsRun.error}`); process.exit(2); }
  Object.assign(process.env, cliFlagsRun.env);
  if (cliFlagsRun.help) console.log(CLI_FLAGS_HELP);
}
// </cli-flags>

/**
 * In gex `-l N` caps the whole run at N tickers (pure, owner decision 2026-12-15): the block above sets MAX_FETCHES, this adds
 * CHART_MAX_FETCHES=N (a smaller CHART_MAX_FETCHES from the env stays) and ROTATE_STALE=0 (the limit beats the env, no
 * rotation and its own budget on top). Nothing without a limit flag.
 */
export function limitCaps(argv: readonly string[], env: Record<string, string | undefined>): Record<string, string> {
    const limit = cliFlags(argv).env.MAX_FETCHES;
    if (!limit) return {};
    const chart = env.CHART_MAX_FETCHES ?? "";
    const smaller = /^[0-9]+$/.test(chart) && Number(chart) < Number(limit);
    return { CHART_MAX_FETCHES: smaller ? chart : limit, ROTATE_STALE: "0" };
}
if (require.main === module) Object.assign(process.env, limitCaps(process.argv.slice(2), process.env));

// ---- Python-compatible number and JSON formatting ---------------------------

/** Marks a value that Python would print as an int (no ".0"). */
export class PyInt {
    constructor(public readonly value: number) {}
}

/** Python repr(float) for a finite JS number (1.0, 1e-05, 1e+16, 0.0001). */
export function pyFloatRepr(x: number): string {
    if (x === 0) return Object.is(x, -0) ? "-0.0" : "0.0";
    const neg = x < 0;
    const [mant, expStr] = Math.abs(x).toExponential().split("e"); // shortest digits
    const digits = mant.replace(".", "");
    const exp = Number(expStr); // decimal exponent of the first digit
    let out: string;
    if (exp < -4 || exp >= 16) {
        const m = digits.length > 1 ? `${digits[0]}.${digits.slice(1)}` : digits;
        const e = Math.abs(exp);
        out = `${m}e${exp < 0 ? "-" : "+"}${e < 10 ? "0" : ""}${e}`;
    } else if (exp >= 0) {
        const intLen = exp + 1;
        out = digits.length <= intLen
            ? digits + "0".repeat(intLen - digits.length) + ".0"
            : `${digits.slice(0, intLen)}.${digits.slice(intLen)}`;
    } else {
        out = `0.${"0".repeat(-exp - 1)}${digits}`;
    }
    return neg ? `-${out}` : out;
}

/** json.dumps string escaping with ensure_ascii=True. */
export function pyJsonString(s: string): string {
    let out = '"';
    for (let i = 0; i < s.length; i++) {
        const c = s.charCodeAt(i);
        const ch = s[i];
        if (ch === '"') out += '\\"';
        else if (ch === "\\") out += "\\\\";
        else if (c === 10) out += "\\n";
        else if (c === 13) out += "\\r";
        else if (c === 9) out += "\\t";
        else if (c === 8) out += "\\b";
        else if (c === 12) out += "\\f";
        else if (c < 0x20 || c > 0x7e) out += "\\u" + c.toString(16).padStart(4, "0");
        else out += ch;
    }
    return out + '"';
}

/**
 * Python json.dump equivalent. Plain JS numbers are floats (Python float repr),
 * PyInt values are ints. indent=undefined -> separators (",", ":"), indent=N ->
 * Python's default indented layout.
 */
export function pyJsonDumps(value: unknown, indent?: number, level = 0): string {
    if (value === null || value === undefined) return "null";
    if (typeof value === "boolean") return value ? "true" : "false";
    if (value instanceof PyInt) return String(value.value);
    if (typeof value === "number") return Number.isFinite(value) ? pyFloatRepr(value) : "null";
    if (typeof value === "string") return pyJsonString(value);
    const nl = indent === undefined ? "" : "\n" + " ".repeat(indent * (level + 1));
    const nlEnd = indent === undefined ? "" : "\n" + " ".repeat(indent * level);
    const sep = ",";
    if (Array.isArray(value)) {
        if (!value.length) return "[]";
        return "[" + nl + value.map((v) => pyJsonDumps(v, indent, level + 1)).join(sep + nl) + nlEnd + "]";
    }
    const entries = Object.entries(value as Record<string, unknown>);
    if (!entries.length) return "{}";
    const kv = indent === undefined ? ":" : ": ";
    return "{" + nl + entries.map(([k, v]) => pyJsonString(k) + kv + pyJsonDumps(v, indent, level + 1)).join(sep + nl) + nlEnd + "}";
}

const PY_FLOAT_RE = /^[+-]?(?:(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|inf(?:inity)?|nan)$/i;

/** Python float(str) or null when Python would raise ValueError. */
export function pyParseFloat(text: string): number | null {
    const t = text.trim();
    if (!PY_FLOAT_RE.test(t)) return null;
    const low = t.toLowerCase().replace(/^[+-]/, "");
    if (low === "nan") return NaN;
    if (low.startsWith("inf")) return t.startsWith("-") ? -Infinity : Infinity;
    return Number(t);
}

/** Python int(str) or null when Python would raise ValueError. */
export function pyParseInt(text: string): number | null {
    const t = text.trim();
    if (!/^[+-]?\d+(?:_\d+)*$/.test(t)) return null;
    return Number(t.replace(/_/g, ""));
}

/** _num(): coerce to a finite float or null (NaN, inf and junk become null). */
export function num(v: unknown): number | null {
    let f: number;
    if (typeof v === "number") f = v;
    else if (typeof v === "boolean") f = v ? 1 : 0;
    else if (typeof v === "string") {
        const p = pyParseFloat(v);
        if (p === null) return null;
        f = p;
    } else return null;
    return Number.isFinite(f) ? f : null;
}

function envInt(name: string, def: string): number {
    const raw = process.env[name] ?? def;
    const v = pyParseInt(raw);
    if (v === null) throw new Error(`ValueError: invalid literal for int() with base 10: '${raw}' (${name})`);
    return v;
}

function envFloat(name: string, def: string): number {
    const raw = process.env[name] ?? def;
    const v = pyParseFloat(raw);
    if (v === null) throw new Error(`ValueError: could not convert string to float: '${raw}' (${name})`);
    return v;
}

/** Strict integer >= 1 (CONCURRENCY): invalid input is an error, never a silent fallback. */
function envPositiveInt(name: string, def: string): number {
    const v = envInt(name, def);
    if (v < 1) throw new Error(`${name} must be an integer >= 1, got ${v}`);
    return v;
}

/** Strict integer >= 0 (ROTATE_STALE, 0 = off). */
function envNonNegativeInt(name: string, def: string): number {
    const v = envInt(name, def);
    if (v < 0) throw new Error(`${name} must be an integer >= 0, got ${v}`);
    return v;
}

/** Strict number >= 0 (SOFT_DEADLINE_SECONDS, 0 = off). */
function envNonNegativeFloat(name: string, def: string): number {
    const v = envFloat(name, def);
    if (!(v >= 0)) throw new Error(`${name} must be a number >= 0, got ${v}`);
    return v;
}

// ---- Market timezone ---------------------------------------------------------

const MARKET_TZ_NAME = process.env.TIMEZONE ?? "America/New_York";

function resolveTz(name: string): string {
    try {
        new Intl.DateTimeFormat("en-US", { timeZone: name });
        return name;
    } catch {
        console.error(`  ! unknown TIMEZONE=${JSON.stringify(name)}; falling back to UTC`);
        return "UTC";
    }
}

export const MARKET_TZ = resolveTz(MARKET_TZ_NAME);

export interface Wall {
    year: number;
    month: number; // 1-12
    day: number;
    hour: number;
    minute: number;
    second: number;
    ms: number;
}

const fmtCache = new Map<string, Intl.DateTimeFormat>();

/** Wall-clock components of an instant in the given IANA timezone. */
export function wallClock(date: Date, tz: string = MARKET_TZ): Wall {
    let f = fmtCache.get(tz);
    if (!f) {
        f = new Intl.DateTimeFormat("en-US", {
            timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric",
            hour: "numeric", minute: "numeric", second: "numeric",
        });
        fmtCache.set(tz, f);
    }
    const p: Record<string, number> = {};
    for (const part of f.formatToParts(date)) if (part.type !== "literal") p[part.type] = Number(part.value);
    return {
        year: p.year, month: p.month, day: p.day, hour: p.hour, minute: p.minute, second: p.second,
        ms: ((date.getTime() % 1000) + 1000) % 1000,
    };
}

/** Wall clock as a UTC-epoch number, so wall times compare like Python's same-tzinfo aware datetimes. */
export function wallMs(w: Wall): number {
    return Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second, w.ms);
}

function pad(n: number, w = 2): string {
    return String(n).padStart(w, "0");
}

/** datetime.now(tz).isoformat() equivalent, with the offset (e.g. 2026-07-10T14:32:05.123000-04:00). */
export function isoWithOffset(date: Date = new Date(), tz: string = MARKET_TZ): string {
    const w = wallClock(date, tz);
    const offMin = Math.round((wallMs(w) - Math.floor(date.getTime() / 1000) * 1000 - w.ms) / 60000);
    const sign = offMin < 0 ? "-" : "+";
    const a = Math.abs(offMin);
    const frac = w.ms ? `.${pad(w.ms, 3)}000` : "";
    return `${w.year.toString().padStart(4, "0")}-${pad(w.month)}-${pad(w.day)}T${pad(w.hour)}:${pad(w.minute)}:${pad(w.second)}${frac}${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
}

export interface CalDate {
    year: number;
    month: number;
    day: number;
}

export function todayDate(now: Date = new Date(), tz: string = MARKET_TZ): CalDate {
    const w = wallClock(now, tz);
    return { year: w.year, month: w.month, day: w.day };
}

export function dateIso(d: CalDate): string {
    return `${pad(d.year, 4)}-${pad(d.month)}-${pad(d.day)}`;
}

function calMs(d: CalDate): number {
    return Date.UTC(d.year, d.month - 1, d.day);
}

function addDays(d: CalDate, n: number): CalDate {
    const t = new Date(calMs(d) + n * 86400000);
    return { year: t.getUTCFullYear(), month: t.getUTCMonth() + 1, day: t.getUTCDate() };
}

/** Python weekday(): Monday=0 ... Sunday=6. */
function weekday(d: CalDate): number {
    return (new Date(calMs(d)).getUTCDay() + 6) % 7;
}

function nowIso(): string {
    return isoWithOffset(new Date());
}

/** Presentation only: the legacy timestamped progress lines are printed when VERBOSE is on (the parity harness sets it). */
export function isVerbose(env: Record<string, string | undefined> = process.env): boolean {
    return /^(1|true|yes|on)$/i.test(env.VERBOSE ?? "");
}

function log(message: string): void {
    if (isVerbose()) console.log(`[${nowIso()}] ${message}`);
}

function logErr(message: string): void {
    console.error(`[${nowIso()}] ${message}`);
}

// ---- Configuration -----------------------------------------------------------

const REPO_ROOT = dirname(__dirname);
export const DATA_DIR = join(REPO_ROOT, "api", "options");
export const INDEX_PATH = join(DATA_DIR, "index.json");
export const HISTORY_DIR = join(REPO_ROOT, "api", "history");
const LEGACY_SKIP_PATH = join(__dirname, "no_options.json");

const cfg = {
    MAX_FETCHES: envInt("MAX_FETCHES", "500"),
    UNIVERSE_SIZE: envInt("UNIVERSE_SIZE", "6000"),
    MIN_MARKET_CAP: envFloat("MIN_MARKET_CAP", "9000000"),
    MAX_EXPIRATIONS: envInt("MAX_EXPIRATIONS", "12"),
    KEEP_EXPIRATIONS: ["1", "true", "yes", "on"].includes((process.env.KEEP_EXPIRATIONS ?? "0").toLowerCase()),
    HISTORY: ["1", "true", "yes", "on"].includes((process.env.HISTORY ?? "0").toLowerCase()),
    HISTORY_KEEP_DAYS: envNonNegativeFloat("HISTORY_KEEP_DAYS", "14"),
    HISTORY_KEEP_BACKUP_DAYS: envNonNegativeFloat("HISTORY_KEEP_BACKUP_DAYS", "14"),
    RATE_LIMIT_HITS: envInt("RATE_LIMIT_HITS", "3"),
    REQUEST_SLEEP: envFloat("REQUEST_SLEEP", "0.6"),
    NASDAQ_TIMEOUT: envFloat("NASDAQ_TIMEOUT", "20"),
    SKIP_RECHECK_DAYS: envInt("SKIP_RECHECK_DAYS", "30"),
    CBOE_GREEKS: !["0", "false", "no", "off"].includes((process.env.CBOE_GREEKS ?? "1").toLowerCase()),
    CBOE_GREEKS_TIMEOUT: envFloat("CBOE_GREEKS_TIMEOUT", "10"),
    CBOE_MIN_INTERVAL: envNonNegativeFloat("CBOE_MIN_INTERVAL", "1"),
    CBOE_BACKOFF: envNonNegativeFloat("CBOE_BACKOFF", "30"),
    CBOE_RETRIES: envInt("CBOE_RETRIES", "3"),
    CONCURRENCY: envPositiveInt("CONCURRENCY", "1"),
    CHART_MAX_FETCHES: envInt("CHART_MAX_FETCHES", "500"),
    CHART_CACHE: !["0", "false", "no", "off"].includes((process.env.CHART_CACHE ?? "1").toLowerCase()),
    SOFT_DEADLINE_SECONDS: envNonNegativeFloat("SOFT_DEADLINE_SECONDS", "0"),
    ROTATE_STALE: envNonNegativeInt("ROTATE_STALE", "0"),
    DRY_RUN: ["1", "true", "yes", "on"].includes((process.env.DRY_RUN ?? "0").toLowerCase()),
};

// ---- Ticker symbol aliases ---------------------------------------------------

export const SYMBOL_ALIASES: Record<string, string> = {
    "BRK.B": "BRK-B",
    "BRK/B": "BRK-B",
    BRKB: "BRK-B",
    "BF.B": "BF-B",
    "BF/B": "BF-B",
    "HEI.A": "HEI-A",
    "LEN.B": "LEN-B",
};

/** Merge "SCREENER=YAHOO,FOO=BAR" style aliases (the SYMBOL_ALIASES env). */
export function mergeAliases(raw: string, into: Record<string, string> = SYMBOL_ALIASES): void {
    for (const pair of raw.split(",")) {
        const i = pair.indexOf("=");
        if (i < 0) continue;
        const k = pair.slice(0, i).trim();
        const v = pair.slice(i + 1).trim();
        if (k && v) into[k.toUpperCase()] = v.toUpperCase();
    }
}
mergeAliases(process.env.SYMBOL_ALIASES ?? "");

const CBOE_UNDERLYINGS_URL =
    "https://cdn.cboe.com/data/us/options/market_statistics/symbol_reference/opt-underlying.csv";

const FALLBACK_UNIVERSE = [
    "AAPL", "MSFT", "NVDA", "AMZN", "GOOGL", "META", "TSLA", "BRK.B", "AVGO",
    "JPM", "LLY", "V", "XOM", "UNH", "MA", "COST", "HD", "PG", "JNJ", "WMT",
    "NFLX", "BAC", "ORCL", "CRM", "AMD", "KO", "PEP", "TMUS", "ADBE", "CVX",
    "QQQ", "SPY", "IWM", "DIA",
];

/** TICKER -> human name, filled by universe discovery, persisted by writeIndex. */
export const SYMBOL_NAMES = new Map<string, string>();

export function canonical(sym: string, aliases: Record<string, string> = SYMBOL_ALIASES): string {
    const s = sym.toUpperCase().trim();
    if (Object.prototype.hasOwnProperty.call(aliases, s)) return aliases[s];
    return s.replaceAll(".", "-").replaceAll("/", "-");
}

export function cleanCompanyName(name: unknown): string {
    const text = String(name ?? "").trim().split(/[\s\x1c-\x1f\x85]+/).filter(Boolean).join(" ");
    return ["", "none", "null", "nan", "--", "n/a"].includes(text.toLowerCase()) ? "" : text;
}

function rememberSymbolName(sym: string, name: unknown): void {
    const symbol = canonical(sym);
    const company = cleanCompanyName(name);
    if (symbol && company) SYMBOL_NAMES.set(symbol, company);
}

export function dedupe<T>(seq: T[]): T[] {
    const seen = new Set<T>();
    const out: T[] = [];
    for (const s of seq) {
        if (s && !seen.has(s)) {
            seen.add(s);
            out.push(s);
        }
    }
    return out;
}

/** Candidate Yahoo spellings to try in order (dash, dot, slash, stripped, index forms). */
export function symbolVariants(sym: string): string[] {
    const raw = sym.toUpperCase().trim();
    const canon = canonical(raw);
    const base = raw.replaceAll(".", "").replaceAll("/", "").replaceAll("-", "");
    const variants: string[] = [canon];
    if (/[./-]/.test(raw)) {
        for (const sep of [".", "/", "-"]) {
            if (raw.includes(sep)) {
                const i = raw.indexOf(sep);
                const left = raw.slice(0, i);
                const right = raw.slice(i + 1);
                variants.push(`${left}-${right}`, `${left}.${right}`, `${left}/${right}`);
                break;
            }
        }
        variants.push(base);
    }
    variants.push(raw);
    variants.push(`^${base}`);
    variants.push(`^${raw}`);
    return dedupe(variants);
}

export function mid(bid: number | null, ask: number | null): number | null {
    if (bid !== null && ask !== null && bid > 0 && ask > 0) return (bid + ask) / 2.0;
    return null;
}

// ---- Working-day / freshness helpers -----------------------------------------

// the holiday table is shared with the app (src/opex.ts), re-exported for the fetcher's callers and tests
export { US_MARKET_HOLIDAYS };

export function isTradingDay(d: CalDate): boolean {
    if (weekday(d) >= 5) return false;
    return !US_MARKET_HOLIDAYS.has(dateIso(d));
}

// ---- Expirations of the default tickers, by rule (owner, 2026-10-25) ------------------------------------------------

/**
 * Which expirations a DEFAULT ticker keeps (owner, 2026-10-25), instead of "the nearest MAX_EXPIRATIONS":
 *  1. every listed expiration up to `allDays` (42) calendar days out: the exchanges list dailies only about 5-6 weeks out
 *  2. then the weeklies, Fridays (or the Thursday before a Friday holiday), up to `weeklyDays` (92, about 3 months)
 *  3. then the monthlies (the 3rd Friday, or the Thursday before it when that Friday is a holiday) and the quarter-ends
 *     (the last business day of March, June, September, December) up to `monthlyDays` (366, 1 year)
 * LEAPS beyond a year are left out (about 0.5% of SPY's OI; the quarter-ends hold far more, Dec 31 10.37% in the owner's
 * reference, the monthlies 13.77% and 11.34%). Non-default tickers keep MAX_EXPIRATIONS.
 */
export const EXPIRATION_RULE = { allDays: 42, weeklyDays: 92, monthlyDays: 366 } as const;

function parseIsoDay(text: string): CalDate | null {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
    return m ? { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) } : null;
}

/** The monthly expiration of a month: its 3rd Friday, or the Thursday before it when that Friday is a market holiday. */
export function monthlyExpiration(year: number, month: number): string {
    let d: CalDate = { year, month, day: 1 };
    while (weekday(d) !== 4) d = addDays(d, 1);
    d = addDays(d, 14);
    return dateIso(US_MARKET_HOLIDAYS.has(dateIso(d)) ? addDays(d, -1) : d);
}

/** The last business day of a month (a weekday that is not a market holiday): the quarter-end expiration in Mar/Jun/Sep/Dec. */
export function lastBusinessDay(year: number, month: number): string {
    let d = addDays({ year: month === 12 ? year + 1 : year, month: month === 12 ? 1 : month + 1, day: 1 }, -1);
    while (!isTradingDay(d)) d = addDays(d, -1);
    return dateIso(d);
}

/** A weekly expiration day: a Friday, or a Thursday whose Friday is a market holiday (the weekly expires a day early). */
function isWeeklyExpiration(d: CalDate): boolean {
    const wd = weekday(d);
    return wd === 4 || (wd === 3 && US_MARKET_HOLIDAYS.has(dateIso(addDays(d, 1))));
}

/** The expirations the rule keeps (EXPIRATION_RULE), ascending, from `today` (ISO, market time) on; past ones are dropped. */
export function selectDefaultExpirations(expirations: readonly string[], today: string, rule: { allDays: number; weeklyDays: number; monthlyDays: number } = EXPIRATION_RULE): string[] {
    const t = parseIsoDay(today);
    if (!t) return [];
    const out = new Set<string>();
    for (const exp of expirations) {
        const d = parseIsoDay(exp);
        if (!d) continue;
        const days = Math.round((calMs(d) - calMs(t)) / 86400000);
        if (days < 0) continue;
        const keep = days <= rule.allDays
            || (days <= rule.weeklyDays && isWeeklyExpiration(d))
            || (days <= rule.monthlyDays && (exp === monthlyExpiration(d.year, d.month) || (d.month % 3 === 0 && exp === lastBusinessDay(d.year, d.month))));
        if (keep) out.add(exp);
    }
    return Array.from(out).sort();
}

export function lastTradingDay(ref: CalDate): CalDate {
    let d = ref;
    for (let i = 0; i < 10; i++) {
        if (isTradingDay(d)) return d;
        d = addDays(d, -1);
    }
    return d;
}

/** Parse a stored `updated` ISO string (date, datetime, optional offset or Z) to an instant, or null. */
export function parseIsoInstant(text: string): Date | null {
    const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2})(?::(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?)?)?(Z|[+-]\d{2}(?::?\d{2}(?::?\d{2})?)?)?$/.exec(
        text.trim(),
    );
    if (!m) return null;
    const [, y, mo, d, h = "0", mi = "0", s = "0", frac = "", off] = m;
    const ms = frac ? Number(frac.padEnd(3, "0").slice(0, 3)) : 0;
    let t = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s), ms);
    if (Number.isNaN(t) || Number(mo) > 12 || Number(mo) < 1 || Number(d) > 31) return null;
    if (off && off !== "Z") {
        const sign = off[0] === "-" ? -1 : 1;
        const digits = off.slice(1).replace(/:/g, "");
        const oh = Number(digits.slice(0, 2));
        const om = Number(digits.slice(2, 4) || "0");
        const os = Number(digits.slice(4, 6) || "0");
        t -= sign * ((oh * 60 + om) * 60 + os) * 1000;
    }
    return new Date(t);
}

/** The Python _file_is_fresh rule (kept for parity, unused by the queue). */
export function fileIsFresh(updatedIso: string, now: Date = new Date(), tz: string = MARKET_TZ): boolean {
    const day = String(updatedIso).slice(0, 10);
    if (!day) return false;
    const today = todayDate(now, tz);
    if (day === dateIso(today)) return true;
    if (!isTradingDay(today)) return day >= dateIso(lastTradingDay(today));
    return false;
}

/**
 * Weekend dead zone rule (is_fresh): everything is stale except between Friday
 * 20:00 and Sunday 18:00 market time, when a file updated after Friday 20:00 is fresh.
 * `updatedStr` is the stored ISO string, naive values are taken as UTC.
 */
export function isFreshAt(updatedStr: string, now: Date = new Date(), tz: string = MARKET_TZ): boolean {
    if (!updatedStr) return false;
    const inst = parseIsoInstant(updatedStr);
    if (!inst) return false;
    const updatedWall = wallMs(wallClock(inst, tz));
    const nowWall = wallClock(now, tz);
    const today: CalDate = { year: nowWall.year, month: nowWall.month, day: nowWall.day };
    const friOffset = 4 - weekday(today);
    const fri = addDays(today, friOffset);
    const dzStart = Date.UTC(fri.year, fri.month - 1, fri.day, 20, 0, 0, 0);
    const dzEnd = dzStart + (2 * 24 - 2) * 3600 * 1000;
    const nowMs = wallMs(nowWall);
    if (dzStart <= nowMs && nowMs < dzEnd) {
        if (updatedWall >= dzStart) return true;
    }
    return false;
}

/**
 * The trading day (ISO date, market time) a quote fetched at `now` belongs to: a weekday from 9:30 on is that day, before
 * 9:30 and on a weekend the data is still the previous weekday's close. Holidays are not known, a holiday keeps the
 * weekday label.
 */
export function marketDay(now: Date = new Date(), tz: string = MARKET_TZ): string {
    return sharedMarketDay(now, tz);
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The HISTORY=1 step of a final run (GEX-M5): the files of the default tickers just written go into the zip of the day and
 * old zips rotate out. It never throws: a damaged day zip is started afresh (archiveDay `replaceDamaged`, git history keeps
 * the old one) and any other error is reported, so the run still writes index.json and the charts and the site still
 * deploys (it used to throw before writeIndex, failing every final run until someone fixed the zip by hand). Returns the
 * lines to print.
 */
export function archiveHistory(opts: { optionsDir: string; historyDir: string; symbols: readonly string[]; day: string; keepDays: number; keepBackupDays: number }): string[] {
    const lines: string[] = [];
    try {
        // equal data with only a newer `updated` stamp keeps the zip: every run from 16:30 to 23:59 New York time is final
        const sameData = (oldText: string, nextText: string) => classifyPayload(oldText, nextText) === "unchanged";
        const archived = archiveDay({ optionsDir: opts.optionsDir, historyDir: opts.historyDir, symbols: opts.symbols, day: opts.day, dayOf: fileDay, sameData, replaceDamaged: true });
        if (archived.replacedDamaged) lines.push(`WARNING ${archived.replacedDamaged}; it was replaced by a new zip of this run (the old one stays in git history)`);
        const n = archived.added[opts.day]?.length ?? 0;
        lines.push(`${opts.day}: ${n} file(s) written to the day zip, ${archived.already} already in it`);
    } catch (e) {
        lines.push(`ERROR the day zip of ${opts.day} was not written: ${e instanceof Error ? e.message : String(e)}`);
    }
    try {
        const dropped = pruneArchives(opts.historyDir, opts.day, opts.keepDays, opts.keepBackupDays);
        if (dropped.length) lines.push(`${dropped.length} zip(s) rotated out (daily older than ${opts.keepDays} days, backups older than ${opts.keepBackupDays}): ${dropped.join(", ")}`);
    } catch (e) {
        lines.push(`ERROR old zips were not rotated: ${e instanceof Error ? e.message : String(e)}`);
    }
    return lines;
}

/**
 * api/cache.json, `{ "version": 1, "date": "YYYY-MM-DD" }`: the trading day of the newest data in the cache. The app shows it as
 * "As of <date>" in the selector when no live provider is reachable. Only the date, so it changes at most once a day. Returns
 * true when the file was written.
 */
export function writeLatest(apiDir: string, date: string): boolean {
    if (!DAY_RE.test(date)) return false;
    const path = join(apiDir, "cache.json");
    const text = JSON.stringify({ version: 1, date }) + "\n";
    try {
        if (readFileSync(path, "utf8") === text) return false;
    } catch {
        // none yet
    }
    mkdirSync(apiDir, { recursive: true });
    writeFileAtomic(path, text);
    return true;
}

/**
 * The trading day a cache file's text is about: its `date`, or for a file from before `date` existed the day of its
 * `updated` moment. Null when the text is not a cache file.
 */
export function fileDay(text: string): string | null {
    try {
        const j = JSON.parse(text) as { date?: unknown; updated?: unknown };
        if (typeof j.date === "string" && DAY_RE.test(j.date)) return j.date;
        const at = typeof j.updated === "string" ? parseIsoInstant(j.updated) : null;
        return at ? marketDay(at) : null;
    } catch {
        return null;
    }
}

/** strptime("%Y-%m-%d") of the first 10 chars, or null. */
function parseDay(text: string): CalDate | null {
    const s = String(text).slice(0, 10);
    const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
    if (!m) return null;
    const d: CalDate = { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
    const t = new Date(calMs(d));
    if (t.getUTCFullYear() !== d.year || t.getUTCMonth() + 1 !== d.month || t.getUTCDate() !== d.day) return null;
    return d;
}

/** True while a skiplist entry is inside its re-check window. */
export function skipIsActive(lastChecked: unknown, recheckDays: number = cfg.SKIP_RECHECK_DAYS, now: Date = new Date()): boolean {
    const d = parseDay(String(lastChecked));
    if (!d) return false;
    const age = Math.round((calMs(todayDate(now)) - calMs(d)) / 86400000);
    return age < recheckDays;
}

// ---- Yahoo access (replaces yfinance) -----------------------------------------

const YAHOO_UA =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const YAHOO_BASE = "https://query2.finance.yahoo.com";

export class YahooRateLimitError extends Error {
    constructor() {
        super("Too Many Requests. Rate limited. Try after a while.");
    }
}

/** Yahoo answered an options request with HTTP >= 400 (not 404): the ticker fails and its old file stays (GEX-H3). */
export class YahooHttpError extends Error {
    constructor(readonly status: number, url: string) {
        super(`HTTP ${status} from Yahoo for ${url}`);
    }
}

/** A 200 answer of the wrong shape for one expiration (yfinance-style messages): only that date is skipped (GEX-C1). */
export class YahooShapeError extends Error {}

interface YahooSession {
    cookie: string;
    crumb: string | null;
}
let yahooSession: YahooSession | null = null;

function cookieHeader(res: Response): string {
    const h = res.headers as unknown as { getSetCookie?: () => string[] };
    const list = h.getSetCookie?.() ?? [];
    const single = res.headers.get("set-cookie");
    const all = list.length ? list : single ? [single] : [];
    return all.map((c) => c.split(";")[0]).join("; ");
}

async function newYahooSession(): Promise<YahooSession> {
    let cookie = "";
    const seed = await fetch("https://fc.yahoo.com/", {
        headers: { "User-Agent": YAHOO_UA, Accept: "text/html" },
        redirect: "manual",
        signal: AbortSignal.timeout(30000),
    }).catch(() => null);
    if (seed) cookie = cookieHeader(seed);
    if (!cookie) {
        const seed2 = await fetch("https://finance.yahoo.com/", {
            headers: { "User-Agent": YAHOO_UA, Accept: "text/html" },
            redirect: "manual",
            signal: AbortSignal.timeout(30000),
        }).catch(() => null);
        if (seed2) cookie = cookieHeader(seed2);
    }
    const res = await fetch("https://query1.finance.yahoo.com/v1/test/getcrumb", {
        headers: { "User-Agent": YAHOO_UA, Cookie: cookie, Accept: "text/plain" },
        signal: AbortSignal.timeout(30000),
    });
    const text = await res.text();
    if (res.status === 429 || text.includes("Too Many Requests")) throw new YahooRateLimitError();
    // an error answer (401 JSON, 5xx page) is never a crumb: sending it would fail every request of the session
    const crumb = res.ok && text && !text.includes("<html>") ? text : null;
    return { cookie, crumb };
}

let yahooSessionFlight: Promise<YahooSession> | null = null;

/**
 * Shared crumb/cookie session. `stale` is the session a caller just saw fail: when another worker already replaced it
 * the current one is returned, and concurrent refreshes share one in-flight request (no thundering herd).
 * `onRateLimit` maps a 429 on the crumb request to the degraded session instead of an error.
 */
async function ensureYahooSession(stale: YahooSession | null, onRateLimit: (old: YahooSession | null) => YahooSession): Promise<YahooSession> {
    if (yahooSession && yahooSession !== stale) return yahooSession;
    if (!yahooSessionFlight) {
        const old = yahooSession;
        yahooSessionFlight = (async () => {
            try {
                yahooSession = await newYahooSession();
            } catch (e) {
                if (!(e instanceof YahooRateLimitError)) throw e;
                yahooSession = onRateLimit(old);
            }
            return yahooSession;
        })().finally(() => {
            yahooSessionFlight = null;
        });
    }
    return yahooSessionFlight;
}

/** yfinance YfData.get: crumb + cookie, one retry with a fresh session on HTTP >= 400 except 404 (a definite "no such symbol"), 429 -> error. */
export async function yahooGet(url: string, timeoutMs = 30000): Promise<{ status: number; text: string }> {
    const first = await ensureYahooSession(null, () => ({ cookie: "", crumb: null }));
    const withCrumb = (s: YahooSession) =>
        s.crumb ? `${url}${url.includes("?") ? "&" : "?"}crumb=${encodeURIComponent(s.crumb)}` : url;
    const doGet = async (s: YahooSession) => {
        const res = await fetch(withCrumb(s), {
            headers: { "User-Agent": YAHOO_UA, Cookie: s.cookie, Accept: "*/*" },
            signal: AbortSignal.timeout(timeoutMs),
        });
        return { status: res.status, text: await res.text() };
    };
    let r = await doGet(first);
    if (r.status >= 400 && r.status !== 404) {
        const fresh = await ensureYahooSession(first, (old) => ({ cookie: old?.cookie ?? "", crumb: null }));
        r = await doGet(fresh);
        if (r.status === 429) throw new YahooRateLimitError();
    }
    return r;
}

/** Test hook: lets the fixture harness drop the cached session. */
export function resetYahooSession(): void {
    yahooSession = null;
    yahooSessionFlight = null;
}

/** pd.Timestamp(exp, unit="s").strftime("%Y-%m-%d") */
export function expirationLabel(unix: number): string {
    return new Date(unix * 1000).toISOString().slice(0, 10);
}

interface YahooOptionsResponse {
    optionChain?: { result?: Array<Record<string, unknown>> | null } | null;
}

/** One Yahoo ticker handle, mirrors the parts of yfinance.Ticker the fetcher used. */
export class YahooTicker {
    /** label (YYYY-MM-DD) -> unix expiration, insertion-ordered like yfinance. */
    readonly expirations = new Map<string, number>();
    /** Price of the underlying in the latest options answer that had one: the spot when the candle request fails. */
    quotePrice: number | null = null;

    constructor(public readonly ticker: string) {}

    private async downloadOptions(date?: number): Promise<Record<string, unknown>> {
        const url = date === undefined
            ? `${YAHOO_BASE}/v7/finance/options/${this.ticker}`
            : `${YAHOO_BASE}/v7/finance/options/${this.ticker}?date=${date}`;
        const r = await yahooGet(url);
        // a 401 or 5xx JSON body has no optionChain and read as "no options" (GEX-H3); 404 stays "not this spelling"
        if (r.status >= 400 && r.status !== 404) throw new YahooHttpError(r.status, url);
        const j = JSON.parse(r.text) as YahooOptionsResponse;
        const oc = j.optionChain === undefined ? {} : j.optionChain;
        if (oc === null) throw new YahooShapeError("'NoneType' object has no attribute 'get'");
        const result = oc.result === undefined ? [] : oc.result;
        if (result === null) throw new YahooShapeError("object of type 'NoneType' has no len()");
        if (result.length > 0) {
            const first = result[0];
            for (const exp of first.expirationDates as number[]) this.expirations.set(expirationLabel(exp), exp);
            const underlying = (first.quote as Record<string, unknown> | undefined) ?? {};
            const price = num(underlying.regularMarketPrice);
            if (price !== null && price > 0) this.quotePrice = price;
            const opt = (first.options as Array<Record<string, unknown>> | undefined) ?? [];
            return opt.length > 0 ? { ...opt[0], underlying } : {};
        }
        return {};
    }

    /** Ticker.options */
    async options(): Promise<string[]> {
        if (this.expirations.size === 0) await this.downloadOptions();
        return Array.from(this.expirations.keys());
    }

    /** Ticker.option_chain(date): raw contract rows, or null frames like yfinance when Yahoo returns nothing. */
    async optionChain(date: string): Promise<{ calls: Array<Record<string, unknown>> | null; puts: Array<Record<string, unknown>> | null }> {
        if (this.expirations.size === 0) await this.downloadOptions();
        if (!this.expirations.has(date)) {
            throw new YahooShapeError(
                `Expiration \`${date}\` cannot be found. Available expirations are: [${Array.from(this.expirations.keys()).join(", ")}]`,
            );
        }
        const options = await this.downloadOptions(this.expirations.get(date));
        if (Object.keys(options).length === 0) return { calls: null, puts: null };
        const calls = options.calls as Array<Record<string, unknown>> | undefined;
        const puts = options.puts as Array<Record<string, unknown>> | undefined;
        if (calls === undefined) throw new YahooShapeError("'calls'");
        if (puts === undefined) throw new YahooShapeError("'puts'");
        return { calls, puts };
    }

    /** history(period="1d") last Close, see parseChartLastClose. Never throws. */
    async lastClose(): Promise<number | null> {
        try {
            const url =
                `${YAHOO_BASE}/v8/finance/chart/${this.ticker}` +
                `?range=1d&interval=1d&includePrePost=false&events=div%2Csplits%2CcapitalGains`;
            const r = await yahooGet(url, 10000);
            return parseChartLastClose(JSON.parse(r.text));
        } catch {
            return null;
        }
    }
}

type Nullable = number | null | undefined;

/**
 * Reproduces yfinance history(period="1d") (auto_adjust, keepna=False) and returns
 * _num(hist["Close"].iloc[-1]): the adjclose of the last non-empty daily bar.
 */
export function parseChartLastClose(data: unknown): number | null {
    const chart = (data as { chart?: { result?: unknown[] | null; error?: unknown } } | null)?.chart;
    if (!chart || chart.error || !chart.result || !chart.result.length) return null;
    const res = chart.result[0] as {
        meta?: { exchangeTimezoneName?: string };
        timestamp?: number[];
        indicators?: { quote?: Array<Record<string, Nullable[]>>; adjclose?: Array<{ adjclose?: Nullable[] }> };
    };
    const q = res.indicators?.quote?.[0];
    if (!q || Object.keys(q).length === 0) return null;
    const ts = res.timestamp ?? [];
    const nan = (v: Nullable) => (v === null || v === undefined ? NaN : v);
    interface Row { t: number; o: number; h: number; l: number; c: number; a: number; v: number }
    let rows: Row[] = ts.map((t, i) => ({
        t,
        o: nan(q.open?.[i]),
        h: nan(q.high?.[i]),
        l: nan(q.low?.[i]),
        c: nan(q.close?.[i]),
        a: nan((res.indicators?.adjclose?.[0]?.adjclose ?? q.close)?.[i]),
        v: nan(q.volume?.[i]),
    }));
    rows.sort((x, y) => x.t - y.t); // stable like pandas sort_index
    const tz = res.meta?.exchangeTimezoneName ?? "UTC";
    const dayOf = (t: number) => dateIso(todayDate(new Date(t * 1000), tz));
    // fix_Yahoo_returning_live_separate (1d): last two rows on one day -> drop the second to last
    if (rows.length > 1 && dayOf(rows[rows.length - 1].t) === dayOf(rows[rows.length - 2].t)) {
        rows = [...rows.slice(0, -2), rows[rows.length - 1]];
    }
    // df[~df.index.duplicated(keep="first")] on the localized day
    const seen = new Set<string>();
    rows = rows.filter((r) => {
        const d = dayOf(r.t);
        if (seen.has(d)) return false;
        seen.add(d);
        return true;
    });
    // auto_adjust: Open/High/Low scale by adjclose/close, Close becomes adjclose
    const kept = rows.filter((r) => {
        const ratio = r.a / r.c;
        const vals = [r.o * ratio, r.h * ratio, r.l * ratio, r.a, Number.isNaN(r.v) ? 0 : Math.trunc(r.v), 0, 0, 0];
        return !vals.every((x) => Number.isNaN(x) || x === 0);
    });
    if (!kept.length) return null;
    return num(kept[kept.length - 1].a);
}

// ---- Quote rows --------------------------------------------------------------

export interface Quote {
    symbol: string;
    expiration: string;
    side: "call" | "put";
    strike: number | PyInt;
    bid: number | null;
    ask: number | null;
    mid: number | null;
    last: number | null;
    volume: number | null;
    openInterest: number | null;
    iv: number | null;
    delta: number | null;
    gamma: number | null;
    theta: number | null;
    vega: number | null;
    rho: number | null;
    greeksSource: string | null;
    greeksMissingReason: string | null;
}

/** Python str() of a pandas cell for contractSymbol (a missing value is NaN -> "nan"). */
function cellStr(v: unknown): string {
    return v === null || v === undefined ? "nan" : String(v);
}

export function rowsFromChain(rows: Array<Record<string, unknown>>, expiration: string, side: "call" | "put"): Quote[] {
    return rows.map((r) => {
        const bid = num(r.bid);
        const ask = num(r.ask);
        return {
            symbol: cellStr(r.contractSymbol),
            expiration,
            side,
            strike: num(r.strike) || new PyInt(0),
            bid,
            ask,
            mid: mid(bid, ask),
            last: num(r.lastPrice),
            volume: num(r.volume),
            openInterest: num(r.openInterest),
            iv: num(r.impliedVolatility),
            delta: null,
            gamma: null,
            theta: null,
            vega: null,
            rho: null,
            greeksSource: null,
            greeksMissingReason: "not_enriched",
        };
    });
}

// ---- Cboe greeks overlay ------------------------------------------------------

const CBOE_OPTIONS_URL = "https://cdn.cboe.com/api/global/delayed_quotes/options/{symbol}.json";
const CBOE_INDEX_SET = new Set(["SPX", "VIX", "NDX", "RUT", "DJX", "XSP", "OEX", "VXN"]);
const CBOE_HEADERS = { "User-Agent": "Mozilla/5.0 (compatible; GexBot/1.0)", Accept: "application/json,*/*" };

/** urllib.parse.quote(s, safe="") */
export function pyQuote(s: string): string {
    return encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
}

export function cboeSymbolCandidates(symbol: string, matched?: string | null): string[] {
    const raw = String(symbol ?? "").toUpperCase().trim().replaceAll("^", "");
    const m = String(matched ?? "").toUpperCase().trim().replaceAll("^", "");
    const bases = dedupe([raw, m, raw.replaceAll("-", "."), raw.replaceAll("-", "/"), raw.replaceAll("-", "")]);
    const out: string[] = [];
    for (const b of bases) {
        if (!b) continue;
        out.push(CBOE_INDEX_SET.has(b) ? `_${b}` : b);
        out.push(b);
    }
    return dedupe(out);
}

/** requests' raise_for_status() message, e.g. "403 Client Error: Forbidden for url: ...". */
function httpErrorText(r: Response, url: string): string {
    return `${r.status} ${r.status < 500 ? "Client" : "Server"} Error: ${r.statusText} for url: ${url}`;
}

type CboeRow = Record<string, unknown>;

/** Cboe kept answering 429 after every retry: the ticker must fail instead of being written without greeks. */
export class CboeRateLimitError extends Error {}

// One throttle shared by every worker: Cboe limits per IP by request rate (~80-90 per minute), not by concurrency.
let cboeNextSlot = 0;
let cboeCooldownUntil = 0;

/** Wait for the next free Cboe slot (>= CBOE_MIN_INTERVAL after the previous one) and for any active 429 cooldown. */
async function cboeAcquire(): Promise<void> {
    for (;;) {
        const now = Date.now();
        const at = Math.max(now, cboeNextSlot, cboeCooldownUntil);
        cboeNextSlot = at + cfg.CBOE_MIN_INTERVAL * 1000;
        if (at > now) await sleep(at - now);
        if (Date.now() >= cboeCooldownUntil) return;
    }
}

function cboeCooldown(ms: number): void {
    cboeCooldownUntil = Math.max(cboeCooldownUntil, Date.now() + ms);
}

// G12 (2026-11-19): Cloudflare in front of Cboe answers 403 to the fetcher, locally and in Actions. The first ticker
// whose every candidate gets a 403 before Cboe answered once stops every later Cboe request of this run (greeks then come
// from fillModelGreeks), instead of one 403 per ticker.
let cboeBlocked: string | null = null;
/** Cboe answered 200 at least once this run: from then on a 403 means an unknown symbol, never a block. */
let cboeAnswered = false;

/** Why Cboe is skipped for the rest of this run (the first 403), or null while it is still asked. */
export function cboeBlockedReason(): string | null {
    return cboeBlocked;
}

/** Tests only: forget the 403 block, the throttle slot and any 429 cooldown. */
export function resetCboeState(): void {
    cboeBlocked = null;
    cboeAnswered = false;
    cboeNextSlot = 0;
    cboeCooldownUntil = 0;
}

export async function fetchCboeGreeks(symbol: string, matched?: string | null): Promise<Map<string, CboeRow>> {
    if (!cfg.CBOE_GREEKS || cboeBlocked) return new Map();
    const candidates = cboeSymbolCandidates(symbol, matched);
    // A 403 alone is not a block: Cboe also answers 403 for a symbol it does not know (bare `SPX`, `BRK-B` before `BRK.B`).
    const forbidden: string[] = [];
    const reportForbidden = () => {
        for (const f of forbidden) logErr(`GREEKS ${symbol}: Cboe candidate failed: ${f}`);
    };
    for (const cand of candidates) {
        const url = CBOE_OPTIONS_URL.replace("{symbol}", pyQuote(cand));
        for (let attempt = 0; ; attempt++) {
            try {
                await cboeAcquire();
                // another worker may have set the block while this one waited for its slot
                if (cboeBlocked) return new Map();
                const r = await fetch(url, { headers: CBOE_HEADERS, signal: AbortSignal.timeout(cfg.CBOE_GREEKS_TIMEOUT * 1000) });
                if (r.status === 404) break;
                if (r.status === 403) {
                    forbidden.push(httpErrorText(r, url));
                    break;
                }
                if (r.status === 429) {
                    const retryAfter = Number(r.headers.get("retry-after"));
                    const waitMs = Math.max(Number.isFinite(retryAfter) ? retryAfter * 1000 : 0, cfg.CBOE_BACKOFF * 1000 * 2 ** attempt);
                    if (attempt >= cfg.CBOE_RETRIES) throw new CboeRateLimitError(httpErrorText(r, url));
                    cboeCooldown(waitMs);
                    log(`GREEKS ${symbol}: Cboe 429 for '${cand}', all workers pause ${Math.round(waitMs / 1000)}s (retry ${attempt + 1}/${cfg.CBOE_RETRIES})`);
                    continue;
                }
                if (r.status >= 400) throw new Error(httpErrorText(r, url));
                const j = (await r.json()) as { data?: { options?: CboeRow[] } | null };
                cboeAnswered = true;
                const rows = j.data?.options || [];
                if (!rows.length) break;
                reportForbidden();
                if (cand !== symbol) log(`GREEKS ${symbol}: using Cboe symbol '${cand}'`);
                const map = new Map<string, CboeRow>();
                for (const o of rows) if (o.option) map.set(String(o.option).toUpperCase(), o);
                return map;
            } catch (e) {
                if (e instanceof CboeRateLimitError) throw e;
                logErr(`GREEKS ${symbol}: Cboe candidate '${cand}' failed: ${e instanceof Error ? e.message : e}`);
                break;
            }
        }
    }
    // G12: every candidate answered 403 and Cboe has not answered once this run -> it refuses us, not the symbol
    if (candidates.length && forbidden.length === candidates.length && !cboeAnswered) {
        cboeBlocked = forbidden[0];
        logErr(`GREEKS ${symbol}: Cboe ${cboeBlocked}; no more Cboe requests this run, greeks are computed with Black-Scholes`);
        return new Map();
    }
    reportForbidden();
    return new Map();
}

export interface GreeksStats {
    enabled: boolean;
    primarySource: string | null;
    fallbackSource: string;
    riskFreeRate: null;
    dividendYield: null;
    total: PyInt;
    cboeMatched: PyInt;
    computed: PyInt;
    missing: PyInt;
    cboeContracts: PyInt;
}

/**
 * Attach Cboe 1st-order greeks plus open interest and volume when Cboe has a
 * match (yfinance often reports 0 for index options). What Cboe did not give is filled after it by fillModelGreeks.
 */
export function applyCboeRows(quotes: Quote[], cboeRows: Map<string, CboeRow>, enabled: boolean): GreeksStats {
    let matched = 0;
    let missing = 0;
    for (const q of quotes) {
        const c = cboeRows.get(q.symbol.toUpperCase());
        if (c) {
            const oi = num(c.open_interest);
            if (oi !== null) q.openInterest = oi;
            const vol = num(c.volume);
            if (vol !== null) q.volume = vol;
            for (const field of ["delta", "gamma", "theta", "vega", "rho"] as const) {
                const val = num(c[field]);
                if (val !== null) q[field] = val;
            }
            if (q.delta !== null && q.gamma !== null) {
                q.greeksSource = "cboe";
                q.greeksMissingReason = null;
                matched++;
                continue;
            }
        }
        q.greeksSource = null;
        q.greeksMissingReason = cboeRows.size ? "cboe_unmatched" : !enabled ? "cboe_disabled" : "cboe_unavailable";
        missing++;
    }
    return {
        enabled,
        primarySource: enabled ? "cboe" : null,
        fallbackSource: "client-black-scholes",
        riskFreeRate: null,
        dividendYield: null,
        total: new PyInt(quotes.length),
        cboeMatched: new PyInt(matched),
        computed: new PyInt(0),
        missing: new PyInt(missing),
        cboeContracts: new PyInt(cboeRows.size),
    };
}

// ---- Model greeks where the provider gave none ---------------------------------

const FIRST_ORDER = ["delta", "gamma", "theta", "vega", "rho"] as const;
/** 6 significant digits: more than Cboe's 4 decimals, and a third of the bytes of a full double. */
const round6 = (n: number | null | undefined): number | null => (n === null || n === undefined ? null : Number(n.toPrecision(6)) + 0);

/**
 * The first-order greeks of every quote without provider greeks, by the app's own Black-Scholes (src/greeks.ts, no copy of the
 * math here), changed in place and tagged `black-scholes`. Every one of them is valued at quoteTime(`updated`) with the
 * `underlyingPrice` of this file, also on expirations kept from an earlier file: computed values of that file are computed
 * again. Provider greeks stay as they came. A failed-solve IV is repaired from its neighbours or stays without greeks
 * (`placeholder_iv`) as in the app. VIX and VXN are left alone: Black-Scholes on the spot is wrong for them.
 */
export function fillModelGreeks(p: Pick<Payload, "symbol" | "updated" | "underlyingPrice" | "greeks" | "quotes">): void {
    const at = quoteTime(p.updated);
    if (at === null || isFuturesPricedSymbol(p.symbol)) return;
    const todo = p.quotes.map((q) => q.greeksSource === null || q.greeksSource === "black-scholes");
    if (!todo.includes(true)) return;
    const bare = p.quotes.map((q, i) => {
        const source = q.greeksSource as GreeksSource;
        return { ...q, strike: Number(q.strike), ...(todo[i] ? { delta: null, gamma: null, theta: null, vega: null, rho: null, greeksSource: null } : { greeksSource: source }) };
    });
    const priced = valuedAt(at, () => enrichQuotesWithModelGreeks(bare, p.underlyingPrice, p.symbol));
    p.quotes.forEach((q, i) => {
        if (!todo[i]) return;
        const m = priced[i];
        if (m.greeksSource === "black-scholes") {
            for (const field of FIRST_ORDER) q[field] = round6(m[field]);
            q.greeksSource = "black-scholes";
            q.greeksMissingReason = null;
        } else if (q.greeksSource === "black-scholes") {
            for (const field of FIRST_ORDER) q[field] = null;
            q.greeksSource = null;
            q.greeksMissingReason = m.greeksMissingReason ?? "model_error";
        } else if (m.greeksMissingReason === PLACEHOLDER_IV_REASON) q.greeksMissingReason = PLACEHOLDER_IV_REASON;
    });
    const count = (source: string | null) => p.quotes.filter((q) => q.greeksSource === source).length;
    const computed = count("black-scholes");
    p.greeks = {
        ...p.greeks, total: new PyInt(p.quotes.length), cboeMatched: new PyInt(count("cboe")), computed: new PyInt(computed), missing: new PyInt(count(null)),
        fallbackSource: computed ? FETCHER_MODEL_SOURCE : p.greeks.fallbackSource,
    };
}

// ---- Universe discovery -------------------------------------------------------

const UNIVERSE_HEADERS = { "User-Agent": "Mozilla/5.0 (compatible; GexBot/1.0)" };

/** Python csv.DictReader over text (excel dialect): array of header-keyed rows. */
export function parseCsvDicts(text: string): Array<Record<string, string>> {
    const rows: string[][] = [];
    let row: string[] = [];
    let field = "";
    let inQuotes = false;
    let sawAny = false;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (inQuotes) {
            if (c === '"') {
                if (text[i + 1] === '"') {
                    field += '"';
                    i++;
                } else inQuotes = false;
            } else field += c;
        } else if (c === '"' && field === "") {
            inQuotes = true;
            sawAny = true;
        } else if (c === ",") {
            row.push(field);
            field = "";
            sawAny = true;
        } else if (c === "\n" || c === "\r") {
            if (c === "\r" && text[i + 1] === "\n") i++;
            if (sawAny || field !== "") {
                row.push(field);
                rows.push(row);
            }
            row = [];
            field = "";
            sawAny = false;
        } else {
            field += c;
            sawAny = true;
        }
    }
    if (sawAny || field !== "") {
        row.push(field);
        rows.push(row);
    }
    const header = rows.shift() ?? [];
    return rows.map((r) => {
        const o: Record<string, string> = {};
        header.forEach((h, i) => {
            if (i < r.length) o[h] = r[i];
        });
        return o;
    });
}

async function liveCboeUniverse(): Promise<string[]> {
    try {
        log("universe/cboe: downloading optionable-underlying CSV...");
        const r = await fetch(CBOE_UNDERLYINGS_URL, {
            headers: { ...UNIVERSE_HEADERS, Accept: "text/csv,*/*" },
            signal: AbortSignal.timeout(20000),
        });
        if (r.status >= 400) throw new Error(httpErrorText(r, CBOE_UNDERLYINGS_URL));
        // requests decodes text/* without a charset as ISO-8859-1
        const text = Buffer.from(await r.arrayBuffer()).toString("latin1");
        let syms: string[] = [];
        for (const row of parseCsvDicts(text)) {
            const sym = (row["Symbol"] || "").trim();
            if (!sym) continue;
            if (sym.includes("^")) continue;
            syms.push(canonical(sym));
            rememberSymbolName(sym, row["Company"]);
        }
        syms = dedupe(syms);
        log(`universe/cboe: loaded ${syms.length} optionable symbols`);
        return syms;
    } catch (e) {
        logErr(`universe/cboe: failed (${e instanceof Error ? e.message : e})`);
        return [];
    }
}

/** float(str(v).replace(",", "") or 0), ValueError -> 0.0 */
export function screenerCap(row: { marketCap?: unknown }): number {
    const t = String(row.marketCap === undefined ? "0" : row.marketCap === null ? "None" : row.marketCap).replaceAll(",", "") || "0";
    const v = pyParseFloat(t);
    return v === null ? 0 : v;
}

async function liveNasdaqUniverse(): Promise<string[]> {
    const url = "https://api.nasdaq.com/api/screener/stocks?tableonly=true&limit=25000&download=true";
    const headers = {
        ...UNIVERSE_HEADERS,
        Accept: "application/json,text/plain,*/*",
        "Accept-Language": "en-US,en;q=0.9",
        Origin: "https://www.nasdaq.com",
        Referer: "https://www.nasdaq.com/market-activity/stocks/screener",
    };
    try {
        log(`universe/nasdaq: downloading market-cap screener (timeout=${pyFloatRepr(cfg.NASDAQ_TIMEOUT)}s)...`);
        const r = await fetch(url, { headers, signal: AbortSignal.timeout(cfg.NASDAQ_TIMEOUT * 1000) });
        if (r.status >= 400) throw new Error(httpErrorText(r, url));
        const body = (await r.json()) as { data?: { rows?: Array<Record<string, unknown>> } | null };
        const rows = body.data?.rows || [];
        const clean = rows.filter(
            (x) => x.symbol && !String(x.symbol).includes("^") && screenerCap(x) >= cfg.MIN_MARKET_CAP,
        );
        // stable descending sort like list.sort(key=cap, reverse=True)
        const indexed = clean.map((x, i) => ({ x, i, c: screenerCap(x) }));
        indexed.sort((a, b) => (a.c < b.c ? 1 : a.c > b.c ? -1 : a.i - b.i));
        const sorted = indexed.map((e) => e.x);
        const syms = dedupe(sorted.map((x) => canonical(String(x.symbol))));
        for (const row of sorted) rememberSymbolName(String(row.symbol), row.name);
        if (syms.length) {
            const tier = (c: number) =>
                c >= 176e9 ? "Mega" : c >= 36e9 ? "Large" : c >= 6e9 ? "Mid" : c >= 2e9 ? "Small" : "Micro";
            const counts: Record<string, number> = { Mega: 0, Large: 0, Mid: 0, Small: 0, Micro: 0 };
            for (const x of sorted) counts[tier(screenerCap(x))]++;
            log(
                `universe/nasdaq: loaded ${syms.length} symbols (>= $${Math.round(cfg.MIN_MARKET_CAP).toLocaleString("en-US")}); ` +
                    `tiers={'Mega':${counts.Mega}, 'Large':${counts.Large}, 'Mid':${counts.Mid}, 'Small':${counts.Small}, 'Micro':${counts.Micro}}; ` +
                    `top: ${syms.slice(0, 5).join(", ")}`,
            );
        }
        return syms;
    } catch (e) {
        logErr(`universe/nasdaq: failed (${e instanceof Error ? e.message : e})`);
        return [];
    }
}

/** A space or comma separated ticker list -> canonical, deduped symbols (empty for blank or unset). */
const tickerWords = (raw: string | undefined): string[] => (raw ?? "").replaceAll(",", " ").split(/\s+/).filter((t) => t.trim());

export function parseTickerList(raw: string | undefined): string[] {
    return dedupe(tickerWords(raw).filter((t) => !futuresRoot(t)).map((t) => canonical(t)));
}

/** Tickers the TICKERS (or TICKER) env adds on top of the default list, empty when unset or blank. */
export function extraTickers(env: Record<string, string | undefined> = process.env): string[] {
    return parseTickerList(env.TICKERS || env.TICKER);
}

/** Merge rule of load_universe for the two live sources (pure, for tests). */
export function mergeUniverse(nasdaq: string[], cboe: string[], size: number): string[] {
    if (nasdaq.length && cboe.length) {
        const optionable = new Set(cboe);
        return dedupe([...nasdaq.filter((s) => optionable.has(s)), ...cboe]).slice(0, size);
    }
    if (nasdaq.length) return nasdaq.slice(0, size);
    if (cboe.length) return dedupe([...FALLBACK_UNIVERSE.map((s) => canonical(s)), ...cboe]).slice(0, size);
    return dedupe(FALLBACK_UNIVERSE.map((s) => canonical(s))).slice(0, size);
}

/**
 * The built-in default list, the ONLY place it is written: the main indices and their ETFs plus the mega caps. Every run
 * fetches it (the DEFAULT_TICKERS env replaces it, TICKERS adds to it), the hourly workflow refreshes it, HISTORY archives
 * it, scripts/backtest-backup.ts backs it up by default, and index.json carries it as `defaults` for the app (the ticker
 * search hint and the backup preset show it in this order). Index proxies without listed options (COMP is Compass Inc,
 * DJIA a covered call ETF, INDU and NYA have none) stay out: the Dow is DJX and DIA, the Nasdaq NDX and QQQ.
 */
// Indices and ETFs first (the ticker hint starts with them), then the stocks in the owner's order (2026-10-25). BRK-B is the
// canonical spelling (file name, Yahoo); Cboe gets BRK.B / BRKB through cboeSymbolCandidates. XSP left: SPX and SPY cover it
// with more volume and tighter spreads.
export const DEFAULT_SYMBOLS: readonly string[] = [
    'SPX', 'NDX', 'DJX', 'RUT', 'IWM', 'SPY', 'QQQ', 'DIA',
    'NVDA', 'AAPL', 'MSFT', 'AMZN', 'GOOGL', 'TSM', 'GOOG', 'META', 'AVGO', 'LLY', 'MU', 'WMT', 'AMD', 'JPM', 'V', 'BRK-B', 'XOM', 'ASML', 'JNJ',
];

/** EXPIRATION_RULE env (default on), read when a ticker is fetched: 0 gives the defaults MAX_EXPIRATIONS too (a quick local run). */
export function expirationRuleOn(env: Record<string, string | undefined> = process.env): boolean {
    return !["0", "false", "no", "off"].includes((env.EXPIRATION_RULE ?? "1").trim().toLowerCase());
}

/** The default list of this run as canonical symbols (the names fetchTicker sees), for the expiration rule. */
function defaultSymbolSet(): Set<string> {
    return new Set(defaultSymbols().map((s) => canonical(s)));
}

/**
 * Tickers of a YAML list file such as api/Minimums.yml: a top-level `tickers:` list, any letter case, `#` comments.
 * `path` may come with or without its extension: `.yml` is tried first, then `.yaml`. No file, an empty file or an empty list
 * give []. Anything else that is not a list of names is an error, never a silent default (a bare `true` or `123` in YAML is not a
 * text: write such a ticker in quotes).
 */
export function readTickersFile(path: string): string[] {
    const base = path.replace(/\.ya?ml$/i, "");
    const file = [`${base}.yml`, `${base}.yaml`].find((f) => existsSync(f));
    if (!file) return [];
    const doc = Bun.YAML.parse(readFileSync(file, "utf8")) as unknown;
    if (doc == null) return [];
    if (typeof doc !== "object" || Array.isArray(doc)) throw new Error(`${file}: expected a top-level 'tickers:' list`);
    const list = (doc as { tickers?: unknown }).tickers;
    if (list == null) return [];
    if (!Array.isArray(list)) throw new Error(`${file}: 'tickers' must be a list`);
    const bad = list.find((t) => typeof t !== "string");
    if (bad !== undefined) throw new Error(`${file}: every ticker must be a text, got ${JSON.stringify(bad)} (write it in quotes)`);
    return parseTickerList((list as string[]).join(" "));
}

/**
 * The default list of this run. The DEFAULT_TICKERS env replaces DEFAULT_SYMBOLS when it is set and not blank; else the
 * tickers of the DEFAULT_TICKERS_FILE (readTickersFile) when it has any; else DEFAULT_SYMBOLS. Every run fetches it.
 */
export function defaultSymbols(env: Record<string, string | undefined> = process.env): string[] {
    const replaced = parseTickerList(env.DEFAULT_TICKERS);
    if (replaced.length) return replaced;
    const file = (env.DEFAULT_TICKERS_FILE ?? "").trim();
    const listed = file ? readTickersFile(file) : [];
    return listed.length ? listed : [...DEFAULT_SYMBOLS];
}

/**
 * What a run covers (pure, for tests): the default list first, then the TICKERS added on top of it, no duplicates.
 * `discover` (the `all` argument) appends the discovered auto-universe after them.
 */
export function universeRequest(env: Record<string, string | undefined> = process.env, argv: string[] = runArgs(process.argv.slice(2))): { fixed: string[]; discover: boolean; source: string } {
    if (tickerWords(env.DEFAULT_TICKERS).length && !parseTickerList(env.DEFAULT_TICKERS).length) throw new Error(`DEFAULT_TICKERS=${env.DEFAULT_TICKERS} names futures only: they come from TradingView (./scripts/data-local.ts run partial --tradingview), never from this script`);
    const defaults = defaultSymbols(env);
    const extra = extraTickers(env);
    const fixed = dedupe([...defaults, ...extra]);
    const discover = wantsAll(argv);
    const defaultsWhat = parseTickerList(env.DEFAULT_TICKERS).length ? "DEFAULT_TICKERS" : defaults.join(" ") !== DEFAULT_SYMBOLS.join(" ") ? "DEFAULT_TICKERS_FILE" : "default set";
    const added = fixed.length - defaults.length;
    const source = `${defaultsWhat} (${defaults.length})${added ? ` + ${added} from TICKERS` : ""}${discover ? " + auto-universe (all)" : ""}`;
    return { fixed, discover, source };
}

/** The arguments left after the shared flags (pure): drops -h, --help, help and every -l, --limit, -p, --parallel with its
 *  value (`-l 3`, `-l3`, `--limit 3`, `--limit=3`), the same forms `cliFlags` reads, so `all` is all that stays. */
export function runArgs(argv: readonly string[]): string[] {
    const out: string[] = [];
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === "-h" || arg === "--help" || arg === "help") continue;
        if (arg === "-l" || arg === "-p" || arg === "--limit" || arg === "--parallel") {
            i++;
            continue;
        }
        if (/^(?:-[lp].|--(?:limit|parallel)=)/.test(arg)) continue;
        out.push(arg);
    }
    return out;
}

/** Help of a direct run, printed after the shared flags help (`-h`). */
export const OPTIONS_DATA_HELP = `  in gex -l and -p count tickers (options and charts)

gex options data fetcher (scripts/options-data.ts)

  bun scripts/options-data.ts              the default list (indices, ETFs, mega caps)
  bun scripts/options-data.ts all          the default list plus the discovered auto-universe
  bun scripts/options-data.ts -l 3 -p 2    for tests: at most 3 tickers (MAX_FETCHES=3, CHART_MAX_FETCHES=3, ROTATE_STALE=0), 2 at a time (CONCURRENCY=2)
  TICKERS="AAPL MSFT" bun scripts/options-data.ts   the default list plus these

Every other setting is an env var, listed under TUNABLES in the header of scripts/options-data.ts`;

/** True when the CLI asks for the full auto-universe (`all`, any case). Anything else is rejected. */
export function wantsAll(argv: string[] = runArgs(process.argv.slice(2))): boolean {
    const unknown = argv.filter((a) => a.toLowerCase() !== "all");
    if (unknown.length) throw new Error(`unknown argument: ${unknown.join(" ")} (only "all" is supported)`);
    return argv.length > 0;
}

/** Universe is a fixed list (the default list plus TICKERS) instead of the discovered one (`all`). */
function explicitUniverse(): boolean {
    return !universeRequest().discover;
}

async function loadUniverse(): Promise<{ symbols: string[]; source: string }> {
    const { fixed, discover, source: fixedSource } = universeRequest();
    if (!discover) {
        const preview = fixed.slice(0, 20).join(", ") + (fixed.length > 20 ? `, ... (+${fixed.length - 20} more)` : "");
        log(`universe/fixed: using ${fixed.length} symbols from ${fixedSource}: ${preview}`);
        return { symbols: fixed, source: fixedSource };
    }
    const cboe = await liveCboeUniverse();
    const nasdaq = await liveNasdaqUniverse();
    const full = mergeUniverse(nasdaq, cboe, Infinity);
    // the default list and TICKERS go first, so UNIVERSE_SIZE never cuts them off
    const syms = dedupe([...fixed, ...full]).slice(0, Math.max(cfg.UNIVERSE_SIZE, fixed.length));
    const discovered =
        nasdaq.length && cboe.length ? "NASDAQ market-cap order + Cboe optionable" : nasdaq.length ? "NASDAQ only" : cboe.length ? "Cboe only" : "built-in fallback";
    const source = `${fixedSource}: ${discovered}`;
    if (nasdaq.length && cboe.length) {
        log(`universe/final: ${full.length} optionable symbols (NASDAQ market-cap ordered + Cboe append); top: ${syms.slice(0, 5).join(", ")}`);
    } else if (nasdaq.length) {
        log(`universe/final: ${nasdaq.length} symbols from NASDAQ only; top: ${nasdaq.slice(0, 5).join(", ")}`);
    } else if (cboe.length) {
        log(`universe/final: ${full.length} optionable symbols from Cboe (NASDAQ unavailable); top: ${syms.slice(0, 5).join(", ")}`);
    } else {
        logErr("universe/fallback: all live universe sources failed; using tiny built-in fallback");
    }
    return { symbols: syms, source };
}

// ---- Per-ticker fetch -----------------------------------------------------------

export async function resolveOptions(symbol: string): Promise<{ t: YahooTicker; exps: string[]; matched: string } | null> {
    const variants = symbolVariants(symbol);
    for (const cand of variants) {
        const t = new YahooTicker(cand);
        const exps = await t.options();
        if (exps.length) {
            if (cand !== variants[0]) log(`RESOLVE ${symbol}: using Yahoo variant '${cand}'`);
            return { t, exps, matched: cand };
        }
    }
    return null;
}

export interface Payload {
    symbol: string;
    updated: string;
    /** Trading day (market time) the data belongs to, see marketDay(). */
    date: string;
    underlyingPrice: number | null;
    greeks: GreeksStats;
    expirations: string[];
    quotes: Quote[];
}

/**
 * KEEP_EXPIRATIONS: the expirations after the last freshly fetched one that the previous cache file already holds,
 * with their quotes, ready to be appended to the fresh ones. Expirations at or before the last fresh date are
 * never kept (they were refetched, or are gone). Anything that does not look like a cache file gives nothing.
 */
export function keepLaterExpirations(freshExps: readonly string[], previous: unknown): { expirations: string[]; quotes: Quote[] } {
    if (!freshExps.length) return { expirations: [], quotes: [] };
    const last = freshExps[freshExps.length - 1];
    const all = previousExpirations(previous);
    return { expirations: all.expirations.filter((e) => e > last), quotes: all.quotes.filter((q) => q.expiration > last) };
}

/** Every expiration of a previous cache file with its quotes, ready to be written again; nothing for anything else. */
function previousExpirations(previous: unknown): { expirations: string[]; quotes: Quote[] } {
    const quotesIn = previous && typeof previous === "object" ? (previous as { quotes?: unknown }).quotes : null;
    if (!Array.isArray(quotesIn)) return { expirations: [], quotes: [] };
    const quotes: Quote[] = [];
    for (const raw of quotesIn) {
        const q = raw as Partial<Quote> | null;
        if (!q || typeof q !== "object" || typeof q.expiration !== "string" || typeof q.symbol !== "string") continue;
        // A strike of exactly 0 is the one value written as a Python int, restore it so the bytes stay the same.
        quotes.push({ ...(q as Quote), strike: q.strike === 0 ? new PyInt(0) : (q.strike as number) });
    }
    const expirations = Array.from(new Set(quotes.map((q) => q.expiration))).sort();
    return { expirations, quotes };
}

/**
 * The previous file's quotes of the dates whose answer could not be read this time (`skipped`), so one broken answer does not
 * drop a listed expiration from the file (review G-8). A date the previous file does not have stays out.
 */
export function keepSkippedExpirations(skipped: readonly string[], previous: unknown): { expirations: string[]; quotes: Quote[] } {
    return skipped.length ? onlyExpirations(previousExpirations(previous), new Set(skipped)) : { expirations: [], quotes: [] };
}

/** The kept expirations and quotes restricted to `allowed`. */
export function onlyExpirations(kept: { expirations: string[]; quotes: Quote[] }, allowed: ReadonlySet<string>): { expirations: string[]; quotes: Quote[] } {
    return { expirations: kept.expirations.filter((e) => allowed.has(e)), quotes: kept.quotes.filter((q) => allowed.has(q.expiration)) };
}

function readPreviousChain(symbol: string): unknown {
    try {
        return JSON.parse(readFileSync(join(DATA_DIR, `${symbol}.json`), "utf8"));
    } catch {
        return null;
    }
}

/** Full (capped) normalized chain for one ticker, or null when it has no options. Throws on source errors. */
export async function fetchTicker(symbolIn: string): Promise<Payload | null> {
    const symbol = symbolIn.toUpperCase().trim();
    const resolved = await resolveOptions(symbol);
    if (!resolved) return null;
    const { t, matched } = resolved;
    // a default ticker keeps its expirations by rule (selectDefaultExpirations), any other ticker the nearest MAX_EXPIRATIONS
    const byRule = expirationRuleOn() && defaultSymbolSet().has(symbol);
    const today = dateIso(todayDate());
    const exps = byRule ? selectDefaultExpirations(resolved.exps, today) : resolved.exps.slice(0, cfg.MAX_EXPIRATIONS);

    const quotes: Quote[] = [];
    const fetched: string[] = [];
    const skipped: string[] = [];
    for (const exp of exps) {
        let ch;
        try {
            ch = await t.optionChain(exp);
        } catch (e) {
            // Only an answer of the wrong shape skips the date. A rate limit, an HTTP error, a timeout or a page that is not
            // JSON fails the whole ticker, so its previous file stays instead of a partial chain (GEX-C1)
            if (!(e instanceof YahooShapeError)) throw e;
            logErr(`SKIP_EXPIRATION ${symbol} ${exp}: ${e.message}`);
            skipped.push(exp);
            continue;
        }
        if (!ch.calls) throw new Error("'NoneType' object has no attribute 'iterrows'");
        quotes.push(...rowsFromChain(ch.calls, exp, "call"));
        quotes.push(...rowsFromChain(ch.puts!, exp, "put"));
        fetched.push(exp);
    }
    // "no options" (skiplist) only when the chain really is empty, never because every date failed
    if (!quotes.length) {
        if (skipped.length) throw new Error(`no expiration of ${symbol} could be read (${skipped.length} skipped)`);
        return null;
    }

    // one failed candle request must not write a ticker without its price: the options answer carries it too
    const spot = (await t.lastClose()) ?? t.quotePrice;
    const cboeRows = await fetchCboeGreeks(symbol, matched);
    // Later expirations of the previous file are kept as they were, except that the Cboe overlay of this request also
    // reaches them (it covers the whole chain). Without Cboe rows they are left exactly as stored.
    const previous = skipped.length || cfg.KEEP_EXPIRATIONS ? readPreviousChain(symbol) : null;
    // a skipped date keeps its previous quotes; without any it is left out of the expirations
    const held = keepSkippedExpirations(skipped, previous);
    if (held.expirations.length) logErr(`KEEP_EXPIRATION ${symbol} ${held.expirations.join(", ")}: the quotes of the previous file stay`);
    const heldSet = new Set(held.expirations);
    let kept = cfg.KEEP_EXPIRATIONS ? keepLaterExpirations(fetched, previous) : { expirations: [] as string[], quotes: [] as Quote[] };
    // a default ticker never keeps an expiration the rule drops (expired ones go anyway, they come before the fresh ones)
    if (byRule && kept.expirations.length) kept = onlyExpirations(kept, new Set(selectDefaultExpirations(kept.expirations, today)));
    // a skipped date after the last fetched one is in both lists
    kept = { expirations: kept.expirations.filter((e) => !heldSet.has(e)), quotes: kept.quotes.filter((q) => !heldSet.has(q.expiration)) };
    const all = held.quotes.length
        ? [...quotes, ...held.quotes, ...kept.quotes].sort((a, b) => (a.expiration < b.expiration ? -1 : a.expiration > b.expiration ? 1 : 0))
        : [...quotes, ...kept.quotes];
    const greeks = applyCboeRows(cboeRows.size ? all : quotes, cboeRows, cfg.CBOE_GREEKS);

    const payload: Payload = { symbol, updated: nowIso(), date: marketDay(), underlyingPrice: spot, greeks, expirations: held.expirations.length ? [...fetched, ...held.expirations, ...kept.expirations].sort() : [...fetched, ...kept.expirations], quotes: all };
    fillModelGreeks(payload);
    return payload;
}

// ---- Cache files, freshness and skiplist ------------------------------------------

function fileUpdated(path: string): string {
    try {
        const j = JSON.parse(readFileSync(path, "utf8"));
        const val = j && typeof j === "object" && !Array.isArray(j) ? String(j.updated || "") : "";
        if (val) return val;
    } catch {
        // fall through to mtime
    }
    try {
        return isoWithOffset(new Date(statSync(path).mtimeMs));
    } catch {
        return "";
    }
}

function isFresh(path: string): boolean {
    if (!existsSync(path)) return false;
    return isFreshAt(fileUpdated(path));
}

type IndexDoc = Record<string, unknown>;

function readIndexDoc(): IndexDoc {
    try {
        const d = JSON.parse(readFileSync(INDEX_PATH, "utf8"));
        return d && typeof d === "object" && !Array.isArray(d) ? (d as IndexDoc) : {};
    } catch {
        return {};
    }
}

export function sortedNoOptions(skip: Record<string, string>): Record<string, string> {
    const out: Record<string, string> = {};
    for (const k of Object.keys(skip).sort()) out[k] = skip[k];
    return out;
}

function loadSkiplist(): Record<string, string> {
    const d = readIndexDoc().no_options;
    if (d && typeof d === "object" && !Array.isArray(d) && Object.keys(d).length) return { ...(d as Record<string, string>) };
    try {
        const legacy = JSON.parse(readFileSync(LEGACY_SKIP_PATH, "utf8"));
        if (legacy && typeof legacy === "object" && !Array.isArray(legacy) && Object.keys(legacy).length) {
            log(`skiplist: migrating ${Object.keys(legacy).length} entries from scripts/no_options.json -> api/options/index.json`);
            return { ...legacy };
        }
    } catch {
        // no legacy file
    }
    return {};
}

/** Accept legacy {TICKER: updatedISO} maps or plain ticker lists -> sorted list. */
export function normalizeFilesList(raw: unknown): string[] {
    if (raw && typeof raw === "object" && !Array.isArray(raw)) return Object.keys(raw).filter(Boolean).sort();
    if (Array.isArray(raw)) return Array.from(new Set(raw.filter(Boolean).map(String))).sort();
    return [];
}

function cachedSymbols(): string[] {
    return readdirSync(DATA_DIR)
        .filter((f) => f.endsWith(".json") && f !== "index.json")
        .map((f) => f.slice(0, -5));
}

/** Always fetched first (when not fresh), before coverage and refresh: the four most used chains. */
export const PRIORITY_SYMBOLS = ["SPY", "SPX", "QQQ", "NDX"];

export interface WorkQueue {
    queue: string[];
    /** Leading priority entries of `queue` (not counted in nMissing or nStale). */
    nPriority: number;
    nMissing: number;
    nStale: number;
    nFresh: number;
    /** Trailing ROTATE_STALE entries of `queue` (they bring their own write budget, see main). */
    nRotate: number;
}

export interface QueueDeps {
    cached: string[];
    skip: Record<string, string>;
    explicit: boolean;
    isFresh: (sym: string) => boolean;
    updatedOf: (sym: string) => string;
    skipActive: (last: unknown) => boolean;
    /** Symbols queued first; defaults to PRIORITY_SYMBOLS. */
    priority?: string[];
    /** ROTATE_STALE pick (selectRotation), queued last in its own order; anything already queued is not repeated. */
    rotation?: string[];
}

/**
 * Priority symbols first (SPY, SPX, QQQ, NDX unless fresh; with an explicit TICKERS list only those in it),
 * then missing (universe order), then stale oldest-updated first. An uncached symbol on the skiplist is left out until its
 * SKIP_RECHECK_DAYS window ends, with or without an explicit list.
 */
export function buildQueue(universe: string[], d: QueueDeps): WorkQueue {
    const cachedSet = new Set(d.cached);
    const blocked = (s: string) => Object.prototype.hasOwnProperty.call(d.skip, s) && d.skipActive(d.skip[s]);
    const prioritySet = new Set((d.priority ?? PRIORITY_SYMBOLS).filter((s) => !d.explicit || universe.includes(s)));
    const missing = universe.filter((s) => !cachedSet.has(s) && !blocked(s) && !prioritySet.has(s));
    const missingSet = new Set(missing);
    // The Python script iterates a set here (random order for equal timestamps); sorted is deterministic.
    const candidates = d.explicit ? universe : [...d.cached].sort();
    const stale: Array<[string, string]> = [];
    let freshSkipped = 0;
    for (const sym of candidates) {
        if (d.isFresh(sym)) {
            freshSkipped++;
            continue;
        }
        if (missingSet.has(sym) || prioritySet.has(sym)) continue;
        // an explicit list may name an uncached symbol on the skiplist: honour SKIP_RECHECK_DAYS like the `all` path does
        // (there the candidates are cached files only), so it is not re-fetched as "stale" on every run
        if (!cachedSet.has(sym) && blocked(sym)) continue;
        stale.push([sym, d.updatedOf(sym)]);
    }
    stale.sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0)); // stable, plain string order
    const priority = Array.from(prioritySet).filter((s) => !d.isFresh(s));
    const head = [...priority, ...missing, ...stale.map(([s]) => s)];
    const queued = new Set([...head, ...universe]);
    const rotation = (d.rotation ?? []).filter((s) => !queued.has(s) && !d.isFresh(s));
    return {
        queue: [...head, ...rotation],
        nPriority: priority.length,
        nMissing: missing.length,
        nStale: stale.length,
        nFresh: freshSkipped,
        nRotate: rotation.length,
    };
}

export type QueuePhase = "priority" | "coverage" | "refresh" | "rotate";

/** Phase of the 1-based `position` in a WorkQueue (priority, missing, stale, rotation segments in that order), for the logs. */
export function queuePhase(position: number, q: Pick<WorkQueue, "queue" | "nPriority" | "nMissing" | "nRotate">): QueuePhase {
    if (position <= q.nPriority) return "priority";
    if (position <= q.nPriority + q.nMissing) return "coverage";
    return position <= q.queue.length - q.nRotate ? "refresh" : "rotate";
}

export interface RotationDeps {
    /** Symbols that have an options file. */
    cached: string[];
    isFresh: (sym: string) => boolean;
    updatedOf: (sym: string) => string;
}

/**
 * ROTATE_STALE (t19, owner 2026-10-25): the `count` cached tickers OUTSIDE the run's fixed universe (the default list plus
 * TICKERS, so a ticker of api/All.txt is never counted twice) with the oldest `updated` stamp, ties by symbol. Fresh files are
 * left out; a cached cash index outside the list (XSP since t21) rotates like any other file. With ~2,700 such files and 500 per weekly run every file is refreshed within ~6 weeks. Pure, for tests.
 */
export function selectRotation(universe: readonly string[], count: number, d: RotationDeps): string[] {
    if (count <= 0) return [];
    const inUniverse = new Set(universe.map((s) => canonical(s)));
    return d.cached
        .filter((s) => !inUniverse.has(s) && !d.isFresh(s))
        .map((s): [string, string] => [s, d.updatedOf(s)])
        .sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
        .slice(0, count)
        .map(([s]) => s);
}

function buildWorkQueue(universe: string[]): WorkQueue {
    const cached = cachedSymbols();
    // published from the owner's TradingView session within the last hour: GitHub leaves it alone like a fresh file (tv/hold.ts);
    // a run on the owner's machine was asked for, it refreshes what it was told to
    const held = process.env.GITHUB_ACTIONS ? heldTickers(dirname(DATA_DIR)) : new Set<string>();
    if (held.size) console.log(`${outputLabel("held")} ${held.size} ticker(s) published from TradingView within the last hour, not fetched: ${Array.from(held).join(" ")}`);
    const isFreshSym = (s: string) => (held.has(s) && cached.includes(s)) || isFresh(join(DATA_DIR, `${s}.json`));
    const updatedOf = (s: string) => fileUpdated(join(DATA_DIR, `${s}.json`));
    // with `all` the stale phase already cycles every cached file oldest first, ROTATE_STALE only matters for a fixed list
    const rotation = cfg.ROTATE_STALE > 0 && explicitUniverse() ? selectRotation(universe, cfg.ROTATE_STALE, { cached, isFresh: isFreshSym, updatedOf }) : [];
    return buildQueue(universe, {
        cached,
        rotation,
        skip: loadSkiplist(),
        explicit: explicitUniverse(),
        isFresh: isFreshSym,
        updatedOf,
        skipActive: (last) => skipIsActive(last),
    });
}

// ---- Index manifest -------------------------------------------------------------

export interface IndexPayload {
    files: string[];
    count: PyInt;
    names: Record<string, string>;
    no_options: Record<string, string>;
    /** the built-in default list (DEFAULT_SYMBOLS) in its own order, read by the app; added last so older readers ignore it (t13) */
    defaults: string[];
}

/** True when `prev` is a list equal to `next`, element by element (order counts). */
function sameList(prev: unknown, next: readonly string[]): boolean {
    return Array.isArray(prev) && prev.length === next.length && next.every((v, i) => prev[i] === v);
}

function sameStringMap(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
    const ka = Object.keys(a);
    if (ka.length !== Object.keys(b).length) return false;
    return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && a[k] === b[k]);
}

/**
 * Pure core of write_index: returns the payload to write, or null when nothing
 * changed (ticker set, names, skiplist and default list equal, and not the legacy shape).
 */
export function planIndex(
    files: string[],
    prev: IndexDoc,
    skip: Record<string, string> | null,
    symbolNames: Map<string, string>,
    defaults: readonly string[] = DEFAULT_SYMBOLS,
): IndexPayload | null {
    const sortedFiles = [...files].sort();
    const noOptions = skip === null
        ? prev.no_options && typeof prev.no_options === "object" && !Array.isArray(prev.no_options)
            ? sortedNoOptions(prev.no_options as Record<string, string>)
            : {}
        : sortedNoOptions(skip);
    const prevNamesRaw = prev.names;
    const prevNames = prevNamesRaw && typeof prevNamesRaw === "object" && !Array.isArray(prevNamesRaw)
        ? (prevNamesRaw as Record<string, unknown>)
        : {};
    const wanted = Array.from(new Set([...sortedFiles, ...Object.keys(noOptions)])).sort();
    const names: Record<string, string> = {};
    for (const sym of wanted) {
        const name = cleanCompanyName(symbolNames.get(sym) || (prevNames[sym] as string | undefined));
        if (name) names[sym] = name;
    }
    const prevFiles = normalizeFilesList(prev.files);
    const prevSkip = prev.no_options && typeof prev.no_options === "object" && !Array.isArray(prev.no_options)
        ? sortedNoOptions(prev.no_options as Record<string, string>)
        : {};
    const legacy = "generated" in prev || (prev.files !== null && typeof prev.files === "object" && !Array.isArray(prev.files));
    if (
        prevFiles.length === sortedFiles.length &&
        prevFiles.every((f, i) => f === sortedFiles[i]) &&
        sameStringMap(prevNames, names) &&
        sameStringMap(prevSkip, noOptions) &&
        sameList(prev.defaults, defaults) &&
        !legacy
    ) {
        return null;
    }
    return { files: sortedFiles, count: new PyInt(sortedFiles.length), names, no_options: noOptions, defaults: [...defaults] };
}

function writeIndex(skip: Record<string, string> | null): boolean {
    const payload = planIndex(cachedSymbols(), readIndexDoc(), skip, SYMBOL_NAMES);
    if (!payload) return false;
    mkdirSync(DATA_DIR, { recursive: true });
    writeFileAtomic(INDEX_PATH, pyJsonDumps(payload, 2) + "\n");
    return true;
}

// ---- Console presentation (no effect on requests, files or freshness) ------------

const outputClean = (value: unknown): string => String(value ?? "null").replace(/[\r\n\t]+/g, " ");

/** Bracketed label, 13 characters with the brackets like the ETF brands and Stocks: "[ config    ]". */
export const outputLabel = (label: string): string => `[ ${label.padEnd(9)} ]`;

/** Effective env knobs, canonical names, one per entry. */
export function outputConfigEntries(
    c: typeof cfg = cfg,
    env: Record<string, string | undefined> = process.env,
): Array<[string, string]> {
    return [
        ["MAX_FETCHES", String(c.MAX_FETCHES)],
        ["REQUEST_SLEEP", pyFloatRepr(c.REQUEST_SLEEP)],
        ["CONCURRENCY", String(c.CONCURRENCY)],
        ["CHART_CACHE", String(c.CHART_CACHE)],
        ["CHART_MAX_FETCHES", String(c.CHART_MAX_FETCHES)],
        ["SOFT_DEADLINE_SECONDS", pyFloatRepr(c.SOFT_DEADLINE_SECONDS)],
        ["ROTATE_STALE", String(c.ROTATE_STALE)],
        ["DRY_RUN", String(c.DRY_RUN)],
        ["RATE_LIMIT_HITS", String(c.RATE_LIMIT_HITS)],
        ["MAX_EXPIRATIONS", String(c.MAX_EXPIRATIONS)],
        ["UNIVERSE_SIZE", String(c.UNIVERSE_SIZE)],
        ["MIN_MARKET_CAP", pyFloatRepr(c.MIN_MARKET_CAP)],
        ["NASDAQ_TIMEOUT", pyFloatRepr(c.NASDAQ_TIMEOUT)],
        ["SKIP_RECHECK_DAYS", String(c.SKIP_RECHECK_DAYS)],
        ["CBOE_GREEKS", String(c.CBOE_GREEKS)],
        ["CBOE_GREEKS_TIMEOUT", pyFloatRepr(c.CBOE_GREEKS_TIMEOUT)],
        ["CBOE_MIN_INTERVAL", pyFloatRepr(c.CBOE_MIN_INTERVAL)],
        ["CBOE_BACKOFF", pyFloatRepr(c.CBOE_BACKOFF)],
        ["CBOE_RETRIES", String(c.CBOE_RETRIES)],
        ["SYMBOL_ALIASES", env.SYMBOL_ALIASES ?? ""],
        ["TIMEZONE", env.TIMEZONE ?? "America/New_York"],
        ["DEFAULT_TICKERS", env.DEFAULT_TICKERS ?? ""],
        ["DEFAULT_TICKERS_FILE", env.DEFAULT_TICKERS_FILE ?? ""],
        ["TICKERS", env.TICKERS ?? env.TICKER ?? ""],
        ["VERBOSE", String(isVerbose(env))],
    ];
}

const SECRET_KEY_RE = /TOKEN|PASSWORD|SECRET|COOKIE|API_?KEY|^SEC_UA$/i;

/** The `[ config   ]` block; values of secret-looking knobs are replaced by <redacted>. */
export function outputConfigBlock(entries: Array<[string, string]>, brand = "GEX"): string {
    const rows = entries.map(([k, v]) => `${" ".repeat(15)}${k}=${SECRET_KEY_RE.test(k) ? "<redacted>" : outputClean(v) || "(unset)"}`);
    return `${outputLabel("config")} ${brand} updater:\n${rows.join("\n")}`;
}

export type TickerStatus = "new" | "updated" | "unchanged" | "no-options" | "failed";

function stableForCompare(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(stableForCompare);
    if (value && typeof value === "object") {
        const o = value as Record<string, unknown>;
        return Object.fromEntries(Object.keys(o).sort().map((k) => [k, stableForCompare(o[k])]));
    }
    return value;
}

/**
 * new = no previous file, unchanged = same content ignoring the top-level `updated` stamp (stable key order),
 * updated = anything else (an unreadable previous file counts as updated). Both texts are the JSON file contents. The values of
 * `black-scholes` greeks do not count: they follow from the price, IV and strike, which are compared, and from the clock.
 */
export function classifyPayload(previousText: string | null, nextText: string): "new" | "updated" | "unchanged" {
    if (previousText === null) return "new";
    try {
        const strip = (t: string) => {
            const o = JSON.parse(t) as Record<string, unknown>;
            delete o.updated;
            if (Array.isArray(o.quotes)) {
                o.quotes = (o.quotes as Array<Partial<Quote> | null>).map((q) => (q?.greeksSource === "black-scholes" ? { ...q, delta: null, gamma: null, theta: null, vega: null, rho: null } : q));
            }
            return JSON.stringify(stableForCompare(o));
        };
        return strip(previousText) === strip(nextText) ? "unchanged" : "updated";
    } catch {
        return "updated";
    }
}

/** `[    3/25   ] SPY    updated   expirations=32 quotes=10307 cboe=9800/10307 spot=589.12 in=2.1s`: the columns of the
 * ETF brands and Stocks, n right-aligned to 4 and N left-aligned to 4 so the slash stays in one column, ticker 6, status 9 */
export function outputTickerLine(
    position: number,
    total: number,
    sym: string,
    status: TickerStatus,
    detail: { payload?: Payload | null; elapsed?: number; reason?: string } = {},
): string {
    const p = detail.payload;
    const parts: string[] = [];
    if (p) {
        parts.push(`expirations=${p.expirations.length}`, `quotes=${p.quotes.length}`, `cboe=${p.greeks.cboeMatched.value}/${p.quotes.length}`);
        if (p.underlyingPrice !== null) parts.push(`spot=${p.underlyingPrice.toFixed(2)}`);
    }
    if (detail.elapsed !== undefined) parts.push(`in=${pyFixed1(detail.elapsed)}s`);
    if (detail.reason) parts.push(`reason=${outputClean(detail.reason)}`);
    return `[ ${String(position).padStart(4)}/${String(total).padEnd(4)} ] ${outputClean(sym).padEnd(6)} ${status.padEnd(9)}${parts.length ? ` ${parts.join(" ")}` : ""}`;
}

export interface RunCounts {
    new: number;
    updated: number;
    unchanged: number;
    "no-options": number;
    failed: number;
}

/** A run that wrote no ticker while at least one failed: exit code 1, so CI does not build the site from the older committed files. */
export function runFailed(counts: RunCounts): boolean {
    return counts.failed > 0 && counts.new + counts.updated + counts.unchanged === 0;
}

export function outputDoneLine(counts: RunCounts, elapsedSeconds: number, stopped: StopReason | null): string {
    const tail = stopped ? ` stopped=${stopped}` : "";
    return `${outputLabel("done")} new=${counts.new} updated=${counts.updated} unchanged=${counts.unchanged} no-options=${counts["no-options"]} failed=${counts.failed} elapsed=${pyFixed1(elapsedSeconds)}s${tail}`;
}

// ---- Worker pool -----------------------------------------------------------------

export type StopReason = "max-fetches" | "rate-limit" | "deadline";

export interface PoolResult {
    kind: "written" | "no-options" | "failed";
}

export interface PoolOptions<R extends PoolResult> {
    queue: string[];
    concurrency: number;
    /** Successful-write budget, never exceeded: slots are reserved when a ticker starts. */
    maxFetches: number;
    /** Consecutive failures (shared by all workers) that stop the run. */
    rateLimitHits: number;
    requestSleepMs: number;
    /** 0 = off. No new ticker is started after this many ms; running ones finish. */
    softDeadlineMs: number;
    /** Does the work for one ticker (including the file write). A throw counts as a failure. */
    work: (sym: string, position: number, state: { fetched: number }) => Promise<R>;
    /** Called synchronously when a ticker finishes, after the shared counters were updated. */
    onDone?: (position: number, sym: string, result: R, state: { fetched: number; failStreak: number }) => void;
    sleep?: (ms: number) => Promise<void>;
    now?: () => number;
}

export interface PoolSummary<R extends PoolResult> {
    /** Indexed by queue position - 1, in queue order whatever the finish order was; undefined = never started. */
    results: Array<R | undefined>;
    fetched: number;
    failStreak: number;
    stopped: StopReason | null;
    /** Number of tickers that were never started. */
    notStarted: number;
}

/**
 * CONCURRENCY workers over one queue. Each worker is its own request lane: after a successful write it waits
 * REQUEST_SLEEP before it takes the next ticker, so the request rate scales with the worker count the way the sibling
 * updaters do. With one worker this is exactly the old sequential loop.
 */
export async function runPool<R extends PoolResult>(o: PoolOptions<R>): Promise<PoolSummary<R>> {
    const sleepFn = o.sleep ?? sleep;
    const now = o.now ?? (() => Date.now());
    const startedAt = now();
    const results: Array<R | undefined> = new Array(o.queue.length).fill(undefined);
    const state = { fetched: 0, failStreak: 0 };
    let next = 0;
    let inflight = 0;
    let stopped: StopReason | null = null;
    let waiters: Array<() => void> = [];
    const wakeAll = () => {
        const w = waiters;
        waiters = [];
        for (const f of w) f();
    };
    const halt = (reason: StopReason) => {
        stopped ??= reason;
        wakeAll();
    };

    const worker = async (): Promise<void> => {
        for (;;) {
            if (stopped || next >= o.queue.length) return;
            if (o.softDeadlineMs > 0 && now() - startedAt >= o.softDeadlineMs) return halt("deadline");
            if (state.fetched >= o.maxFetches) return halt("max-fetches");
            if (state.fetched + inflight >= o.maxFetches) {
                // Every remaining slot belongs to a ticker in flight: wait to see whether it is written or released.
                await new Promise<void>((resolve) => waiters.push(resolve));
                continue;
            }
            const index = next++;
            inflight++;
            let result: R;
            try {
                result = await o.work(o.queue[index], index + 1, { fetched: state.fetched });
            } catch (e) {
                result = { kind: "failed", reason: e instanceof Error ? e.message : String(e) } as unknown as R;
            }
            inflight--;
            results[index] = result;
            if (result.kind === "failed") state.failStreak++;
            else state.failStreak = 0;
            if (result.kind === "written") state.fetched++;
            o.onDone?.(index + 1, o.queue[index], result, state);
            if (result.kind === "failed" && state.failStreak >= o.rateLimitHits) halt("rate-limit");
            wakeAll();
            if (result.kind === "written") await sleepFn(o.requestSleepMs);
        }
    };

    const n = Math.max(1, Math.min(o.concurrency, o.queue.length));
    await Promise.all(Array.from({ length: n }, () => worker()));
    return {
        results,
        fetched: state.fetched,
        failStreak: state.failStreak,
        stopped,
        notStarted: results.filter((r) => r === undefined).length,
    };
}

// ---- Main loop ------------------------------------------------------------------

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function pyFixed1(n: number): string {
    return n.toFixed(1);
}

interface TickerResult extends PoolResult {
    status: TickerStatus;
    payload?: Payload | null;
    elapsed: number;
    reason?: string;
    path?: string;
}

// ---- Chart cache: api/charts/<SYM>.json ----------------------------------------------

export const CHARTS_DIR = join(REPO_ROOT, "api", "charts");
const CHART_RANGE = "1y";

/** Yahoo symbols to try for a chart: cash indices only exist in caret form (^SPX). */
export function yahooChartCandidates(symbol: string): string[] {
    const s = symbol.toUpperCase();
    return CBOE_INDEX_SET.has(s) ? [`^${s}`, s] : [s];
}

export interface ChartFile {
    symbol: string;
    updated: string;
    /** Exchange offset in seconds, the app needs it to put daily bars on the exchange-local date. */
    gmtoffset: number;
    timestamp: number[];
    open: number[];
    high: number[];
    low: number[];
    close: number[];
    volume: Array<number | null>;
}

const round4 = (n: number) => Math.round(n * 10000) / 10000;
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Compact chart file from a Yahoo v8 chart body, or null when it has no complete OHLC rows. */
export function buildChartFile(symbol: string, updated: string, body: unknown): ChartFile | null {
    const result = (body as { chart?: { result?: unknown[] | null; error?: unknown } } | null)?.chart?.result?.[0] as
        | { meta?: { gmtoffset?: unknown }; timestamp?: unknown[]; indicators?: { quote?: Array<Record<string, unknown[]>> } }
        | undefined;
    if (!result) return null;
    const q = result.indicators?.quote?.[0] ?? {};
    const gmtoffset = result.meta?.gmtoffset;
    const closes = dailyCloses(result);
    const out: ChartFile = {
        symbol,
        updated,
        gmtoffset: finite(gmtoffset) ? gmtoffset : 0,
        timestamp: [],
        open: [],
        high: [],
        low: [],
        close: [],
        volume: [],
    };
    (result.timestamp ?? []).forEach((ts, i) => {
        const o = q.open?.[i], h = q.high?.[i], l = q.low?.[i], c = closes[i], v = q.volume?.[i];
        if (!finite(ts) || !finite(o) || !finite(h) || !finite(l) || !finite(c)) return;
        out.timestamp.push(ts);
        out.open.push(round4(o));
        out.high.push(round4(h));
        out.low.push(round4(l));
        out.close.push(round4(c));
        out.volume.push(finite(v) ? v : null);
    });
    return out.timestamp.length ? out : null;
}

/**
 * Yahoo continuous front-month futures (E-mini and Micro S&P 500, Nasdaq-100, Dow, Russell 2000). Only their daily candles are
 * cached (api/charts/ES=F.json, ...), no options file: the futures options come from the local TradingView tool, never from
 * this public cache. The file name is the Yahoo symbol itself, so the app finds them by it (src/providers/chart.ts).
 */
export const FUTURES_CHART_SYMBOLS = ["ES=F", "NQ=F", "YM=F", "RTY=F", "MES=F", "MNQ=F", "MYM=F", "M2K=F"];

export interface ChartQueueDeps {
    /** Symbols that have an options file. */
    cached: string[];
    explicit: boolean;
    /** Chart file exists. */
    hasChart: (sym: string) => boolean;
    isFresh: (sym: string) => boolean;
    updatedOf: (sym: string) => string;
    priority?: string[];
    /** Candles-only symbols queued on every run, right after the priority ones (default FUTURES_CHART_SYMBOLS). */
    futures?: string[];
    /** ROTATE_STALE tickers whose chain this run wrote (t20): queued last in their own order, anything already queued or fresh left out. */
    rotation?: string[];
}

export interface ChartQueue {
    queue: string[];
    /** Entries of the rotation segment at the end of `queue`; they bring their own budget on top of CHART_MAX_FETCHES. */
    nRotate: number;
}

/**
 * Priority symbols and the futures (every run, also with an explicit list), then tickers without a chart file (universe
 * order), then stale ones oldest first, then the rotation (t20). Fresh ones are skipped.
 */
export function buildChartQueue(universe: string[], d: ChartQueueDeps): ChartQueue {
    const cachedSet = new Set(d.cached);
    const priority = [...(d.priority ?? PRIORITY_SYMBOLS).filter((s) => !d.explicit || universe.includes(s)), ...(d.futures ?? FUTURES_CHART_SYMBOLS)];
    const candidates = d.explicit
        ? dedupe([...priority, ...universe])
        : dedupe([...priority, ...universe.filter((s) => cachedSet.has(s)), ...[...d.cached].sort()]);
    const todo = candidates.filter((s) => !d.isFresh(s));
    const prioritySet = new Set(priority);
    const head = todo.filter((s) => prioritySet.has(s));
    const rest = todo.filter((s) => !prioritySet.has(s));
    const missing = rest.filter((s) => !d.hasChart(s));
    const stale = rest.filter((s) => d.hasChart(s)).map((s): [string, string] => [s, d.updatedOf(s)]).sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
    const queued = new Set(candidates);
    const rotation = dedupe(d.rotation ?? []).filter((s) => !queued.has(s) && !d.isFresh(s));
    return { queue: [...head, ...missing, ...stale.map(([s]) => s), ...rotation], nRotate: rotation.length };
}

/** Thrown by fetchChartFile when Yahoo answered with an error (not a 404): counts toward RATE_LIMIT_HITS in the chart pass. */
export class ChartHttpError extends Error {}

/**
 * The outcome of the answers for one chart symbol (one per Yahoo candidate): a chart file, a definitive "no data" (null:
 * every candidate answered 404 or a body without complete rows), or a ChartHttpError when a candidate failed with another
 * HTTP error or a non-JSON body and none gave a file. Pure, for tests.
 */
export function chartOutcome(answers: Array<{ status: number; file: ChartFile | null; parsed: boolean }>): ChartFile | null {
    for (const a of answers) if (a.file) return a.file;
    const bad = answers.find((a) => (a.status >= 400 && a.status !== 404) || (a.status < 400 && !a.parsed));
    if (bad) throw new ChartHttpError(bad.status >= 400 ? `HTTP ${bad.status}` : "not JSON");
    return null;
}

/** One symbol's chart file, null for a definitive "no data"; throws on an HTTP error, a timeout or a rate limit (chartOutcome). */
export async function fetchChartFile(symbol: string): Promise<ChartFile | null> {
    const answers: Array<{ status: number; file: ChartFile | null; parsed: boolean }> = [];
    for (const cand of yahooChartCandidates(symbol)) {
        const url = `${YAHOO_BASE}/v8/finance/chart/${encodeURIComponent(cand)}?range=${CHART_RANGE}&interval=1d&includePrePost=false`;
        const r = await yahooGet(url, 15000);
        if (r.status >= 400) {
            answers.push({ status: r.status, file: null, parsed: false });
            continue;
        }
        let body: unknown;
        try {
            body = JSON.parse(r.text);
        } catch {
            answers.push({ status: r.status, file: null, parsed: false });
            continue;
        }
        const file = buildChartFile(symbol, nowIso(), body);
        answers.push({ status: r.status, file, parsed: true });
        if (file) break;
    }
    return chartOutcome(answers);
}

/**
 * Writes api/charts/<SYM>.json for the queue with CONCURRENCY workers, at most `budget` files. A streak of RATE_LIMIT_HITS
 * errors stops the pass; a definitive "no chart data" is counted as failed but is not part of the streak (t20).
 */
async function runChartPass(queue: string[], budget: number): Promise<{ written: number; failed: number; stopped: boolean }> {
    mkdirSync(CHARTS_DIR, { recursive: true });
    let next = 0, reserved = 0, written = 0, failed = 0, streak = 0, stopped = false;
    const worker = async () => {
        for (;;) {
            if (stopped || next >= queue.length || reserved >= budget) return;
            const index = next++;
            const sym = queue[index];
            reserved++;
            const started = performance.now();
            let file: ChartFile | null = null;
            let reason = "";
            let error = false;
            try {
                file = await fetchChartFile(sym);
                if (!file) reason = "no chart data";
            } catch (e) {
                error = true;
                reason = e instanceof Error ? e.message : String(e);
            }
            const secs = pyFixed1((performance.now() - started) / 1000);
            const pos = `${String(index + 1).padStart(4)}/${queue.length}`;
            if (file) {
                writeFileAtomic(join(CHARTS_DIR, `${sym}.json`), JSON.stringify(file));
                written++;
                streak = 0;
                console.log(`${outputLabel("chart")} ${pos} ${sym.padEnd(6)} written    bars=${file.timestamp.length} in=${secs}s`);
                await sleep(cfg.REQUEST_SLEEP * 1000);
            } else {
                reserved--;
                failed++;
                // a definitive "no data" answer means Yahoo is reachable: it ends an error streak instead of extending it
                streak = error ? streak + 1 : 0;
                console.log(`${outputLabel("chart")} ${pos} ${sym.padEnd(6)} failed     ${reason} in=${secs}s`);
                if (streak >= cfg.RATE_LIMIT_HITS) stopped = true;
            }
        }
    };
    await Promise.all(Array.from({ length: Math.max(1, Math.min(cfg.CONCURRENCY, queue.length)) }, worker));
    return { written, failed, stopped };
}

function chartQueueFor(universe: string[], rotation: string[]): ChartQueue {
    return buildChartQueue(universe, {
        cached: cachedSymbols(),
        explicit: explicitUniverse(),
        hasChart: (s) => existsSync(join(CHARTS_DIR, `${s}.json`)),
        isFresh: (s) => isFresh(join(CHARTS_DIR, `${s}.json`)),
        updatedOf: (s) => fileUpdated(join(CHARTS_DIR, `${s}.json`)),
        rotation,
    });
}

/** Prints the chart queue line; returns the queue and its budget (CHART_MAX_FETCHES plus the rotation's own). */
function logChartQueue(cq: ChartQueue): [string[], number] {
    const budget = cfg.CHART_MAX_FETCHES + cq.nRotate;
    console.log(
        `${outputLabel("charts")} ${cq.queue.length} queued${cq.nRotate ? ` (${cq.nRotate} rotate)` : ""}, budget=${cfg.CHART_MAX_FETCHES}` +
            `${cq.nRotate ? `+${cq.nRotate}` : ""} writes`,
    );
    return [cq.queue, budget];
}

export async function main(): Promise<void> {
    const runStarted = performance.now();
    mkdirSync(DATA_DIR, { recursive: true });
    console.log(outputConfigBlock(outputConfigEntries()));
    const { symbols: universe, source: universeSource } = await loadUniverse();

    const wq = buildWorkQueue(universe);
    const { queue, nPriority, nMissing, nStale, nFresh, nRotate } = wq;
    const skip = loadSkiplist();

    const noOptionSyms: string[] = [];
    const rel = (p: string) => relative(dirname(DATA_DIR), p);
    const counts: RunCounts = { new: 0, updated: 0, unchanged: 0, "no-options": 0, failed: 0 };
    const newTickers: string[] = [];

    if (explicitUniverse()) console.log(`${outputLabel("filter")} ${universeSource}: ${universe.length} symbols`);
    console.log(`${outputLabel("universe")} ${universe.length} symbols (${universeSource}), today=${dateIso(todayDate())}, timezone=${MARKET_TZ_NAME}`);
    console.log(
        `${outputLabel("queue")} ${queue.length} queued = ${nPriority} priority + ${nMissing} missing + ${nStale} stale (oldest first)` +
            `${nRotate ? ` + ${nRotate} rotate` : ""}; ${nFresh} fresh skipped; ` +
            `${Object.keys(skip).length} on no-options skiplist; budget=${cfg.MAX_FETCHES + nRotate} writes, concurrency=${cfg.CONCURRENCY}`,
    );
    log(`Smart fetch v11: budget=${cfg.MAX_FETCHES} successful writes, universe=${universe.length}, today=${dateIso(todayDate())}, timezone=${MARKET_TZ_NAME}`);
    log(
        `queue: ${nMissing} missing (coverage) + ${nStale} stale (refresh, oldest-first); ${nFresh} fresh skipped; ` +
            `${Object.keys(skip).length} on no-options skiplist; total queued=${queue.length}`,
    );
    if (nMissing === 0 && nStale) log("coverage complete - cycling oldest files for refresh");
    if (cfg.ROTATE_STALE > 0) {
        const rotated = queue.slice(queue.length - nRotate);
        const span = rotated.length ? ` (${rotated[0]} .. ${rotated[rotated.length - 1]})` : "";
        console.log(
            `${outputLabel("rotate")} ${explicitUniverse() ? `${nRotate} other cached ticker(s) oldest first${span}, own budget +${nRotate} writes` : "off with `all` (the stale phase cycles every file)"}`,
        );
    }
    if (cfg.DRY_RUN) {
        queue.forEach((sym, i) => console.log(`${outputLabel("dry run")} ${String(i + 1).padStart(4)}/${queue.length} ${queuePhase(i + 1, wq).padEnd(8)} ${sym}`));
        // as if every rotation pick were written
        if (cfg.CHART_CACHE) logChartQueue(chartQueueFor(universe, queue.slice(queue.length - nRotate)));
        console.log(`${outputLabel("dry run")} nothing fetched or written (DRY_RUN=1)`);
        return;
    }

    const work = async (sym: string, position: number, st: { fetched: number }): Promise<TickerResult> => {
        const path = join(DATA_DIR, `${sym}.json`);
        const phase = queuePhase(position, wq);
        const started = performance.now();
        log(`FETCH [${position}/${queue.length}] ${phase} ${sym}: fetching option chain (writes=${st.fetched}/${cfg.MAX_FETCHES}, file=api/options/${sym}.json)`);
        let previousText: string | null = null;
        try {
            previousText = readFileSync(path, "utf8");
        } catch {
            previousText = null;
        }
        let payload: Payload | null;
        try {
            payload = await fetchTicker(sym);
        } catch (e) {
            const reason = e instanceof Error ? e.message : String(e);
            logErr(`ERROR [${position}/${queue.length}] ${phase} ${sym}: ${reason}`);
            return { kind: "failed", status: "failed", elapsed: (performance.now() - started) / 1000, reason };
        }
        const elapsed = (performance.now() - started) / 1000;
        if (payload === null) return { kind: "no-options", status: "no-options", elapsed };
        // The file is written on every successful fetch even when nothing but `updated` moved: freshness reads it.
        const text = pyJsonDumps(payload);
        const status = classifyPayload(previousText, text);
        writeFileAtomic(path, text);
        return { kind: "written", status, payload, elapsed, path };
    };

    const pool = await runPool<TickerResult>({
        queue,
        concurrency: cfg.CONCURRENCY,
        // the ROTATE_STALE tickers bring their own budget, so the fixed list keeps all of MAX_FETCHES
        maxFetches: cfg.MAX_FETCHES + nRotate,
        rateLimitHits: cfg.RATE_LIMIT_HITS,
        requestSleepMs: cfg.REQUEST_SLEEP * 1000,
        softDeadlineMs: cfg.SOFT_DEADLINE_SECONDS * 1000,
        work,
        onDone: (position, sym, r, st) => {
            const phase = queuePhase(position, wq);
            counts[r.status]++;
            if (r.kind === "written") {
                delete skip[sym];
                if (r.status === "new") newTickers.push(sym);
            } else if (r.kind === "no-options") {
                skip[sym] = dateIso(todayDate());
                noOptionSyms.push(sym);
                log(`NO_OPTIONS [${position}/${queue.length}] ${phase} ${sym}: checked in ${pyFixed1(r.elapsed)}s; added to skiplist (re-check in ${cfg.SKIP_RECHECK_DAYS}d)`);
            } else {
                log(`ERROR [${position}/${queue.length}] ${phase} ${sym}: fetch failed after ${pyFixed1(r.elapsed)}s (fail streak ${st.failStreak}/${cfg.RATE_LIMIT_HITS})`);
            }
            console.log(outputTickerLine(position, queue.length, sym, r.status, { payload: r.payload, elapsed: r.elapsed, reason: r.reason }));
        },
    });
    if (pool.stopped === "max-fetches") {
        log(`STOP: reached MAX_FETCHES=${cfg.MAX_FETCHES}; stopping (resume next run)`);
        console.log(`${outputLabel("stop")} reached MAX_FETCHES=${cfg.MAX_FETCHES}, ${pool.notStarted} ticker(s) left for the next run`);
    } else if (pool.stopped === "rate-limit") {
        log(`STOP: ${cfg.RATE_LIMIT_HITS} consecutive errors - assuming rate-limited/blocked; will resume next run`);
        console.log(`${outputLabel("stop")} ${cfg.RATE_LIMIT_HITS} consecutive errors, assuming rate-limited or blocked, ${pool.notStarted} ticker(s) left for the next run`);
    } else if (pool.stopped === "deadline") {
        log(`STOP: soft deadline of ${cfg.SOFT_DEADLINE_SECONDS}s reached`);
        console.log(`${outputLabel("deadline")} soft deadline of ${Math.round(cfg.SOFT_DEADLINE_SECONDS)}s reached, ${pool.notStarted} ticker(s) not started, the index is still written`);
    }
    const fetched = pool.fetched;
    // Queue order whatever the finish order was.
    const updatedFiles: string[] = pool.results.flatMap((r) => (r?.kind === "written" && r.path ? [rel(r.path)] : []));
    if (updatedFiles.length) writeLatest(dirname(DATA_DIR), marketDay());
    // HISTORY=1 (a final run of the trading day in CI, archiveHistory): the files of the default tickers just written go into the zip of the
    // day, api/history/<YYYY-MM>/<day>.zip, the last state of that day, and zips older than HISTORY_KEEP_DAYS are deleted.
    // The hourly runs before it do not touch api/history (nothing is committed for them, see update-partial-data.yml).
    if (cfg.HISTORY) {
        for (const line of archiveHistory({ optionsDir: DATA_DIR, historyDir: HISTORY_DIR, symbols: defaultSymbols(), day: marketDay(), keepDays: cfg.HISTORY_KEEP_DAYS, keepBackupDays: cfg.HISTORY_KEEP_BACKUP_DAYS })) {
            console.log(`${outputLabel("history")} ${line}`);
        }
    }

    log(`skiplist: saving ${Object.keys(skip).length} entries to api/options/index.json (no_options)`);
    log("index: rebuilding api/options/index.json manifest if files/names/skiplist/defaults changed");
    const indexChanged = writeIndex(skip);
    if (indexChanged && existsSync(LEGACY_SKIP_PATH)) {
        try {
            unlinkSync(LEGACY_SKIP_PATH);
            log("skiplist: removed legacy scripts/no_options.json");
        } catch (e) {
            logErr(`skiplist: could not remove legacy scripts/no_options.json: ${e instanceof Error ? e.message : e}`);
        }
    }
    if (indexChanged) {
        updatedFiles.push(rel(INDEX_PATH));
        log("index: wrote api/options/index.json");
    } else {
        log("index: unchanged; api/options/index.json was not rewritten");
    }

    const total = cachedSymbols().length;
    log(`DONE RUN: writes=${fetched}, missing_left_estimate=${Math.max(0, nMissing - fetched)}, no_options_added=${noOptionSyms.length}, total_cached=${total}`);
    console.log(`${outputDoneLine(counts, (performance.now() - runStarted) / 1000, pool.stopped)} total_cached=${total}`);

    if (newTickers.length) {
        const line = `NEW TICKERS (${newTickers.length}): ${newTickers.join(", ")}`;
        console.log(line);
        const summary = process.env.GITHUB_STEP_SUMMARY;
        if (summary) {
            try {
                appendFileSync(summary, `${line}\n`);
            } catch (e) {
                logErr(`could not append to GITHUB_STEP_SUMMARY: ${e instanceof Error ? e.message : e}`);
            }
        }
    }

    if (cfg.CHART_CACHE && pool.stopped !== "rate-limit") {
        // the rotation picks whose chain this run wrote (a failed or delisted one keeps its old file and gets no candles either)
        const rotStart = queue.length - nRotate;
        const rotatedWritten = queue.slice(rotStart).filter((_, i) => pool.results[rotStart + i]?.kind === "written");
        const charts = await runChartPass(...logChartQueue(chartQueueFor(universe, rotatedWritten)));
        console.log(`${outputLabel("charts")} written=${charts.written} failed=${charts.failed}${charts.stopped ? " (stopped: consecutive failures)" : ""}`);
    }

    console.log("\n=== UPDATED FILES (copy & replace these) ===");
    if (updatedFiles.length) {
        for (const p of updatedFiles) console.log(`  * ${p}`);
        console.log(`  (${updatedFiles.length} file(s) written this run)`);
    } else {
        console.log(counts.failed ? "  (none)" : "  (none - everything was already fresh / skiplisted)");
    }
    if (runFailed(counts)) {
        console.error(`${outputLabel("error")} no ticker was written, ${counts.failed} failed: exit code 1`);
        process.exitCode = 1;
    }
}

// `require.main === module` and the `.catch` instead of `import.meta.main` and a top-level await: the owner's
// IDE checks files without a tsconfig as module commonjs (TS1343, TS1378), see .claude/rules/ts-ide-errors.md
if (require.main === module && !wantsColumn()) {
    // -h: the shared flags help is already printed by the cli-flags block above
    console.log(OPTIONS_DATA_HELP);
} else if (require.main === module) {
    outputPrefixConsole();
    main().catch((err: unknown) => {
        console.error(err);
        process.exitCode = 1;
    });
}
