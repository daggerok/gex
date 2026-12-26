#!/usr/bin/env bun
/// <reference types="node" />
/// <reference types="bun" />
/**
 * The option chains of the default tickers from the owner's TradingView session, for the LOCAL app only (owner 2026-12-22:
 * "locally fetch data not from cboe but use my local tradingview instead"). Started by
 * `./scripts/data-local.ts run partial --tradingview` (scripts/data-local.ts) and by the workspace `scripts/update-data.sh gex
 * --tradingview`. One run = one round over all tickers:
 *
 *   TradingView  one websocket quote session: price of the underlying, its option series (`options-info`) and open
 *                interest, volume and last of the nearest expirations (TV_ROUND_CONTRACTS a round, on the websocket all
 *                of them would take about 32 minutes); the daily candles of the Chart tab (bars.ts);
 *                the scanner: bid, ask, iv and greeks of every contract, one request at a time, at most one a second
 *   Yahoo        what TradingView did not give: the candles of a symbol it refused, open interest of every expiration
 *                with less than FRESH_OI_SHARE fresh values, volume and last where TradingView had none. With
 *                TV_PUBLISH=1 (`--publish`) the candles, volume and last all come from Yahoo, and so does the open
 *                interest of a contract unless TradingView's is stamped with the newest published day (newestOiDay)
 *   Cboe         nothing, never asked
 *
 * The files have the schema of scripts/options-data.ts plus `sources` (which value came from where) and go only into
 * `dist/` (local-files.ts): no `api/`, no commit, no deploy (`--publish` is a step after the round, publish.ts). There is no fallback to another source: without a TradingView
 * session, or when TradingView does not answer, the run fails (exit 1) and the earlier files stay with their own time.
 * A 429 or 403 ends the round and pauses the next ones (`rateLimitPauseMs`, kept in dist/tradingview/state.json).
 * A ticker is `updated` when its options or its chart differ from the copy of the previous round in dist/tradingview (the
 * `updated` stamp aside), else `unchanged`; its files are written either way, the app shows the time of the last check.
 * Tickers: DEFAULT_TICKERS and TICKERS like scripts/options-data.ts; `-l N` takes the first N. The futures /ES, /NQ, /YM and
 * /RTY belong to the default list of this mode only (owner 2026-12-23), with an own DEFAULT_TICKERS they are read when named:
 * one pass of the futures reader (futures.ts, every option value from TradingView) after the other tickers, into
 * `futures/<ROOT>.json` of the same two folders, and their daily candles into `charts/<ROOT>=F.json`. What a round is not asked for keeps its file.
 */
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { futuresRoot } from '../../src/gex';
import {
    canonical, classifyPayload, dateIso, defaultSymbols, expirationRuleOn, extraTickers, fetchChartFile, isoWithOffset, lastTradingDay, marketDay, mid, PyInt, pyJsonDumps,
    resolveOptions, rowsFromChain, selectDefaultExpirations, todayDate, universeRequest, wallClock, YahooRateLimitError, YahooShapeError, type ChartFile, type Payload, type Quote,
} from '../options-data';
import { chartFileFromBars, openBarsReader, type BarsReader } from './bars';
import {
    DEFAULT_ROOTS, familiesOf, futuresPrice, isoDate, occSymbol, oiDay, optionSymbol, QUOTE_FIELDS, QUOTE_SESSION_LIMIT, scanGreeks, scanUnderlyings, TV_ROOTS,
    TvRateLimitError, WS_BATCH, WS_BATCH_PAUSE_MS, WS_BATCH_TIMEOUT_MS, type Family, type QuoteValues, type ScanRow, type WantedOption,
} from './chain';
import { loadTvSession, redact, sleep, type TvSession } from './env';
import { DEFAULT_REFRESH_MS, FuturesWatcher, WATCH_MIN_MS, rateLimitPauseMs, type WatcherStatus } from './futures';
import { underlyingCandidates } from './hybrid';
import { assertLocal, DIST_DIR, FUTURES_KIND, futuresChartSymbol, LOCAL_DIR, saveLocal, updatedOf, writeLocal, type LocalKind } from './local-files';
import { fetchAuthToken, randomId, TvSocket } from './ws';

/** Between the starts of two scanner requests. */
export const SCAN_INTERVAL_MS = 1100;
/** One scanner request asks for at most this many listed contracts (whole expirations), below the scanner's cap of 5,000 rows (chain.ts SCAN_PAGE). */
export const SCAN_CHUNK = 4500;
/** A ticker is written only when this share of its contracts has a scanner row, and of Yahoo's contracts was found on TradingView. */
export const MIN_COVERAGE = 0.9;
/** Tickers read from Yahoo at the same time; TradingView is always asked one request at a time. */
export const YAHOO_WORKERS = 4;
/** This many TradingView failures in a row end the round. */
export const MAX_TV_FAILURES = 3;
/** A round that takes longer than this is stuck. */
export const ROUND_DEADLINE_MS = 15 * 60_000;
/** Nearest expirations of a ticker outside the default list (MAX_EXPIRATIONS of the partial job). */
const OTHER_EXPIRATIONS = 15;
/** Option contracts a round asks on the quote session for open interest, volume and last (360 messages, about 3 minutes). */
export const TV_ROUND_CONTRACTS = 18_000;
/** They get the rest of the round's contracts once every ticker has its nearest expiration (owner 2026-12-26). */
export const TV_FIRST_TICKERS: readonly string[] = ['SPY', 'QQQ', 'SPX'];
/** An expiration with this share of fresh TradingView open interest needs no Yahoo request. */
export const FRESH_OI_SHARE = 0.95;
/** Daily bars asked for one chart, more than the sessions of a year. */
const BARS_COUNT = 300;

