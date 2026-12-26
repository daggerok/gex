/// <reference types="bun" />
/// <reference types="node" />
// The TradingView stream over the published file (live-merge.ts, futures-live.ts applyHybridChain and applyCacheFile).
import { beforeEach, describe, expect, test } from 'bun:test';
import { applyCacheFile, applyHybridChain } from './futures-live';
import { contractKey, mergeLiveOverFile } from './live-merge';
import { getBulk, putBulk } from './providers/loader';
import { bulkCache } from './settings-store';
import type { ChainResult, OptionQuote } from './types';

const q = (symbol: string, expiration: string, strike: number, extra: Partial<OptionQuote> = {}): OptionQuote => ({
    symbol, expiration, side: 'call', strike, bid: 1, ask: 1.2, mid: 1.1, last: 1.1, volume: 10, openInterest: 100,
    iv: 0.2, delta: 0.5, gamma: 0.01, theta: -0.1, vega: 0.1, rho: 0.1, ...extra,
} as OptionQuote);

const file: ChainResult = {
    symbol: 'SPY', underlyingPrice: 690, expirations: ['2099-01-04', '2099-06-18'], updated: '2098-12-24T16:10:00-05:00', dataDate: '2098-12-24',
    quotes: [q('SPY990104C00690000', '2099-01-04', 690), q('SPY990104C00500000', '2099-01-04', 500), q('SPY990618C00690000', '2099-06-18', 690)],
};
const live = (extra: Partial<OptionQuote> = {}): ChainResult => ({
    symbol: 'SPY', underlyingPrice: 700, expirations: ['2099-01-04', '2099-01-05'], updated: '2098-12-26T10:00:00-05:00', dataDate: '2098-12-24',
    quotes: [q('SPY990104C690.0', '2099-01-04', 690, { bid: 5, openInterest: 300, oiDate: '2098-12-24', ...extra }), q('SPY990105C690.0', '2099-01-05', 690)],
});
const at = (chain: ChainResult, expiration: string, strike: number) => chain.quotes.filter((x) => x.expiration === expiration && x.strike === strike);

describe('the stream over the published file', () => {
    test('the same contract under both spellings; two roots of one date stay apart', () => {
        expect(contractKey(q('SPXW261218C07000000', '2026-12-18', 7000))).toBe(contractKey(q('SPXW261218C7000.0', '2026-12-18', 7000)));
        expect(contractKey(q('SPX261218C07000000', '2026-12-18', 7000))).not.toBe(contractKey(q('SPXW261218C7000.0', '2026-12-18', 7000)));
    });

    test('the stream wins inside its window, dates and strikes outside it stay from the file', () => {
        const m = mergeLiveOverFile(file, live());
        expect(m.expirations).toEqual(['2099-01-04', '2099-01-05', '2099-06-18']);
        expect(m.quotes.length).toBe(4);
        expect(at(m, '2099-01-04', 690).map((x) => [x.bid, x.openInterest])).toEqual([[5, 300]]);
        expect(at(m, '2099-01-04', 500)[0]!.symbol).toBe('SPY990104C00500000');
        expect(at(m, '2099-06-18', 690).length).toBe(1);
        expect([m.underlyingPrice, m.updated, m.fileUpdated]).toEqual([700, '2098-12-26T10:00:00-05:00', '2098-12-24T16:10:00-05:00']);
    });

    test('open interest from before the day of the file, or none, is the file\'s; without one in the file the old value stays', () => {
        const oi = (extra: Partial<OptionQuote>, f: ChainResult = file) => at(mergeLiveOverFile(f, live(extra)), '2099-01-04', 690)[0]!;
        expect(oi({ oiDate: '2098-12-20', oiStale: true })).toMatchObject({ openInterest: 100, bid: 5 });
        expect(oi({ oiDate: '2098-12-20', oiStale: true }).oiStale).toBeUndefined();
        expect(oi({ openInterest: null, oiDate: undefined }).openInterest).toBe(100);
        const none: ChainResult = { ...file, quotes: file.quotes.map((x) => ({ ...x, openInterest: null })) };
        expect(oi({ oiDate: '2098-12-20' }, none)).toMatchObject({ openInterest: 300, oiDate: '2098-12-20' });
    });

    test('a file written on a holiday carries the holiday: open interest of the session before it is current', () => {
        const oi = (dataDate: string, oiDate: string) => at(mergeLiveOverFile({ ...file, dataDate }, live({ oiDate })), '2099-01-04', 690)[0]!.openInterest;
        expect(oi('2026-12-25', '2026-12-24')).toBe(300); // Christmas, a Friday
        expect(oi('2026-12-25', '2026-12-23')).toBe(100);
        expect(oi('2026-12-28', '2026-12-24')).toBe(100); // a normal Monday
    });
});

describe('updates in memory', () => {
    beforeEach(() => bulkCache.clear());

    test('a second update replaces the first one, a newer file goes under the stream', async () => {
        await putBulk('static', file, false, false);
        await applyHybridChain(live(), false, 'static');
        const second = live({ bid: 7 });
        second.quotes = second.quotes.slice(0, 1); // the other contract left the stream
        const meta = await applyHybridChain(second, false, 'static');
        let shown = (await getBulk('static', 'SPY'))!;
        expect(at(shown, '2099-01-04', 690)[0]!.bid).toBe(7);
        expect(at(shown, '2099-01-05', 690)).toEqual([]);
        expect(meta.fileUpdated).toBe(file.updated);

        const newer: ChainResult = { ...file, updated: '2098-12-26T09:00:00-05:00', quotes: file.quotes.map((x) => ({ ...x, bid: 9 })) };
        expect((await applyCacheFile(newer, false)).fileUpdated).toBe('2098-12-26T09:00:00-05:00');
        shown = (await getBulk('static', 'SPY'))!;
        expect(at(shown, '2099-01-04', 690)[0]!.bid).toBe(7);
        expect(at(shown, '2099-06-18', 690)[0]!.bid).toBe(9);
    });

    test('a ticker without a file is the stream alone', async () => {
        await putBulk('tv', live(), false);
        const meta = await applyHybridChain(live({ bid: 8 }), false, 'tv');
        expect(meta.expirations).toEqual(['2099-01-04', '2099-01-05']);
        expect(meta.fileUpdated).toBeNull();
    });
});
