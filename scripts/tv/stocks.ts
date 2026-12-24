#!/usr/bin/env bun
/// <reference types="node" />
/// <reference types="bun" />
/**
 * The option chains of the default tickers from the owner's TradingView session, for the LOCAL app only (owner 2026-12-22:
 * "locally fetch data not from cboe but use my local tradingview instead"). Started by
 * `./scripts/data-local.ts run partial --tradingview` (scripts/data-local.ts) and by the workspace `scripts/update-data.sh gex
 * --tradingview`. One run = one round over all tickers:
 *
 *   TradingView  one websocket quote session: price of the underlying and its option series (`options-info`);
 *                the scanner: bid, ask, iv and greeks of every contract, one request at a time, at most one a second
 *   Yahoo        open interest, volume and last (on TradingView only the websocket has them, about 32 minutes for all
 *                tickers) and the daily candles of the Chart tab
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
 * `futures/<ROOT>.json` of the same two folders, and their daily candles from Yahoo into `charts/<ROOT>=F.json`. What a round is not asked for keeps its file.
 */
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { futuresRoot } from '../../src/gex';
import {
    canonical, classifyPayload, dateIso, defaultSymbols, expirationRuleOn, extraTickers, fetchChartFile, isoWithOffset, marketDay, mid, PyInt, pyJsonDumps, resolveOptions,
    rowsFromChain, selectDefaultExpirations, todayDate, universeRequest, YahooRateLimitError, YahooShapeError, type Payload, type Quote,
} from '../options-data';
import {
    DEFAULT_ROOTS, familiesOf, futuresPrice, isoDate, occSymbol, optionSymbol, QUOTE_FIELDS, scanGreeks, scanUnderlyings, TvRateLimitError, WS_BATCH,
    WS_BATCH_PAUSE_MS, WS_BATCH_TIMEOUT_MS, type Family, type QuoteValues, type ScanRow, type WantedOption,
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

/** Where every value of a file came from (only in these local files). */
export interface LocalSources {
    quotes: 'tradingview';
    greeks: 'tradingview';
    underlyingPrice: 'tradingview';
    openInterest: 'yahoo';
    volume: 'yahoo';
    last: 'yahoo';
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
    price: number;
    underlyingMode: string | null;
    now: Date;
}

/** One local file. Throws when TradingView's chain is not complete enough to pass for one. */
export function localPayload(i: MergeInput): { payload: LocalPayload; withGamma: number; withOi: number; yahooOnly: number } {
    const quotes: Quote[] = [];
    const seen = new Set<string>();
    let withGamma = 0;
    let withOi = 0;
    for (const w of i.wanted) {
        const occ = occSymbol(occRoot(w.root), w.exp, w.side, w.strike);
        const g = i.scan.get(occ);
        if (!g || seen.has(occ)) continue;
        seen.add(occ);
        const y = i.yahoo.get(occ);
        const complete = g.delta != null && g.gamma != null;
        if (g.gamma != null) withGamma++;
        if (y?.openInterest != null) withOi++;
        const bid = g.bid ?? null;
        const ask = g.ask ?? null;
        quotes.push({
            symbol: occ, expiration: isoDate(w.exp), side: w.side, strike: w.strike, bid, ask, mid: mid(bid, ask),
            last: y?.last ?? null, volume: y?.volume ?? null, openInterest: y?.openInterest ?? null,
            iv: g.iv, delta: g.delta, gamma: g.gamma, theta: g.theta, vega: g.vega, rho: g.rho,
            greeksSource: complete ? 'tradingview' : null, greeksMissingReason: complete ? null : 'tradingview_missing',
        });
    }
    const total = new Set(i.wanted.map((w) => occSymbol(occRoot(w.root), w.exp, w.side, w.strike))).size;
    if (!total || quotes.length < total * MIN_COVERAGE) throw new Error(`TradingView answered ${quotes.length} of ${total} contracts`);
    if (withGamma < quotes.length / 2) throw new Error(`TradingView has greeks for ${withGamma} of ${quotes.length} contracts`);
    const yahooOnly = Array.from(i.yahoo.keys()).filter((k) => !seen.has(k)).length;
    if (!i.yahoo.size || i.yahoo.size - yahooOnly < i.yahoo.size * MIN_COVERAGE) throw new Error(`only ${i.yahoo.size - yahooOnly} of ${i.yahoo.size} Yahoo contracts (open interest) were found on TradingView`);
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
            sources: { quotes: 'tradingview', greeks: 'tradingview', underlyingPrice: 'tradingview', openInterest: 'yahoo', volume: 'yahoo', last: 'yahoo', underlyingMode: i.underlyingMode },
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
                        const yahoo = await yahooRows(ticker, dates);
                        const scan = await readScan(scanUnderlyings(series.name, series.families), groups);
                        const now = underlyings.find(ticker);
                        const built = localPayload({ symbol: ticker, wanted: groups.flat(), scan, yahoo, price: now.price, underlyingMode: now.mode, now: new Date() });
                        changed = save('options', ticker, pyJsonDumps(built.payload));
                        detail = `source=tradingview expirations=${built.payload.expirations.length} quotes=${built.payload.quotes.length} greeks=${built.withGamma} yahooOI=${built.withOi} yahooOnly=${built.yahooOnly} scans=${groups.length} in=${((Date.now() - started) / 1000).toFixed(1)}s`;
                    } catch (e) {
                        const why = (e as Error).message;
                        if (e instanceof YahooRateLimitError) stop = stop || 'Yahoo limited the requests';
                        result.failed.push({ ticker, why });
                        say(`${tag} failed     ${why}`);
                        continue;
                    }
                    try {
                        const chart = await fetchChartFile(ticker);
                        if (chart) changed = save('charts', ticker, JSON.stringify(chart)) || changed;
                    } catch (e) {
                        say(`${tag} no chart   Yahoo: ${(e as Error).message} (the earlier candles stay)`);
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
                    const chart = await fetchChartFile(futuresChartSymbol(root));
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
    console.log(`TradingView, local only: ${tickers.length} ticker(s)${futures.length ? ` and ${futures.map((r) => `/${r}`).join(' ')}` : ''} -> dist/api (gitignored); greeks, IV, bid, ask and price from TradingView, open interest, volume and last from Yahoo, no Cboe`);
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