export type ValueSource = 'tradingview' | 'yahoo' | 'mixed';

/** What the quote session said about one option; `oi` only when it is fresh. */
export interface OptionValues { oi: number | null; volume: number | null; last: number | null }

/** Where every value of a file came from (only in these local files). */
export interface LocalSources {
    quotes: 'tradingview';
    greeks: 'tradingview';
    underlyingPrice: 'tradingview';
    openInterest: ValueSource;
    volume: ValueSource;
    last: ValueSource;
    chart: 'tradingview' | 'yahoo';
    /** TradingView's `update_mode` of the underlying, e.g. `streaming` or `delayed_streaming_900` */
    underlyingMode: string | null;
}
export type LocalPayload = Payload & { sources: LocalSources };

/** BRK.B -> BRKB: the root as OCC symbols spell it. */
const occRoot = (root: string): string => root.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** A scanner name (SPY261223C550 or SPY261223C550.0) -> its OCC symbol, null when it is not an option name. */
export function occOfScanName(name: string): string | null {
    const m = /^(.+?)(\d{6})([CP])(\d+(?:\.\d+)?)$/.exec(name);
    return m ? occSymbol(occRoot(m[1]), Number(`20${m[2]}`), m[3] === 'C' ? 'call' : 'put', Number(m[4])) : null;
}

const openSeries = (families: readonly Family[], now: Date) =>
    families.flatMap((family) => family.series.map((series) => ({ family, series }))).filter((x) => new Date(x.series.expTime).getTime() > now.getTime());

/** Expiration dates of the open series, by the rule of the default tickers, else the nearest ones. */
export function localExpirations(families: readonly Family[], now: Date, byRule: boolean): string[] {
    const all = Array.from(new Set(openSeries(families, now).map((x) => isoDate(x.series.exp)))).sort();
    return byRule ? selectDefaultExpirations(all, dateIso(todayDate(now))) : all.slice(0, OTHER_EXPIRATIONS);
}

/**
 * The contracts of the wanted expirations (every strike), in groups of whole neighbouring expirations: the scanner filters by
 * a date range, so a group counts every contract listed between its first and last date, wanted or not, and stays within
 * `max`. That keeps one request below the row cap of the scanner (SPX has about 28,000 contracts).
 */
export function scanGroups(families: readonly Family[], wantedDates: readonly string[], now: Date, max: number = SCAN_CHUNK): WantedOption[][] {
    const wanted = new Set(wantedDates);
    const byDate = new Map<number, WantedOption[]>();
    for (const { family, series } of openSeries(families, now)) {
        const list = byDate.get(series.exp) ?? [];
        for (const strike of series.strikes) for (const side of ['call', 'put'] as const) {
            list.push({ symbol: optionSymbol(family.prefix, series.root, series.exp, side, strike), root: series.root, exp: series.exp, side, strike });
        }
        byDate.set(series.exp, list);
    }
    const groups: WantedOption[][] = [];
    let group: WantedOption[] = [];
    let rows = 0; // everything listed from the first date of the group to its last wanted one
    let between = 0; // listed after the last wanted date
    for (const exp of Array.from(byDate.keys()).sort((a, b) => a - b)) {
        const list = byDate.get(exp)!;
        if (!wanted.has(isoDate(exp))) {
            between += list.length;
            continue;
        }
        if (group.length && rows + between + list.length > max) {
            groups.push(group);
            group = [];
        }
        rows = group.length ? rows + between + list.length : list.length;
        between = 0;
        group = group.concat(list);
    }
    if (group.length) groups.push(group);
    return groups;
}

export interface MergeInput {
    symbol: string;
    wanted: readonly WantedOption[];
    /** scanner rows by OCC symbol */
    scan: ReadonlyMap<string, ScanRow>;
    /** Yahoo rows by OCC symbol */
    yahoo: ReadonlyMap<string, Quote>;
    /** TradingView quote values by OCC symbol */
    tv?: ReadonlyMap<string, OptionValues>;
    /** expirations Yahoo was asked for, they take its open interest; all of them when left out */
    yahooDates?: ReadonlySet<string>;
    /** `--publish`: open interest in `tv` wins over Yahoo's, contract by contract; volume and last are Yahoo's */
    publish?: boolean;
    price: number;
    underlyingMode: string | null;
    now: Date;
}

const sourceOf = (tv: number, yahoo: number): ValueSource => (tv && yahoo ? 'mixed' : tv ? 'tradingview' : 'yahoo');

