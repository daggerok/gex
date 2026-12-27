/// <reference types="bun" />
/// <reference types="node" />
/**
 * Daily candles from TradingView (a chart session of its websocket) for the local mode (stocks.ts), in the shape of the
 * chart cache of scripts/options-data.ts. One symbol at a time, SERIES_PAUSE_MS apart.
 */
import { dateIso, isoWithOffset, todayDate, type ChartFile } from '../options-data';
import { TvRateLimitError, WS_BATCH_TIMEOUT_MS } from './chain';
import { sleep, type TvSession } from './env';
import { ANONYMOUS_TOKEN, fetchAuthToken, randomId, TvSocket, type TvMessage } from './ws';

export interface DayBar { date: string; open: number; high: number; low: number; close: number; volume: number | null }
export interface BarsAnswer { bars: DayBar[]; exchange: string | null }
export interface BarsReader { read(symbol: string, count: number): Promise<BarsAnswer | null>; close(): void }

export const SERIES_PAUSE_MS = 1200;
export const SERIES_TIMEOUT_MS = 15000;
/** The exchange of the bars of a session without a plan: its closes match, its volume is only a part of the market. */
const PARTIAL_EXCHANGE = 'Cboe One';

const round4 = (n: number) => Math.round(n * 10000) / 10000;

/** The New York day of a bar. A futures day starts in the evening before (ES: 18:00), so 7 hours are added first. */
export function tradeDate(epochSeconds: number, futures: boolean): string {
    return dateIso(todayDate(new Date((epochSeconds + (futures ? 7 * 3600 : 0)) * 1000)));
}

/** 09:30 New York of a day, epoch seconds: what the published chart files hold. */
function openStamp(day: string): number {
    const offset = isoWithOffset(new Date(`${day}T14:00:00Z`)).slice(-6);
    return Date.parse(`${day}T09:30:00${offset}`) / 1000;
}

/** New York's offset from UTC now, in seconds. */
function newYorkOffset(now: Date): number {
    const m = /([+-])(\d\d):(\d\d)$/.exec(isoWithOffset(now))!;
    return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 3600 + Number(m[3]) * 60);
}

/**
 * The chart file of the last year (`years`). `symbol` is the name of the file. A day before the last one keeps the volume `previous`
 * has; the last day, the last day of `previous` (either may have been stored while it was trading) and a new date take
 * TradingView's, unless the bars come from the partial exchange: then a stored volume stays and a new date has none.
 */
export function chartFileFromBars(symbol: string, answer: BarsAnswer, previous: ChartFile | null, now: Date, years: number = 1): ChartFile {
    const today = todayDate(now);
    const from = dateIso({ ...today, year: today.year - years });
    const volumes = new Map<string, number | null>();
    previous?.timestamp?.forEach((t, i) => volumes.set(tradeDate(t, false), previous.volume?.[i] ?? null));
    const out: ChartFile = { symbol, updated: isoWithOffset(now), gmtoffset: newYorkOffset(now), timestamp: [], open: [], high: [], low: [], close: [], volume: [] };
    const last = answer.bars.at(-1);
    const previousLast = previous?.timestamp?.at(-1);
    const previousDay = previousLast === undefined ? null : tradeDate(previousLast, false);
    for (const bar of answer.bars) {
        if (bar.date < from) continue;
        out.timestamp.push(openStamp(bar.date));
        out.open.push(round4(bar.open));
        out.high.push(round4(bar.high));
        out.low.push(round4(bar.low));
        out.close.push(round4(bar.close));
        const fresh = answer.exchange === PARTIAL_EXCHANGE ? null : bar.volume;
        const stored = volumes.get(bar.date);
        out.volume.push(bar === last || bar.date === previousDay ? fresh ?? stored ?? null : stored !== undefined ? stored : fresh);
    }
    return out;
}

/** The dates are of a futures contract when the symbol is a continuous one (ES1!). */
const isFutures = (symbol: string): boolean => symbol.endsWith('!');

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function barsOf(rows: unknown, futures: boolean): DayBar[] {
    const out: DayBar[] = [];
    for (const row of Array.isArray(rows) ? (rows as { v?: unknown[] }[]) : []) {
        const [time, open, high, low, close, volume] = row.v ?? [];
        if (!finite(time) || !finite(open) || !finite(high) || !finite(low) || !finite(close)) continue;
        out.push({ date: tradeDate(time, futures), open, high, low, close, volume: finite(volume) ? volume : null });
    }
    return out;
}

