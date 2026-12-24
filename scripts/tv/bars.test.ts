/// <reference types="node" />
/// <reference types="bun" />
// The daily candles from TradingView (bars.ts): trade dates, the chart file, and the reader against the fake websocket.
import { describe, expect, test } from 'bun:test';
import type { ChartFile } from '../options-data';
import { chartFileFromBars, openBarsReader, tradeDate, type DayBar } from './bars';
import { startFakeTv } from './fake-tv';
import { TV_HTTP } from './ws';

const day = (iso: string) => Date.parse(iso) / 1000;
const bar = (date: string, close: number, volume: number | null = 5): DayBar => ({ date, open: 1, high: 2, low: 0.5, close, volume });
const NOW = new Date('2026-12-22T20:00:00Z');

describe('bars', () => {
    test('the trade date is the New York day, for futures of the time plus 7 hours', () => {
        expect(tradeDate(day('2026-12-22T14:30Z'), false)).toBe('2026-12-22');
        expect(tradeDate(day('2026-12-22T23:00Z'), true)).toBe('2026-12-23');
        expect(tradeDate(day('2026-12-20T23:00Z'), true)).toBe('2026-12-21');
    });

    test('the chart file: one year, 4 decimals, stamped at 09:30 New York', () => {
        const bars = [bar('2025-12-19', 1), bar('2026-07-01', 100), bar('2026-12-22', 101.123456)];
        const file = chartFileFromBars('SPY', { bars, exchange: 'NYSE Arca' }, null, NOW);
        expect(file.close).toEqual([100, 101.1235]);
        expect(file.timestamp).toEqual([day('2026-07-01T13:30Z'), day('2026-12-22T14:30Z')]);
        expect(file).toMatchObject({ symbol: 'SPY', gmtoffset: -18000, volume: [5, 5] });
    });

    test('a known date keeps its volume; the partial exchange gives none for a new date', () => {
        const previous = { timestamp: [day('2026-12-21T14:30Z')], volume: [999] } as ChartFile;
        const answer = { bars: [bar('2026-12-21', 1), bar('2026-12-22', 2)], exchange: 'Cboe One' };
        expect(chartFileFromBars('SPY', answer, previous, NOW).volume).toEqual([999, null]);
    });

    test('the last day takes the volume of this round, the days before keep theirs', () => {
        const previous = { timestamp: [day('2026-12-21T14:30Z'), day('2026-12-22T14:30Z')], volume: [999, 100] } as ChartFile;
        const bars = [bar('2026-12-21', 1, 5), bar('2026-12-22', 2, 700)];
        expect(chartFileFromBars('SPY', { bars, exchange: 'NYSE Arca' }, previous, NOW).volume).toEqual([999, 700]);
        // no full market value in this round: the stored one stays
        expect(chartFileFromBars('SPY', { bars, exchange: 'Cboe One' }, previous, NOW).volume).toEqual([999, 100]);
        expect(chartFileFromBars('SPY', { bars: [bars[0]!, bar('2026-12-22', 2, null)], exchange: 'NYSE Arca' }, previous, NOW).volume).toEqual([999, 100]);
    });

    test('the last day of the previous file was still trading: it takes the volume of this round once a newer day exists', () => {
        const previous = { timestamp: [day('2026-12-21T14:30Z'), day('2026-12-22T14:30Z')], volume: [999, 100] } as ChartFile;
        const bars = [bar('2026-12-21', 1, 5), bar('2026-12-22', 2, 700), bar('2026-12-23', 3, 40)];
        expect(chartFileFromBars('SPY', { bars, exchange: 'NYSE Arca' }, previous, NOW).volume).toEqual([999, 700, 40]);
        expect(chartFileFromBars('SPY', { bars, exchange: 'Cboe One' }, previous, NOW).volume).toEqual([999, 100, null]);
        expect(chartFileFromBars('SPY', { bars: [bars[0]!, bar('2026-12-22', 2, null), bars[2]!], exchange: 'NYSE Arca' }, previous, NOW).volume).toEqual([999, 100, 40]);
    });

    test('the reader answers the bars of a symbol and null for a refused one', async () => {
        const tv = startFakeTv({ SPY: { continuous: 'NASDAQ:SPY', front: 'SPY', forward: 100, strikeStep: 1, families: ['SPY'], dates: 1 } });
        const real = { ws: TV_HTTP.wsUrl, pro: TV_HTTP.proWsUrl };
        TV_HTTP.wsUrl = TV_HTTP.proWsUrl = tv.wsUrl;
        try {
            const reader = await openBarsReader(null);
            const answer = await reader.read('NASDAQ:SPY', 300);
            expect(answer?.exchange).toBe('NASDAQ');
            expect(answer?.bars.map((b) => b.close)).toEqual([1, 2]);
            expect(await reader.read('NYSE:NOPE', 300)).toBeNull();
            reader.close();
        } finally {
            TV_HTTP.wsUrl = real.ws;
            TV_HTTP.proWsUrl = real.pro;
            tv.close();
        }
    });
});
