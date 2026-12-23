/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { buildChartFile } from '../scripts/options-data';
import { parseYahooChart } from './providers/chart';
import { dailyCloses } from './yahoo-bars';

// Trimmed from the real answer of GET /v8/finance/chart/SPY?range=1y&interval=1d, 2026-12-22 23:11 New York:
// the bar of 12-22 has open, high, low and volume, its close is null, meta carries the session price.
const body = () => ({
    chart: {
        result: [{
            meta: { gmtoffset: -18000, regularMarketPrice: 728.7, regularMarketTime: 1797973200 },
            timestamp: [1797863400, 1797949800],
            indicators: { quote: [{
                open: [731.34, 728.9], high: [733.45, 729.05], low: [728.35, 724.55],
                close: [731.48, null] as Array<number | null>, volume: [49968900, 41289498],
            }] },
        }],
        error: null,
    },
});

describe('a daily bar of today with a null close', () => {
    test('the cache file keeps it, closed at the session price', () => {
        const file = buildChartFile('SPY', 'u', body())!;
        expect(file.timestamp).toEqual([1797863400, 1797949800]);
        expect(file.close).toEqual([731.48, 728.7]);
    });

    test('the live parse of the app keeps it too', () => {
        const last = parseYahooChart(body()).at(-1)!;
        expect(new Date(last.time * 1000).toISOString().slice(0, 10)).toBe('2026-12-22');
        expect(last.close).toBe(728.7);
    });

    test('a price of another day is not used', () => {
        const b = body();
        b.chart.result[0].meta.regularMarketTime = 1797973200 + 86_400;
        expect(dailyCloses(b.chart.result[0])).toEqual([731.48, null]);
    });

    test('an earlier bar or a bar without open stays incomplete', () => {
        const earlier = body();
        earlier.chart.result[0].indicators.quote[0].close = [null, 728.7];
        expect(dailyCloses(earlier.chart.result[0])).toEqual([null, 728.7]);
        const noOpen = body();
        (noOpen.chart.result[0].indicators.quote[0].open as Array<number | null>)[1] = null;
        expect(dailyCloses(noOpen.chart.result[0])).toEqual([731.48, null]);
    });
});
