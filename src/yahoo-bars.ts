/**
 * One rule for Yahoo v8 daily bars, read by the cache writer (scripts/options-data.ts buildChartFile) and by the app's live
 * parse (src/providers/chart.ts parseYahooChart).
 *
 * After the session Yahoo can answer today's bar with open, high, low and volume but a null close (seen live 2026-12-22 for
 * SPY, QQQ, AAPL and IWM with range=5d and 1y). The bar was then skipped as incomplete and the chart ended on the day before.
 * meta.regularMarketPrice is the regular session price of that day, so it stands in as the close: only for the last bar,
 * only on the exchange-local day of meta.regularMarketTime, only when the other three prices are there.
 */

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function dailyCloses(result: any): unknown[] {
    const quote = result?.indicators?.quote?.[0];
    const closes: unknown[] = quote?.close ?? [];
    const i = (result?.timestamp?.length ?? 0) - 1;
    const { regularMarketPrice: price, regularMarketTime: time, gmtoffset } = result?.meta ?? {};
    if (i < 0 || finite(closes[i]) || !finite(price) || !finite(time)) return closes;
    if (![quote?.open?.[i], quote?.high?.[i], quote?.low?.[i]].every(finite)) return closes;
    const dayOf = (t: number) => Math.floor((t + (finite(gmtoffset) ? gmtoffset : 0)) / 86_400);
    if (dayOf(result.timestamp[i]) !== dayOf(time)) return closes;
    const filled = [...closes];
    filled[i] = price;
    return filled;
}