/**
 * How many of its nearest expirations each ticker asks TradingView for, within `budget` contracts: first one expiration
 * per ticker, then the tickers marked in `first` take one more each in turn, then the others share what is left the same
 * way. `sizes` holds the contracts of every expiration of every ticker, nearest first.
 */
export function shareContracts(sizes: readonly (readonly number[])[], budget: number, first: readonly boolean[] = []): number[] {
    const out = sizes.map(() => 0);
    let left = budget;
    const giveOne = (i: number, depth: number) => {
        if (out[i] !== depth || depth >= sizes[i].length || sizes[i][depth] > left) return;
        left -= sizes[i][depth];
        out[i]++;
    };
    const deepest = Math.max(0, ...sizes.map((s) => s.length));
    sizes.forEach((_, i) => giveOne(i, 0));
    for (const turn of [true, false]) {
        for (let depth = 1; depth < deepest; depth++) {
            sizes.forEach((_, i) => {
                if (Boolean(first[i]) === turn) giveOne(i, depth);
            });
        }
    }
    return out;
}

const finiteOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** The contracts of one expiration, one per OCC symbol. */
const contractsOf = (wanted: readonly WantedOption[], date: string): Map<string, WantedOption> =>
    new Map(wanted.filter((w) => isoDate(w.exp) === date).map((w) => [occSymbol(occRoot(w.root), w.exp, w.side, w.strike), w]));

/** The last trading day before today (market time). */
const previousTradingDay = (now: Date): string => dateIso(lastTradingDay(todayDate(new Date(now.getTime() - 86_400_000))));

/** Open interest of the US options comes out once a trading day, at 6:30 New York: TradingView stamps it with that minute. */
const OI_PUBLISHED_MINUTE = 6 * 60 + 30;

/**
 * The day of the newest open interest anybody can have at `now`: today from 6:30 New York on a trading day, else the last
 * trading day before (nothing is published on a weekend or a holiday). Yahoo sends no date with its open interest, so this is
 * what proves a TradingView value fresh: stamped with this day it cannot be older than Yahoo's.
 */
export function newestOiDay(now: Date): string {
    const today = todayDate(now);
    const wall = wallClock(now);
    return wall.hour * 60 + wall.minute >= OI_PUBLISHED_MINUTE ? dateIso(lastTradingDay(today)) : previousTradingDay(now);
}

/** TradingView's answers by OCC symbol; `oi` counts only from the day `oldest` on (older values stay for weeks), by default the previous trading day. */
export function optionValues(wanted: ReadonlyMap<string, WantedOption>, answers: ReadonlyMap<string, QuoteValues>, now: Date, oldest: string = previousTradingDay(now)): Map<string, OptionValues> {
    const out = new Map<string, OptionValues>();
    wanted.forEach((w, occ) => {
        const v = answers.get(w.symbol);
        if (!v) return;
        const oi = v.oi as { time?: unknown; value?: unknown } | undefined;
        const time = finiteOrNull(oi?.time);
        out.set(occ, { oi: time != null && oiDay(time) >= oldest ? finiteOrNull(oi?.value) : null, volume: finiteOrNull(v.volume), last: finiteOrNull(v.lp) });
    });
    return out;
}

