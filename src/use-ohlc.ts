/// <reference lib="esnext" />
import { useEffect, useRef, useState } from 'react';
import { cutBarsAfter } from './backtest/bars';
import { DEFAULT_CHART_INTERVAL, loadOhlc, type LiveCandles } from './providers/chart';
import type { OhlcBar } from './types';

// ============================================================================
// The daily candles of the loaded symbol, held at App level (moved out of ChartView, 2026-12-07): the Chart tab draws them
// and useGexLevels reads the OPEX days from them (src/opex.ts) for the GEX, Board and Chart tabs. The two fetch effects are
// the ones ChartView had: the main fetch keyed by symbol, load range, proxy and backtest day, and the refetch in place on a
// live update (refreshKey). A backtest cuts the candles at the archived day, so everything is read as of that day. While a
// new range of the same symbol loads (All = 10 years), the previous candles stay, so the lines drawn from them do not blink.
// ============================================================================

export type OhlcStatus = 'idle' | 'loading' | 'ok' | 'error';

/** What the views read: the status of the current request and the candles to show (the previous range's while loading). */
export interface OhlcState {
    /** the request the state belongs to (ohlcKey) */
    key: string;
    status: OhlcStatus;
    bars: OhlcBar[] | null;
    error: unknown;
}

type FetchState =
    | { key: string; status: 'loading' }
    | { key: string; status: 'ok'; bars: OhlcBar[] }
    | { key: string; status: 'error'; error: unknown };

/** The request key: symbol, load range, live source with its proxy base ('' = cache only) and backtest day. */
export const ohlcKey = (symbol: string, loadRange: string, proxyBase: string, asOfDate: string | null, live: LiveCandles = 'yahoo'): string =>
    `${symbol}|${loadRange}|${proxyBase ? `${live} ${proxyBase}` : ''}|${asOfDate ?? ''}`;

/** Two keys differ at most in the load range (the same symbol, source and day): the old candles may stand in. */
export function sameSeries(a: string, b: string): boolean {
    const pa = a.split('|');
    const pb = b.split('|');
    return pa.length === 4 && pb.length === 4 && pa[0] === pb[0] && pa[2] === pb[2] && pa[3] === pb[3];
}

/**
 * The state the views read for request `key` (pure, for tests): the fetched candles when they are for this key; while it
 * loads, the last candles fetched for the same series (another range) or none; no candles after an error.
 */
export function ohlcStateFor(fetched: FetchState, key: string, lastOk: { key: string; bars: OhlcBar[] } | null): OhlcState {
    if (!key.split('|')[0]) return { key, status: 'idle', bars: null, error: null };
    if (fetched.key === key && fetched.status === 'ok') return { key, status: 'ok', bars: fetched.bars, error: null };
    if (fetched.key === key && fetched.status === 'error') return { key, status: 'error', bars: null, error: fetched.error };
    return { key, status: 'loading', bars: lastOk && sameSeries(lastOk.key, key) ? lastOk.bars : null, error: null };
}

/**
 * The daily candles of `symbol`: from the proxy when `proxyBase` is given (live source), the cache file as the fallback or
 * the only source; a backtest day (`asOfDate`) prefers the cache and cuts the candles after that day. `refreshKey` bumps
 * fetch them again in place, the shown candles stay until the new ones arrive.
 */
export function useOhlc(symbol: string, loadRange: string, proxyBase: string, asOfDate: string | null, refreshKey: number, live: LiveCandles = 'yahoo'): OhlcState {
    const key = ohlcKey(symbol, loadRange, proxyBase, asOfDate, live);
    const [fetched, setFetched] = useState<FetchState>({ key: '', status: 'loading' });
    const lastOk = useRef<{ key: string; bars: OhlcBar[] } | null>(null);
    useEffect(() => {
        if (!symbol) return undefined;
        const ac = new AbortController();
        setFetched({ key, status: 'loading' });
        loadOhlc(symbol, { proxyBase, signal: ac.signal }, { range: loadRange, interval: DEFAULT_CHART_INTERVAL }, asOfDate !== null, live)
            .then((bars) => { if (!ac.signal.aborted) setFetched({ key, status: 'ok', bars: asOfDate ? cutBarsAfter(bars, asOfDate) : bars }); })
            .catch((e: unknown) => { if (!ac.signal.aborted) setFetched({ key, status: 'error', error: e }); });
        return () => ac.abort();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key]);
    // a live futures update: fetch the candles again and swap them in only when they arrive (the chart never blanks)
    useEffect(() => {
        if (!symbol || !refreshKey) return undefined;
        const ac = new AbortController();
        const k = key;
        loadOhlc(symbol, { proxyBase, signal: ac.signal }, { range: loadRange, interval: DEFAULT_CHART_INTERVAL }, asOfDate !== null, live)
            .then((fresh) => { if (!ac.signal.aborted) setFetched((s) => (s.key === k ? { key: k, status: 'ok', bars: asOfDate ? cutBarsAfter(fresh, asOfDate) : fresh } : s)); })
            .catch(() => { /* keep the candles shown */ });
        return () => ac.abort();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [refreshKey]);
    if (fetched.status === 'ok' && fetched.key === key) lastOk.current = { key, bars: fetched.bars };
    return ohlcStateFor(fetched, key, lastOk.current);
}
