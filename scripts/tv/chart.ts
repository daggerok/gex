/// <reference types="bun" />
/// <reference types="node" />
/**
 * Daily candles for the Chart tab through the local proxy: GET /api/tv/chart?symbol=SPY&range=1y (ES=F for a futures ticker),
 * the shape of api/charts/SPY.json. One websocket for all symbols, opened by the first request and closed CHART_IDLE_MS after
 * the last one. Kept in memory only. A session without a plan gets no full volume: those values are null, the app fills them
 * from the published file.
 */
import type { ChartFile } from '../options-data';
import { chartFileFromBars, openBarsReader, type BarsAnswer, type BarsReader } from './bars';
import { TV_ROOTS, TvRateLimitError } from './chain';
import { loadTvSession, type TvSession } from './env';
import { rateLimitPauseMs } from './futures';
import { underlyingCandidates } from './hybrid';

/** An answer serves this long: the open page asks once a minute while its chain streams. */
export const CHART_TTL_MS = 50_000;
export const CHART_IDLE_MS = 5 * 60_000;
const BARS_PER_YEAR = 262;

/** "1y" -> 1, "10y" -> 10, shorter ranges -> 1 (as the published file), anything unknown -> 1. */
export function yearsOf(range: string): number {
    const years = Number(/^(\d{1,2})y$/.exec(range)?.[1] ?? 1);
    return Math.min(20, Math.max(1, years));
}

/** The TradingView names to try for a chart file name: ES=F -> CME_MINI:ES1!, SPY -> the exchanges in turn. */
export function chartNames(symbol: string): string[] {
    const root = /^([A-Z0-9]+)=F$/.exec(symbol)?.[1];
    if (root) return TV_ROOTS[root] ? [TV_ROOTS[root].continuous] : [];
    return underlyingCandidates(symbol);
}

export interface ChartDeps {
    open?: (session: TvSession | null) => Promise<BarsReader>;
    session?: () => TvSession | null;
    /** the name the option stream of the ticker found, tried first */
    known?: (ticker: string) => string | null;
    now?: () => number;
}

export class TvCharts {
    private readonly open: (session: TvSession | null) => Promise<BarsReader>;
    private readonly session: () => TvSession | null;
    private readonly known: (ticker: string) => string | null;
    private readonly now: () => number;
    private reader: Promise<BarsReader> | null = null;
    private idle: ReturnType<typeof setTimeout> | null = null;
    private readonly names = new Map<string, string>();
    private readonly answers = new Map<string, { at: number; file: Promise<ChartFile> }>();
    private rateHits = 0;
    private pausedUntil = 0;

    constructor(deps: ChartDeps = {}) {
        this.open = deps.open ?? openBarsReader;
        this.session = deps.session ?? (() => loadTvSession());
        this.known = deps.known ?? (() => null);
        this.now = deps.now ?? Date.now;
    }

    /** The chart file of `symbol`; throws with a reason the app can show. */
    file(symbol: string, range: string): Promise<ChartFile> {
        const name = symbol.trim().toUpperCase().replace(/^[_^.]/, '');
        const years = yearsOf(range);
        const key = `${name}|${years}`;
        const hit = this.answers.get(key);
        if (hit && this.now() - hit.at < CHART_TTL_MS) return hit.file;
        const file = this.read(name, years);
        this.answers.set(key, { at: this.now(), file });
        file.catch(() => { if (this.answers.get(key)?.file === file) this.answers.delete(key); });
        return file;
    }

    private async read(name: string, years: number): Promise<ChartFile> {
        const known = this.names.get(name) ?? this.known(name);
        const names = known ? [known] : chartNames(name);
        if (!names.length) throw new Error(`not a ticker TradingView can chart: ${name}`);
        if (this.now() < this.pausedUntil) throw new Error('TradingView limited the requests, waiting');
        const session = this.session();
        if (!session) throw new Error('no TradingView session: log in to tradingview.com in Chrome');
        for (const tv of names) {
            const answer = await this.bars(session, tv, years * BARS_PER_YEAR);
            if (!answer?.bars.length) continue;
            this.names.set(name, tv);
            this.rateHits = 0;
            return chartFileFromBars(name, answer, null, new Date(this.now()), years);
        }
        throw new Error(`TradingView has no candles of ${name}`);
    }

    /** One read; a websocket that died since the last request is opened again once. */
    private async bars(session: TvSession, tv: string, count: number): Promise<BarsAnswer | null> {
        for (let attempt = 1; ; attempt++) {
            const reused = this.reader !== null;
            const reader = this.reader ?? this.open(session);
            this.reader = reader;
            this.keepOpen();
            try {
                return await (await reader).read(tv, count);
            } catch (e) {
                if (this.reader === reader) this.reader = null;
                void reader.then((r) => r.close(), () => undefined);
                if (e instanceof TvRateLimitError) {
                    this.rateHits++;
                    this.pausedUntil = this.now() + rateLimitPauseMs(this.rateHits);
                    throw e;
                }
                if (!reused || attempt > 1) throw e;
            }
        }
    }

    private keepOpen(): void {
        if (this.idle) clearTimeout(this.idle);
        this.idle = setTimeout(() => this.stop(), CHART_IDLE_MS);
    }

    stop(): void {
        if (this.idle) clearTimeout(this.idle);
        this.idle = null;
        void this.reader?.then((r) => r.close(), () => undefined);
        this.reader = null;
    }
}