/** One local file. Throws when TradingView's chain is not complete enough to pass for one. */
export function localPayload(i: MergeInput): { payload: LocalPayload; withGamma: number; withOi: number; yahooOnly: number } {
    const quotes: Quote[] = [];
    const seen = new Set<string>();
    let withGamma = 0;
    let withOi = 0;
    const used = { oi: [0, 0], volume: [0, 0], last: [0, 0] }; // [from TradingView, from Yahoo]
    const pick = (count: number[], tv: number | null | undefined, yahoo: number | null | undefined): number | null => {
        if (tv != null) count[0]++;
        else if (yahoo != null) count[1]++;
        return tv ?? yahoo ?? null;
    };
    for (const w of i.wanted) {
        const occ = occSymbol(occRoot(w.root), w.exp, w.side, w.strike);
        const g = i.scan.get(occ);
        if (!g || seen.has(occ)) continue;
        seen.add(occ);
        const y = i.yahoo.get(occ);
        const complete = g.delta != null && g.gamma != null;
        if (g.gamma != null) withGamma++;
        const t = i.tv?.get(occ);
        const fromYahoo = !i.yahooDates || i.yahooDates.has(isoDate(w.exp));
        const openInterest = fromYahoo ? pick(used.oi, i.publish ? t?.oi : null, y?.openInterest) : pick(used.oi, t?.oi, null);
        if (openInterest != null) withOi++;
        const bid = g.bid ?? null;
        const ask = g.ask ?? null;
        quotes.push({
            symbol: occ, expiration: isoDate(w.exp), side: w.side, strike: w.strike, bid, ask, mid: mid(bid, ask),
            last: pick(used.last, i.publish ? null : t?.last, y?.last), volume: pick(used.volume, i.publish ? null : t?.volume, y?.volume), openInterest,
            iv: g.iv, delta: g.delta, gamma: g.gamma, theta: g.theta, vega: g.vega, rho: g.rho,
            greeksSource: complete ? 'tradingview' : null, greeksMissingReason: complete ? null : 'tradingview_missing',
        });
    }
    const total = new Set(i.wanted.map((w) => occSymbol(occRoot(w.root), w.exp, w.side, w.strike))).size;
    if (!total || quotes.length < total * MIN_COVERAGE) throw new Error(`TradingView answered ${quotes.length} of ${total} contracts`);
    if (withGamma < quotes.length / 2) throw new Error(`TradingView has greeks for ${withGamma} of ${quotes.length} contracts`);
    const yahooOnly = Array.from(i.yahoo.keys()).filter((k) => !seen.has(k)).length;
    const askedYahoo = !i.yahooDates || i.yahooDates.size > 0;
    if (askedYahoo && (!i.yahoo.size || i.yahoo.size - yahooOnly < i.yahoo.size * MIN_COVERAGE)) throw new Error(`only ${i.yahoo.size - yahooOnly} of ${i.yahoo.size} Yahoo contracts (open interest) were found on TradingView`);
    quotes.sort((a, b) => a.expiration.localeCompare(b.expiration) || Number(a.strike) - Number(b.strike) || a.side.localeCompare(b.side) || a.symbol.localeCompare(b.symbol));
    return {
        withGamma, withOi, yahooOnly,
        payload: {
            symbol: i.symbol, updated: isoWithOffset(i.now), date: marketDay(i.now), underlyingPrice: i.price,
            greeks: {
                enabled: true, primarySource: 'tradingview', fallbackSource: 'client-black-scholes', riskFreeRate: null, dividendYield: null,
                total: new PyInt(quotes.length), cboeMatched: new PyInt(0), computed: new PyInt(0),
                missing: new PyInt(quotes.filter((q) => q.greeksSource === null).length), cboeContracts: new PyInt(0),
            },
            expirations: Array.from(new Set(quotes.map((q) => q.expiration))),
            quotes,
            sources: {
                quotes: 'tradingview', greeks: 'tradingview', underlyingPrice: 'tradingview', openInterest: sourceOf(used.oi[0], used.oi[1]),
                volume: sourceOf(used.volume[0], used.volume[1]), last: sourceOf(used.last[0], used.last[1]), chart: 'yahoo', underlyingMode: i.underlyingMode,
            },
        },
    };
}

/** Yahoo's rows of the wanted dates by OCC symbol. No Cboe overlay (that is options-data.ts fetchTicker). */
async function yahooRows(symbol: string, dates: readonly string[]): Promise<Map<string, Quote>> {
    const out = new Map<string, Quote>();
    const found = await resolveOptions(symbol);
    if (!found) throw new Error('Yahoo has no options for it (open interest)');
    for (const date of found.exps.filter((d) => dates.includes(d))) {
        try {
            const chain = await found.t.optionChain(date);
            for (const q of [...rowsFromChain(chain.calls ?? [], date, 'call'), ...rowsFromChain(chain.puts ?? [], date, 'put')]) out.set(q.symbol, q);
        } catch (e) {
            if (!(e instanceof YahooShapeError)) throw e;
            throw new Error(`Yahoo ${date}: ${e.message}`);
        }
    }
    return out;
}

/** The websocket with the underlyings of every ticker; the prices keep updating until close(). */
class Underlyings {
    private readonly values = new Map<string, QuoteValues>();
    private readonly done = new Set<string>();
    private readonly qs = randomId('qs_');
    private problem = '';
    /** the quote session of the options and how many symbols it got */
    private optionSession = '';
    private optionCount = 0;
    private nextOptionsAt = 0;
    private constructor(private readonly sock: TvSocket) {}

