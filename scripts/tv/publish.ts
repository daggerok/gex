/// <reference types="node" />
/**
 * The files part of `data:run partial --tradingview --publish` (owner 2026-12-23): the chains and candles one TradingView round
 * wrote into `dist/tradingview/` go into `api/` of the runner worktree. scripts/data-local.ts commits and pushes them after
 * that. Without `--publish` nothing here runs and the data stays in `dist/` (local-files.ts).
 * Only tickers checked since `since` are taken, a file whose data did not change is not rewritten (no commit for a clock), and
 * the tickers get their stamp in `api/tradingview.json` (hold.ts). Nothing is deleted: a ticker outside the round keeps its files,
 * a ticker of the round keeps the later dates the round did not ask for (withPublishedExpirations).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { writeFileAtomic } from '../history-archive';
import { classifyPayload, dateIso, DEFAULT_SYMBOLS, fillModelGreeks, marketDay, planIndex, PyInt, pyJsonDumps, selectDefaultExpirations, todayDate, writeLatest, type Payload, type Quote } from '../options-data';
import { HOLD_FILE, HOLD_MS, isHeld, readStamps } from './hold';
import { DIST_DIR, FUTURES_KIND, futuresChartSymbol, LOCAL_DIR, LOCAL_KINDS, updatedOf } from './local-files';

/** The stamps are written with new data, or alone when one is older than this: well before the hold ends. */
export const STAMP_EVERY_MS = HOLD_MS / 3;

export interface PublishResult {
    /** tickers of the round, changed or not; futures as `/ES` */
    tickers: string[];
    /** option, chart and futures files written into api/ */
    files: number;
}

export function publishRound(o: { api: string; since: Date; dist?: string; now?: Date }): PublishResult {
    const now = o.now ?? new Date();
    const copies = join(o.dist ?? DIST_DIR, LOCAL_DIR);
    const since = Math.floor(o.since.getTime() / 1000) * 1000; // the `updated` stamps have no milliseconds
    const ofRound = (path: string): string | null => {
        const text = existsSync(path) ? readFileSync(path, 'utf8') : null;
        return text !== null && (updatedOf(text) ?? 0) >= since ? text : null;
    };
    const namesIn = (kind: string) => (existsSync(join(copies, kind)) ? readdirSync(join(copies, kind)).filter((n) => n.endsWith('.json')).sort() : []);
    const tickers: string[] = [];
    let files = 0;
    for (const name of namesIn('options')) {
        if (ofRound(join(copies, 'options', name)) === null) continue; // failed in this round, or not asked: its published file stays
        tickers.push(name.slice(0, -'.json'.length));
        const tvChart = chartSource(join(copies, 'options', name)) === 'tradingview';
        for (const kind of LOCAL_KINDS) {
            if (kind === 'charts' && tvChart) continue; // TradingView data stays local: the published candles stay
            const came = ofRound(join(copies, kind, name));
            if (came === null) continue;
            const target = join(o.api, kind, name);
            const published = existsSync(target) ? readFileSync(target, 'utf8') : null;
            const text = kind === 'options' ? withModelGreeks(withPublishedExpirations(came, published, dateIso(todayDate(now)))) : came;
            if (classifyPayload(published, text) === 'unchanged') continue;
            mkdirSync(dirname(target), { recursive: true });
            writeFileAtomic(target, text);
            files++;
        }
    }
    // futures: a whole chain per root and its candles, no index, no stamp (no other refresh writes api/futures)
    const futures: string[] = [];
    let futuresFiles = 0;
    for (const name of namesIn(FUTURES_KIND)) {
        if (ofRound(join(copies, FUTURES_KIND, name)) === null) continue;
        const root = name.slice(0, -'.json'.length);
        futures.push(`/${root}`);
        for (const file of [join(FUTURES_KIND, name), join('charts', `${futuresChartSymbol(root)}.json`)]) {
            const text = ofRound(join(copies, file));
            const target = join(o.api, file);
            if (text === null || classifyPayload(existsSync(target) ? readFileSync(target, 'utf8') : null, text) === 'unchanged') continue;
            mkdirSync(dirname(target), { recursive: true });
            writeFileAtomic(target, text);
            futuresFiles++;
        }
    }
    const result = { tickers: [...tickers, ...futures], files: files + futuresFiles };
    if (!tickers.length) return result;
    if (files) {
        writeLatest(o.api, marketDay(now));
        indexTickers(o.api, tickers);
    }
    const stamps = readStamps(o.api);
    const old = (t: string) => !(now.getTime() - Date.parse(stamps[t] ?? '') < STAMP_EVERY_MS);
    if (files || tickers.some(old)) {
        const kept = Object.entries(stamps).filter(([, stamp]) => isHeld(stamp, now));
        const next = Object.fromEntries([...kept, ...tickers.map((t): [string, string] => [t, now.toISOString()])].sort(([a], [b]) => (a < b ? -1 : 1)));
        writeFileAtomic(join(o.api, HOLD_FILE), `${JSON.stringify({ version: 1, tickers: next }, null, 2)}\n`);
    }
    return result;
}

