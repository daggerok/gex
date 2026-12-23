/// <reference types="bun" />
import { afterEach, describe, expect, test } from 'bun:test';
import { buildChartFile } from '../scripts/options-data';
import { fetchCachedOhlc, parseYahooChart } from './providers/chart';

type Row = [stamp: number, open: number, high: number, low: number, close: number | null, volume: number];

const NY = (iso: string): number => Date.parse(iso) / 1000;
const body = (symbol: string, rows: Row[], meta: Record<string, unknown> = {}) => ({
    chart: {
        result: [{
            meta: { symbol, gmtoffset: -18000, ...meta },
            timestamp: rows.map((r) => r[0]),
            indicators: { quote: [{ open: rows.map((r) => r[1]), high: rows.map((r) => r[2]), low: rows.map((r) => r[3]), close: rows.map((r) => r[4]), volume: rows.map((r) => r[5]) }] },
        }],
        error: null,
    },
});
const days = (b: unknown, interval?: string) => parseYahooChart(b, interval).map((x) => `${new Date(x.time * 1000).toISOString().slice(0, 10)} ${x.close}`);
const row = (iso: string, close: number | null): Row => [NY(iso), 100, 110, 90, close, 1];

// The last three rows of the real answers of GET /v8/finance/chart/<symbol>?range=6mo&interval=1d, 2026-12-22 23:12 New York.
const REAL: Record<string, Row[]> = {
    'ES=F': [
        [1797829200, 7380, 7434.5, 7354.5, 7414.75, 1445956],
        [1797915600, 7416, 7431.25, 7344.25, 7383.5, 1445956],
        [1797999140, 7391, 7398.75, 7353.75, 7367.75, 43708],
    ],
    'NQ=F': [
        [1797829200, 28126, 28342.25, 27972.5, 28177.5, 509069],
        [1797915600, 28165.5, 28278, 27577.75, 27814.5, 509069],
        [1797999139, 27880.5, 27936.25, 27585.5, 27682, 51685],
    ],
    'YM=F': [
        [1797829200, 50071, 50334, 49897, 50207, 59393],
        [1797915600, 50214, 50394, 49986, 50174, 59393],
        [1797999120, 50207, 50243, 50117, 50163, 3439],
    ],
    'RTY=F': [
        [1797829200, 2711.5, 2723.60009765625, 2698.5, 2717.10009765625, 156320],
        [1797915600, 2719.60009765625, 2723.300048828125, 2688.39990234375, 2696.800048828125, 156320],
        [1797999142, 2701, 2702.800048828125, 2692, 2693.800048828125, 3530],
    ],
};

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