    static async open(session: TvSession, token: string, pro: boolean, tickers: readonly string[]): Promise<Underlyings> {
        let self: Underlyings | null = null;
        const sock = new TvSocket({
            session, pro,
            onMessage: (m) => self?.onMessage(m.m, m.p),
            onClose: (reason) => { if (self) self.problem = self.problem || `websocket ${reason}`; },
        });
        self = new Underlyings(sock);
        try {
            let timer: ReturnType<typeof setTimeout> | undefined;
            const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('websocket did not open')), WS_BATCH_TIMEOUT_MS); });
            await Promise.race([sock.opened, late]).finally(() => clearTimeout(timer));
            sock.send('set_auth_token', [token]);
            sock.send('quote_create_session', [self.qs]);
            sock.send('quote_set_fields', [self.qs, ...QUOTE_FIELDS]);
            const names = tickers.flatMap((t) => candidates(t));
            for (let i = 0; i < names.length; i += WS_BATCH) {
                if (i) await sleep(WS_BATCH_PAUSE_MS);
                const batch = names.slice(i, i + WS_BATCH);
                sock.send('quote_add_symbols', [self.qs, ...batch]);
                const until = Date.now() + WS_BATCH_TIMEOUT_MS;
                while (Date.now() < until && !self.problem && !batch.every((n) => self!.done.has(n))) await sleep(50);
            }
            if (self.problem) throw new Error(self.problem);
            return self;
        } catch (e) {
            sock.close();
            throw e;
        }
    }

    private onMessage(m: string, p: unknown[]): void {
        if (m === 'qsd') {
            const q = p[1] as { n?: string; s?: string; v?: QuoteValues } | undefined;
            if (!q?.n) return;
            if (q.s === 'error') this.done.add(q.n);
            else this.values.set(q.n, { ...this.values.get(q.n), ...q.v });
        } else if (m === 'quote_completed') this.done.add(String(p[1]));
        else if (m === 'critical_error' || m === 'protocol_error') this.problem = `websocket ${m}`;
    }

    /** Open interest, volume and last of option symbols; a symbol TradingView did not answer in time is left out. */
    async options(symbols: readonly string[], pauseMs: number): Promise<Map<string, QuoteValues>> {
        for (let i = 0; i < symbols.length && !this.problem; i += WS_BATCH) {
            const batch = symbols.slice(i, i + WS_BATCH);
            const wait = this.nextOptionsAt - Date.now();
            if (wait > 0) await sleep(wait);
            if (!this.optionSession || this.optionCount + batch.length > QUOTE_SESSION_LIMIT) {
                if (this.optionSession) this.sock.send('quote_delete_session', [this.optionSession]);
                this.optionSession = randomId('qs_');
                this.optionCount = 0;
                this.sock.send('quote_create_session', [this.optionSession]);
                this.sock.send('quote_set_fields', [this.optionSession, 'oi', 'volume', 'lp']);
            }
            batch.forEach((n) => this.done.delete(n));
            this.optionCount += batch.length;
            this.sock.send('quote_add_symbols', [this.optionSession, ...batch]);
            const until = Date.now() + WS_BATCH_TIMEOUT_MS;
            while (Date.now() < until && !this.problem && !batch.every((n) => this.done.has(n))) await sleep(50);
            this.nextOptionsAt = Date.now() + pauseMs;
        }
        const out = new Map<string, QuoteValues>();
        symbols.forEach((s) => {
            const v = this.values.get(s);
            if (v) out.set(s, v);
        });
        return out;
    }

    /** The first candidate with options, with its price now. */
    find(ticker: string): { name: string; families: Family[]; price: number; mode: string | null } {
        if (this.problem) throw new Error(this.problem);
        const name = candidates(ticker).find((c) => familiesOf(this.values.get(c)).length > 0);
        if (!name) throw new Error('TradingView lists no options for it');
        const v = this.values.get(name)!;
        // the last trade first: outside the session bid and ask of the stock no longer belong to the option quotes
        const price = typeof v.lp === 'number' && v.lp > 0 ? v.lp : futuresPrice(v)?.price;
        if (!price) throw new Error(`TradingView has no price for ${name}`);
        return { name, families: familiesOf(v), price, mode: typeof v.update_mode === 'string' ? v.update_mode : null };
    }

    close(): void {
        this.sock.close();
    }
}

/** TradingView writes share classes with a dot (NYSE:BRK.B). */
const candidates = (ticker: string): string[] => underlyingCandidates(ticker.replace(/-/g, '.'));

interface PauseState { hits: number; until: number }

export interface RoundOptions {
    tickers: readonly string[];
    /** futures roots read after the tickers, e.g. ES (api/futures/ES.json) */
    futures?: readonly string[];
    /** one pass of the futures reader (tests: a fake one) */
    readFutures?: typeof readFuturesOnce;
    /** where dist/ is (tests: a folder outside the checkout) */
    dist?: string;
    session?: TvSession | null;
    scanIntervalMs?: number;
    /** `--publish`: the candles, volume and last come from Yahoo only, open interest from TradingView only when it is of the newest day (default: TV_PUBLISH=1) */
    publish?: boolean;
    /** option contracts a round may ask on the quote session (tests) */
    tvContracts?: number;
    /** between two option quote messages (tests: 0) */
    quotePauseMs?: number;
    log?: (line: string) => void;
}
export interface RoundResult { updated: string[]; unchanged: string[]; failed: { ticker: string; why: string }[] }

/**
 * Tickers and futures roots of a round. The built-in list has the four index futures; an own DEFAULT_TICKERS has what it names,
 * so a list of futures alone means no other ticker.
 */
export function roundTickers(env: Record<string, string | undefined>): { tickers: string[]; futures: string[] } {
    const ownList = !!env.DEFAULT_TICKERS?.trim() || !!env.DEFAULT_TICKERS_FILE?.trim();
    const futures: string[] = ownList ? [] : [...DEFAULT_ROOTS];
    const rest: Record<string, string | undefined> = { ...env };
    for (const key of ['DEFAULT_TICKERS', 'TICKERS', 'TICKER']) {
        rest[key] = (env[key] ?? '').split(/[\s,]+/).filter((word) => {
            const root = futuresRoot(word);
            if (root && !futures.includes(root) && (key !== 'TICKER' || !env.TICKERS)) futures.push(root);
            return !root;
        }).join(' ');
    }
    const onlyFutures = !!env.DEFAULT_TICKERS?.trim() && !rest.DEFAULT_TICKERS?.trim();
    const names = onlyFutures ? extraTickers(rest) : universeRequest(rest, []).fixed;
    return { tickers: names.map((s) => canonical(s)), futures };
}