/** `sources.chart` of a local option file. */
function chartSource(path: string): unknown {
    return (JSON.parse(readFileSync(path, 'utf8')) as { sources?: { chart?: unknown } }).sources?.chart;
}

/**
 * The chain of the round plus the expirations after `today` that only the published file has, with their quotes as they were: a
 * ticker outside the default list is read for its nearest expirations only, the Saturday refresh has all of them. A default
 * ticker keeps only what its expiration rule wants, as in every other refresh (options-data.ts fetchTicker).
 */
export function withPublishedExpirations(came: string, published: string | null, today: string): string {
    type Chain = { symbol?: string; greeks?: Record<string, unknown>; expirations?: string[]; quotes?: Quote[] };
    let before: Chain | null = null;
    try {
        before = published === null ? null : (JSON.parse(published) as Chain | null);
    } catch {
        /* a broken published file has nothing to keep */
    }
    const chain = JSON.parse(came) as Chain;
    if (!Array.isArray(before?.quotes) || !Array.isArray(chain.quotes) || !Array.isArray(chain.expirations)) return came;
    const fresh = new Set(chain.expirations);
    const only = Array.from(new Set(before.quotes.map((q) => q.expiration))).filter((e) => e > today && !fresh.has(e));
    const kept = new Set(DEFAULT_SYMBOLS.includes(chain.symbol ?? '') ? selectDefaultExpirations(only, today) : only);
    if (!kept.size) return came;
    const old = before.quotes.filter((q) => kept.has(q.expiration));
    const count = (key: string, more: number) => Number(chain.greeks?.[key] ?? 0) + more;
    const from = (source: string | null) => old.filter((q) => q.greeksSource === source).length;
    return chainText({
        ...chain,
        greeks: {
            ...chain.greeks,
            total: count('total', old.length),
            cboeMatched: count('cboeMatched', from('cboe')),
            computed: count('computed', from('black-scholes')),
            missing: count('missing', from(null)),
            cboeContracts: count('cboeContracts', 0),
        },
        expirations: [...chain.expirations, ...Array.from(kept)].sort(),
        quotes: [...chain.quotes, ...old].sort((a, b) => a.expiration.localeCompare(b.expiration)),
    });
}

/** The file text of a parsed chain: the counts and a strike of exactly 0 are integers in it, every other number is a float (pyJsonDumps). */
function chainText<T extends { greeks?: object; quotes: Quote[] }>(chain: T): string {
    const greeks = Object.fromEntries(Object.entries(chain.greeks ?? {}).map(([k, v]) => [k, typeof v === 'number' ? new PyInt(v) : v]));
    return pyJsonDumps({ ...chain, greeks, quotes: chain.quotes.map((q) => ({ ...q, strike: q.strike === 0 ? new PyInt(0) : q.strike })) });
}

/** The chain with Black-Scholes greeks where no provider gave any (options-data.ts fillModelGreeks); the same text when none is missing. */
export function withModelGreeks(text: string): string {
    const chain = JSON.parse(text) as Payload;
    if (!Array.isArray(chain.quotes) || !chain.quotes.some((q) => q.greeksSource === null || q.greeksSource === 'black-scholes')) return text;
    fillModelGreeks(chain);
    return chainText(chain);
}

/** A ticker the site did not have yet goes into api/options/index.json and leaves its list of tickers without options. */
function indexTickers(api: string, tickers: readonly string[]): void {
    const dir = join(api, 'options');
    const path = join(dir, 'index.json');
    const prev = existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>) : {};
    const skip = Object.fromEntries(Object.entries((prev.no_options ?? {}) as Record<string, string>).filter(([t]) => !tickers.includes(t)));
    const cached = readdirSync(dir).filter((n) => n.endsWith('.json') && n !== 'index.json').map((n) => n.slice(0, -'.json'.length));
    const index = planIndex(cached, prev, skip, new Map());
    if (index) writeFileAtomic(path, `${pyJsonDumps(index, 2)}\n`);
}
