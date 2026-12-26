/// <reference types="node" />
/// <reference types="bun" />
// The candles of the local proxy (chart.ts): names, ranges, one shared reader, its restart and the pause. No network.
import { describe, expect, test } from 'bun:test';
import type { BarsAnswer, BarsReader } from './bars';
import { TvRateLimitError } from './chain';
import { chartNames, CHART_TTL_MS, TvCharts, yearsOf } from './chart';

const answer: BarsAnswer = { exchange: 'NYSE Arca', bars: [{ date: '2026-12-22', open: 1, high: 2, low: 0.5, close: 1.5, volume: 7 }] };
const session = () => ({ sessionid: 'demo', sessionidSign: null });

function setup(read: (symbol: string, count: number) => Promise<BarsAnswer | null>, known?: (t: string) => string | null) {
    const clock = { now: Date.parse('2026-12-22T20:00:00Z') };
    const seen: string[] = [];
    let opened = 0;
    const charts = new TvCharts({
        session, known, now: () => clock.now,
        open: async (): Promise<BarsReader> => { opened++; return { read: (s, n) => { seen.push(`${s} ${n}`); return read(s, n); }, close: () => undefined }; },
    });
    return { charts, seen, clock, opened: () => opened };
}

describe('candles through the proxy', () => {
    test('names and ranges', () => {
        expect(chartNames('ES=F')).toEqual(['CME_MINI:ES1!']);
        expect(chartNames('ZZ=F')).toEqual([]);
        expect(chartNames('SPX')).toEqual(['SP:SPX']);
        expect(['1y', '10y', '6mo', 'junk'].map(yearsOf)).toEqual([1, 10, 1, 1]);
    });

    test('exchanges in turn, the found name is remembered; an answer is reused, then read again on the same websocket', async () => {
        const t = setup(async (s) => (s === 'AMEX:SPY' ? answer : null));
        const file = await t.charts.file('SPY', '1y');
        expect([file.symbol, file.close, file.volume]).toEqual(['SPY', [1.5], [7]]);
        await t.charts.file('^SPY', '1y');
        expect(t.seen.length).toBe(3);
        t.clock.now += CHART_TTL_MS;
        await t.charts.file('SPY', '1y');
        expect(t.seen.slice(3)).toEqual(['AMEX:SPY 262']);
        expect(t.opened()).toBe(1);
        t.charts.stop();
    });

    test('the name of the option stream goes first', async () => {
        const t = setup(async () => answer, () => 'AMEX:SPY');
        await t.charts.file('SPY', '10y');
        expect(t.seen).toEqual(['AMEX:SPY 2620']);
        t.charts.stop();
    });

    test('a dead websocket is opened again once; a failure is not kept', async () => {
        let n = 0;
        const t = setup(async () => { if (++n === 2) throw new Error('websocket closed'); return answer; }, () => 'AMEX:SPY');
        await t.charts.file('SPY', '1y');
        t.clock.now += CHART_TTL_MS;
        await t.charts.file('SPY', '1y');
        expect([n, t.opened()]).toEqual([3, 2]);
        t.charts.stop();

        const bad = setup(async () => { throw new Error('websocket closed'); }, () => 'AMEX:SPY');
        await expect(bad.charts.file('SPY', '1y')).rejects.toThrow('websocket closed');
        await expect(bad.charts.file('SPY', '1y')).rejects.toThrow('websocket closed');
        expect(bad.opened()).toBe(2);
        bad.charts.stop();
    });

    test('a rate limit pauses every request; no session says so', async () => {
        const t = setup(async () => { throw new TvRateLimitError('429'); }, () => 'AMEX:SPY');
        await expect(t.charts.file('SPY', '1y')).rejects.toThrow('429');
        await expect(t.charts.file('QQQ', '1y')).rejects.toThrow('waiting');
        expect(t.seen.length).toBe(1);
        t.charts.stop();
        await expect(new TvCharts({ session: () => null }).file('SPY', '1y')).rejects.toThrow('no TradingView session');
    });
});