/** One pass over the roots with the reader of `./scripts/tv/futures.ts --once`, written to `dir` and `distDir`. */
async function readFuturesOnce(roots: readonly string[], dir: string, distDir: string, log: (line: string) => void): Promise<WatcherStatus> {
    const watcher = new FuturesWatcher({ roots: [...roots], once: true, watchMs: WATCH_MIN_MS, refreshMs: DEFAULT_REFRESH_MS, help: false }, { log }, { dir, distDir });
    await watcher.runOnce();
    return watcher.status;
}

/** One round. Throws when nothing can be asked: no session, a pause, another round running, TradingView not reachable. */
export async function runRound(o: RoundOptions): Promise<RoundResult> {
    const dist = o.dist ?? DIST_DIR;
    const session = o.session === undefined ? loadTvSession() : o.session;
    const say = (line: string) => (o.log ?? console.log)(redact(line, session));
    const statePath = join(dist, LOCAL_DIR, 'state.json');
    const lockPath = join(dist, LOCAL_DIR, 'run.lock');
    const readJson = <T>(path: string): T | null => {
        try { return JSON.parse(readFileSync(path, 'utf8')) as T; } catch { return null; }
    };
    const clock = (ms: number) => new Date(ms).toTimeString().slice(0, 8);

    if (!session) throw new Error('no TradingView session: log in to tradingview.com in Chrome, then run ./scripts/tv/session.ts');
    const state = readJson<PauseState>(statePath) ?? { hits: 0, until: 0 };
    if (Date.now() < state.until) throw new Error(`TradingView limited the requests earlier: paused until ${clock(state.until)}, nothing asked`);
    const holder = existsSync(lockPath) ? readJson<{ pid: number }>(lockPath)?.pid : undefined;
    if (holder && holder !== process.pid && alive(holder)) throw new Error(`another TradingView round is running (pid ${holder})`);
    writeLocal(lockPath, JSON.stringify({ pid: process.pid }), dist);

    /** Why no further request may go to TradingView in this round. */
    let stop = '';
    const limited = (what: string): string => {
        const hits = state.hits + 1;
        const until = Date.now() + rateLimitPauseMs(hits);
        writeLocal(statePath, JSON.stringify({ hits, until }), dist);
        stop = `${what}: rate limited, no requests to TradingView until ${clock(until)}`;
        return stop;
    };

    const publish = o.publish ?? process.env.TV_PUBLISH === '1';
    let barsReader: Promise<BarsReader> | null = null;
    let barFailures = 0;
    /** The candles of one chart file: TradingView first (`symbols` in turn), Yahoo when it refused them or failed. */
    const localChart = async (name: string, symbols: readonly string[], futures: boolean): Promise<{ file: ChartFile | null; source: LocalSources['chart'] }> => {
        if (!publish && !stop) {
            try {
                barsReader = barsReader ?? openBarsReader(session);
                const reader = await barsReader;
                for (const symbol of symbols) {
                    const answer = await reader.read(symbol, BARS_COUNT);
                    if (!answer) continue;
                    const previous = readJson<ChartFile>(join(dist, 'api', 'charts', `${name}.json`)) ?? readJson<ChartFile>(join(dist, LOCAL_DIR, 'charts', `${name}.json`));
                    const file = chartFileFromBars(name, answer, previous, new Date());
                    if (!file.timestamp.length) continue;
                    barFailures = 0;
                    return { file, source: 'tradingview' };
                }
            } catch (e) {
                if (e instanceof TvRateLimitError) say(limited(e.message));
                else {
                    say(`[           ] ${futures ? `/${name.slice(0, -2)}` : name} candles from Yahoo, TradingView: ${(e as Error).message}`);
                    if (++barFailures >= MAX_TV_FAILURES) stop = stop || `TradingView failed ${barFailures} times in a row`;
                }
            }
        }
        return { file: await fetchChartFile(name), source: 'yahoo' };
    };

    let feed: Underlyings | null = null;
    try {
        const result: RoundResult = { updated: [], unchanged: [], failed: [] };
        /** Writes the file, true when its data differs from the previous round: the copy in dist/tradingview, never dist/api, which the start of the app overwrites. */
        const save = (kind: LocalKind, ticker: string, text: string): boolean => {
            const copy = join(dist, LOCAL_DIR, kind, `${ticker}.json`);
            const status = classifyPayload(existsSync(copy) ? readFileSync(copy, 'utf8') : null, text);
            saveLocal(kind, ticker, text, dist);
            return status !== 'unchanged';
        };
        if (o.tickers.length) {
            const auth = await fetchAuthToken(session);
            if (auth.status === 429 || auth.status === 403) throw new Error(limited(`tradingview.com answered ${auth.status}`));
            if (auth.status >= 400) throw new Error(`tradingview.com answered ${auth.status}`);
            if (!auth.token || !auth.loggedIn) throw new Error('the TradingView session expired: log in to tradingview.com in Chrome, then run ./scripts/tv/session.ts');
            feed = await Underlyings.open(session, auth.token, auth.isPro === true, o.tickers);
            const underlyings = feed;

            const byRule = new Set(expirationRuleOn() ? defaultSymbols().map((s) => canonical(s)) : []);
            let nextScanAt = 0;
            const gate = async () => {
                const wait = nextScanAt - Date.now();
                if (wait > 0) await sleep(wait);
                nextScanAt = Date.now() + (o.scanIntervalMs ?? SCAN_INTERVAL_MS);
            };
            // one ticker at a time on TradingView
            let turn: Promise<unknown> = Promise.resolve();
            const exclusive = <T>(fn: () => Promise<T>): Promise<T> => {
                const mine = turn.then(fn);
                turn = mine.catch(() => undefined);
                return mine;
            };
            let tvFailures = 0;
            const readScan = (names: string[], groups: WantedOption[][]) => exclusive(async () => {
                if (stop) throw new Error(stop);
                try {
                    const scan = new Map<string, ScanRow>();
                    for (const group of groups) {
                        (await scanGreeks(names, group, session, { gate, timeoutMs: 30_000 })).forEach((row, key) => {
                            const occ = occOfScanName(key);
                            if (occ) scan.set(occ, row);
                        });
                    }
                    tvFailures = 0;
                    return scan;
                } catch (e) {
                    if (e instanceof TvRateLimitError) throw new Error(limited(e.message));
                    if (++tvFailures >= MAX_TV_FAILURES) stop = `TradingView failed ${tvFailures} times in a row`;
                    throw e;
                }
            });

            // one contract count per wanted expiration of every ticker, to share the round's budget
            const sizes = o.tickers.map((ticker) => {
                try {
                    const { families } = underlyings.find(ticker);
                    const dates = localExpirations(families, new Date(), byRule.has(ticker));
                    const wanted = scanGroups(families, dates, new Date()).flat();
                    return dates.map((date) => contractsOf(wanted, date).size);
                } catch {
                    return []; // the worker reports it
                }
            });
            const shares = shareContracts(sizes, o.tvContracts ?? TV_ROUND_CONTRACTS, o.tickers.map((t) => TV_FIRST_TICKERS.includes(t)));
            // the websocket too: one request at a time
            let quoteTurn: Promise<unknown> = Promise.resolve();
            const readOptions = (symbols: string[]) => {
                const mine = quoteTurn.then(() => {
                    if (stop) throw new Error(stop);
                    return underlyings.options(symbols, o.quotePauseMs ?? WS_BATCH_PAUSE_MS);
                });
                quoteTurn = mine.catch(() => undefined);
                return mine;
            };

            let next = 0;
            const worker = async () => {
                while (next < o.tickers.length) {
                    const n = ++next;
                    const ticker = o.tickers[n - 1];
                    const tag = `[${String(n).padStart(5)}/${String(o.tickers.length).padEnd(5)}] ${ticker.padEnd(6)}`;
                    const started = Date.now();
                    let changed: boolean;
                    let detail: string;
                    try {
                        if (stop) throw new Error(stop);
                        const series = underlyings.find(ticker);
                        const dates = localExpirations(series.families, new Date(), byRule.has(ticker));
                        const groups = scanGroups(series.families, dates, new Date());
                        const wanted = groups.flat();
                        const askDates = dates.slice(0, shares[n - 1]);
                        const perDate = askDates.map((date) => ({ date, contracts: contractsOf(wanted, date) }));
                        const asked = new Map<string, WantedOption>();
                        perDate.forEach((d) => d.contracts.forEach((w, occ) => asked.set(occ, w)));
                        const answers = asked.size ? await readOptions(Array.from(asked.values(), (w) => w.symbol)) : new Map<string, QuoteValues>();
                        const tv = optionValues(asked, answers, new Date(), publish ? newestOiDay(new Date()) : undefined);
                        // a round to publish asks Yahoo for every date: the volume and last are Yahoo's there
                        const covered = new Set(publish ? [] : perDate.filter((d) => d.contracts.size > 0
                            && Array.from(d.contracts.keys()).filter((occ) => tv.get(occ)?.oi != null).length >= d.contracts.size * FRESH_OI_SHARE).map((d) => d.date));
                        const yahooDates = new Set(dates.filter((d) => !covered.has(d)));
                        const yahoo = yahooDates.size ? await yahooRows(ticker, Array.from(yahooDates)) : new Map<string, Quote>();
                        const scan = await readScan(scanUnderlyings(series.name, series.families), groups);
                        const now = underlyings.find(ticker);
                        const built = localPayload({ symbol: ticker, wanted, scan, yahoo, tv, yahooDates, publish, price: now.price, underlyingMode: now.mode, now: new Date() });
                        let chart: ChartFile | null = null;
                        try {
                            // the candidate that lists the options is the underlying, its candles are asked under the same name
                            const answer = await localChart(ticker, [now.name], false);
                            chart = answer.file;
                            built.payload.sources.chart = answer.source;
                        } catch (e) {
                            say(`${tag} no chart   Yahoo: ${(e as Error).message} (the earlier candles stay)`);
                        }
                        changed = save('options', ticker, pyJsonDumps(built.payload));
                        if (chart) changed = save('charts', ticker, JSON.stringify(chart)) || changed;
                        const src = built.payload.sources;
                        detail = `source=tradingview expirations=${built.payload.expirations.length} quotes=${built.payload.quotes.length} greeks=${built.withGamma} oi=${built.withOi}:${src.openInterest} chart=${src.chart} yahooOnly=${built.yahooOnly} scans=${groups.length} in=${((Date.now() - started) / 1000).toFixed(1)}s`;
                    } catch (e) {
                        const why = (e as Error).message;
                        if (e instanceof YahooRateLimitError) stop = stop || 'Yahoo limited the requests';
                        result.failed.push({ ticker, why });
                        say(`${tag} failed     ${why}`);
                        continue;
                    }
                    const status = changed ? 'updated' : 'unchanged';
                    result[status].push(ticker);
                    say(`${tag} ${status.padEnd(9)}  ${detail}`);
                }
            };
            await Promise.all(Array.from({ length: Math.min(YAHOO_WORKERS, o.tickers.length) }, worker));
            feed.close();
        }
        if (o.futures?.length) {
            const dir = join(dist, LOCAL_DIR, FUTURES_KIND);
            const served = join(dist, 'api', FUTURES_KIND);
            [dir, served].forEach((path) => assertLocal(path, dist));
            const copyOf = (root: string) => {
                const path = join(dir, `${root}.json`);
                return existsSync(path) ? readFileSync(path, 'utf8') : null;
            };
            const before = new Map(o.futures.map((root) => [root, copyOf(root)]));
            const from = Math.floor(Date.now() / 1000) * 1000;
            let why = stop;
            if (!why) {
                try {
                    const status = await (o.readFutures ?? readFuturesOnce)(o.futures, dir, served, (line) => say(`[           ] futures ${line}`));
                    if (status.state === 'rate-limited') limited('TradingView futures');
                    why = stop || (status.state === 'live' ? 'TradingView sent no complete chain' : status.message);
                } catch (e) {
                    why = (e as Error).message;
                    if (/\b(429|403)\b|rate limited/.test(why)) limited('TradingView futures');
                }
            }
            for (const root of o.futures) {
                const text = copyOf(root);
                const tag = `[           ] ${`/${root}`.padEnd(6)}`;
                if (text === null || (updatedOf(text) ?? 0) < from) {
                    result.failed.push({ ticker: `/${root}`, why });
                    say(`${tag} failed     ${why}`);
                    continue;
                }
                let changed = classifyPayload(before.get(root) ?? null, text) !== 'unchanged';
                try {
                    const { file: chart } = await localChart(futuresChartSymbol(root), TV_ROOTS[root] ? [TV_ROOTS[root].continuous] : [], true);
                    if (chart) changed = save('charts', futuresChartSymbol(root), JSON.stringify(chart)) || changed;
                } catch (e) {
                    say(`${tag} no chart   Yahoo: ${(e as Error).message} (the earlier candles stay)`);
                }
                const status = changed ? 'updated' : 'unchanged';
                result[status].push(`/${root}`);
                say(`${tag} ${status.padEnd(9)}  source=tradingview`);
            }
        }
        if (state.hits && result.updated.length + result.unchanged.length && !stop) writeLocal(statePath, JSON.stringify({ hits: 0, until: 0 }), dist);
        return result;
    } finally {
        feed?.close();
        (barsReader as Promise<BarsReader> | null)?.then((reader) => reader.close(), () => undefined);
        rmSync(lockPath, { force: true });
    }
}