interface Pending { cs: string; futures: boolean; bars: DayBar[]; exchange: string | null; done: (answer: BarsAnswer | null) => void }

/** Opens one websocket for the bars; TvRateLimitError when TradingView refuses the page (429, 403) or the websocket. */
export async function openBarsReader(session: TvSession | null): Promise<BarsReader> {
    let token = ANONYMOUS_TOKEN;
    let pro = false;
    if (session) {
        const auth = await fetchAuthToken(session);
        if (auth.status === 429 || auth.status === 403) throw new TvRateLimitError(`tradingview.com answered ${auth.status}`);
        if (auth.status >= 400) throw new Error(`tradingview.com answered ${auth.status}`);
        if (!auth.token || !auth.loggedIn) throw new Error('the TradingView session expired: log in to tradingview.com in Chrome, then run ./scripts/tv/session.ts');
        token = auth.token;
        pro = auth.isPro === true;
    }
    let pending: Pending | null = null;
    let problem = '';
    let failPending: (() => void) | null = null;
    const broken = (why: string) => {
        problem = problem || why;
        failPending?.();
    };
    const onMessage = ({ m, p }: TvMessage) => {
        if (m === 'critical_error' || m === 'protocol_error') return broken(`websocket ${m}`);
        const now = pending;
        if (!now || p[0] !== now.cs) return;
        if (m === 'symbol_resolved') {
            const exchange = (p[2] as { exchange?: unknown } | undefined)?.exchange;
            now.exchange = typeof exchange === 'string' ? exchange : null;
        } else if (m === 'timescale_update') {
            const rows = (p[1] as { s1?: { s?: unknown } } | undefined)?.s1?.s;
            now.bars = now.bars.concat(barsOf(rows, now.futures));
        } else if (m === 'series_completed') now.done({ bars: now.bars, exchange: now.exchange });
        else if (m.includes('error')) now.done(null);
    };
    const sock = new TvSocket({ session, pro, onMessage, onClose: (reason) => broken(`websocket ${reason}`) });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('websocket did not open')), WS_BATCH_TIMEOUT_MS); });
    try {
        await Promise.race([sock.opened, late]);
    } catch (e) {
        sock.close();
        throw new TvRateLimitError(`TradingView refused the websocket: ${(e as Error).message}`);
    } finally {
        clearTimeout(timer);
    }
    sock.send('set_auth_token', [token]);

    let nextAt = 0;
    const one = async (symbol: string, count: number): Promise<BarsAnswer | null> => {
        const wait = nextAt - Date.now();
        if (wait > 0) await sleep(wait);
        if (problem) throw new Error(problem);
        const cs = randomId('cs_');
        let timeout: ReturnType<typeof setTimeout> | undefined;
        try {
            return await new Promise<BarsAnswer | null>((resolve, reject) => {
                pending = { cs, futures: isFutures(symbol), bars: [], exchange: null, done: resolve };
                failPending = () => reject(new Error(problem));
                timeout = setTimeout(() => reject(new Error(`no bars of ${symbol} within ${SERIES_TIMEOUT_MS / 1000}s`)), SERIES_TIMEOUT_MS);
                sock.send('chart_create_session', [cs, '']);
                sock.send('switch_timezone', [cs, 'America/New_York']);
                sock.send('resolve_symbol', [cs, 'sym1', `=${JSON.stringify({ symbol, adjustment: 'splits' })}`]);
                sock.send('create_series', [cs, 's1', 's1', 'sym1', '1D', count, '']);
            });
        } finally {
            clearTimeout(timeout);
            pending = null;
            failPending = null;
            sock.send('chart_delete_session', [cs]);
            nextAt = Date.now() + SERIES_PAUSE_MS;
        }
    };
    let turn: Promise<unknown> = Promise.resolve();
    return {
        read(symbol, count) {
            const mine = turn.then(() => one(symbol, count));
            turn = mine.catch(() => undefined);
            return mine;
        },
        close: () => sock.close(),
    };
}
