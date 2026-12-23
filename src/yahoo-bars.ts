/// <reference lib="esnext" />
import { marketDate } from './backtest/snapshot';
import { futuresRoot } from './gex';
import { sessionOnOrAfter } from './opex';

/**
 * The rules for Yahoo v8 daily bars, read by the cache writer (scripts/options-data.ts buildChartFile) and by the app's live
 * parse (src/providers/chart.ts parseYahooChart).
 *
 * After the session Yahoo can answer today's bar with open, high, low and volume but a null close (seen live 2026-12-22 for
 * SPY, QQQ, AAPL and IWM with range=5d and 1y). The bar was then skipped as incomplete and the chart ended on the day before.
 * meta.regularMarketPrice is the regular session price of that day, so it stands in as the close: only for the last bar,
 * only on the day (dailyBarDay) of meta.regularMarketTime, only when the other three prices are there.
 *
 * Futures (ES=F and the like) trade from 18:00 New York on for the NEXT trade date. In the evening Yahoo answers two rows on
 * one calendar date (seen live 2026-12-22 23:12): the day session at 00:00 and the running evening session at the time of its
 * last trade. dailyBarDay puts every row on its CME trade date, so the evening session is the candle of the next session.
 */

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

const DAY = 86_400;
/** 18:00 New York, the start of the next trade date, is this many seconds before midnight. */
const EVENING_SESSION = 6 * 3_600;

/** The meta of a chart of the futures gex knows, by its Yahoo symbol (ES=F, MES=F, ...). */
const isFuture = (meta: any): boolean => {
    const symbol = String(meta?.symbol ?? '');
    return symbol.endsWith('=F') && futuresRoot(`/${symbol.slice(0, -2)}`) !== null;
};

/**
 * UTC midnight (seconds) of the day a daily bar stamped `ts` belongs to. Stocks and indices: the exchange-local date.
 * Futures: the trade date, i.e. the New York date, the next one from 18:00 on, moved over weekends and market holidays to the
 * next session. The New York clock and not meta.gmtoffset: Yahoo stamps futures bars at midnight of their own season while
 * gmtoffset is the one of today, so in winter every summer bar would fall on 23:00 of the day before.
 */
export function dailyBarDay(ts: number, meta: any): number {
    if (isFuture(meta)) return Date.parse(`${sessionOnOrAfter(marketDate(new Date((ts + EVENING_SESSION) * 1000)))}T00:00:00Z`) / 1000;
    return Math.floor((ts + (finite(meta?.gmtoffset) ? meta.gmtoffset : 0)) / DAY) * DAY;
}

export function dailyCloses(result: any): unknown[] {
    const quote = result?.indicators?.quote?.[0];
    const closes: unknown[] = quote?.close ?? [];
    const i = (result?.timestamp?.length ?? 0) - 1;
    const { regularMarketPrice: price, regularMarketTime: time } = result?.meta ?? {};
    if (i < 0 || finite(closes[i]) || !finite(price) || !finite(time)) return closes;
    if (![quote?.open?.[i], quote?.high?.[i], quote?.low?.[i]].every(finite)) return closes;
    if (dailyBarDay(result.timestamp[i], result.meta) !== dailyBarDay(time, result.meta)) return closes;
    const filled = [...closes];
    filled[i] = price;
    return filled;
}