describe('the evening session of a future is the candle of the next trade date', () => {
    for (const [symbol, rows] of Object.entries(REAL)) {
        const want = [`2026-12-21 ${rows[0][4]}`, `2026-12-22 ${rows[1][4]}`, `2026-12-23 ${rows[2][4]}`];
        test(`${symbol}: live answer`, () => expect(days(body(symbol, rows))).toEqual(want));
        test(`${symbol}: cached file that holds both rows of 12-22`, async () => {
            const file = buildChartFile(symbol, 'u', body(symbol, rows))!;
            expect(file.timestamp).toEqual(rows.map((r) => r[0]));
            globalThis.fetch = (async () => Response.json(file)) as unknown as typeof fetch;
            const bars = await fetchCachedOhlc(`/${symbol.slice(0, -2)}`);
            expect(bars.map((b) => new Date(b.time * 1000).toISOString().slice(0, 10))).toEqual(['2026-12-21', '2026-12-22', '2026-12-23']);
            expect(bars.map((b) => b.close)).toEqual(file.close);
        });
    }

    test('Friday evening goes to Monday, before a holiday Monday to Tuesday', () => {
        expect(days(body('ES=F', [row('2026-12-18T00:00:00-05:00', 1), row('2026-12-18T18:30:00-05:00', 2)]))).toEqual(['2026-12-18 1', '2026-12-21 2']);
        expect(days(body('ES=F', [row('2026-09-04T00:00:00-04:00', 1), row('2026-09-04T18:30:00-04:00', 2)]))).toEqual(['2026-09-04 1', '2026-09-08 2']);
    });

    test('the evening before a holiday goes past it (Christmas on a Friday, Thanksgiving on a Thursday)', () => {
        expect(days(body('ES=F', [row('2026-12-24T00:00:00-05:00', 1), row('2026-12-24T18:30:00-05:00', 2)]))).toEqual(['2026-12-24 1', '2026-12-28 2']);
        expect(days(body('ES=F', [row('2026-11-25T00:00:00-05:00', 1), row('2026-11-25T18:30:00-05:00', 2), row('2026-11-26T11:00:00-05:00', 3)]))).toEqual(['2026-11-25 1', '2026-11-27 3']);
    });

    test('Sunday evening is Monday, however Yahoo stamps it on Sunday', () => {
        for (const stamp of ['2026-12-20T00:00:00-05:00', '2026-12-20T19:00:00-05:00', '2026-12-21T00:00:00-05:00']) {
            expect(days(body('ES=F', [row('2026-12-18T00:00:00-05:00', 1), row(stamp, 2)]))).toEqual(['2026-12-18 1', '2026-12-21 2']);
        }
    });

    test('after midnight the running row is its own date, the day session before it stays', () => {
        expect(days(body('ES=F', [row('2026-12-22T00:00:00-05:00', 1), row('2026-12-23T02:00:00-05:00', 2)]))).toEqual(['2026-12-22 1', '2026-12-23 2']);
        expect(days(body('ES=F', [row('2026-12-22T00:00:00-05:00', 1), row('2026-12-22T23:59:00-05:00', 2)]))).toEqual(['2026-12-22 1', '2026-12-23 2']);
    });

    test('18:00 New York is the border', () => {
        expect(days(body('ES=F', [row('2026-12-22T17:59:59-05:00', 1), row('2026-12-22T18:00:00-05:00', 2)]))).toEqual(['2026-12-22 1', '2026-12-23 2']);
    });

    test("Yahoo's own row of the next date wins over the evening row, in any order", () => {
        const evening = row('2026-12-22T23:12:00-05:00', 2);
        const own = row('2026-12-23T00:00:00-05:00', 3);
        expect(days(body('ES=F', [evening, own]))).toEqual(['2026-12-23 3']);
        expect(days(body('ES=F', [own, evening]))).toEqual(['2026-12-23 3']);
    });

    test('a summer bar read in winter keeps its date (gmtoffset is the one of today, the stamp is midnight of the summer clock)', () => {
        expect(days(body('ES=F', [row('2026-07-06T00:00:00-04:00', 1), row('2026-07-07T00:00:00-04:00', 2)]))).toEqual(['2026-07-06 1', '2026-07-07 2']);
    });

    test('a week or a month of a future keeps the date it starts on', () => {
        expect(days(body('ES=F', [row('2026-11-01T00:00:00-05:00', 1)]), '1mo')).toEqual(['2026-11-01 1']);
    });
});

describe('a null close of a future', () => {
    const meta = { regularMarketPrice: 7367.75, regularMarketTime: NY('2026-12-22T23:12:20-05:00') };
    test('the evening row is closed at the price of the evening session, also when the price came after midnight', () => {
        const rows = [row('2026-12-22T00:00:00-05:00', 1), row('2026-12-22T23:12:20-05:00', null)];
        expect(days(body('ES=F', rows, meta))).toEqual(['2026-12-22 1', '2026-12-23 7367.75']);
        expect(days(body('ES=F', rows, { ...meta, regularMarketTime: NY('2026-12-23T00:10:00-05:00') }))).toEqual(['2026-12-22 1', '2026-12-23 7367.75']);
    });

    test('the day session is never closed at a price of the evening session', () => {
        const b = body('ES=F', [row('2026-12-21T00:00:00-05:00', 1), row('2026-12-22T00:00:00-05:00', null)], meta);
        expect(days(b)).toEqual(['2026-12-21 1']);
        expect(buildChartFile('ES=F', 'u', b)!.close).toEqual([1]);
    });
});

describe('stocks and indices keep the exchange-local date', () => {
    test('two rows on one date stay one bar, the later one', () => {
        for (const symbol of ['SPY', '^SPX', 'ES']) {
            expect(days(body(symbol, [row('2026-12-22T09:30:00-05:00', 1), row('2026-12-22T18:30:00-05:00', 2)]))).toEqual(['2026-12-22 2']);
        }
    });
});