function alive(pid: number): boolean {
    try {
        process.kill(pid, 0);
        return true;
    } catch (e) {
        return (e as { code?: string }).code === 'EPERM';
    }
}

async function main(): Promise<void> {
    if (process.env.GITHUB_ACTIONS || process.env.CI) throw new Error('the TradingView mode runs on the owner\'s machine only, never in CI');
    const limit = Number(process.env.MAX_FETCHES) || Infinity;
    const asked = roundTickers(process.env);
    const tickers = asked.tickers.slice(0, limit);
    const futures = asked.futures.slice(0, Math.max(0, limit - tickers.length));
    setTimeout(() => {
        console.error(`TradingView round stopped: longer than ${ROUND_DEADLINE_MS / 60_000} minutes`);
        process.exit(1);
    }, ROUND_DEADLINE_MS).unref();
    const started = Date.now();
    console.log(`TradingView, local only: ${tickers.length} ticker(s)${futures.length ? ` and ${futures.map((r) => `/${r}`).join(' ')}` : ''} -> dist/api (gitignored); greeks, IV, bid, ask and price from TradingView, ${process.env.TV_PUBLISH === '1' ? 'candles, volume and last from Yahoo, open interest from TradingView where it is of the newest day, else Yahoo (--publish)' : 'candles, open interest, volume and last from TradingView first, else Yahoo'}, no Cboe`);
    const r = await runRound({ tickers, futures });
    console.log(`TradingView round: ${r.updated.length} updated, ${r.unchanged.length} unchanged, ${r.failed.length} failed in ${((Date.now() - started) / 1000).toFixed(1)}s${r.failed.length ? `: ${r.failed.map((f) => f.ticker).join(' ')} keep their earlier file` : ''}`);
    if (r.failed.length) process.exitCode = 1;
}

if (require.main === module) {
    main().catch((e: unknown) => {
        console.error(`TradingView round failed, nothing taken from another source: ${redact(e instanceof Error ? e.message : String(e))}`);
        process.exitCode = 1;
    });
}
