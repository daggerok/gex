/// <reference types="node" />
/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { chainSections, contractRoot } from './chain-sections';
import type { OptionQuote } from './types';

const quote = (root: string, expiration: string, side: 'call' | 'put', strike: number, openInterest: number): OptionQuote => ({
    symbol: `${root}${expiration.slice(2).replace(/-/g, '')}${side === 'call' ? 'C' : 'P'}${String(strike * 1000).padStart(8, '0')}`,
    expiration, side, strike, openInterest, bid: 1, ask: 2, mid: 1.5, last: 1, volume: 1, iv: 0.2,
} as OptionQuote);

describe('contractRoot', () => {
    test('reads the root of OCC and TradingView futures symbols', () => {
        expect(contractRoot('SPX270115C07000000')).toBe('SPX');
        expect(contractRoot('SPXW270115P07000000')).toBe('SPXW');
        expect(contractRoot('AAPL1270115C00110000')).toBe('AAPL1');
        expect(contractRoot('E4D261224C7130')).toBe('E4D');
        expect(contractRoot('unknown')).toBe('');
    });
});

describe('chainSections', () => {
    const D = '2027-01-15';

    test('a date with two contracts per strike and side gets one section per root, nothing is lost', () => {
        const quotes = [
            quote('SPXW', D, 'call', 7000, 11), quote('SPX', D, 'call', 7000, 22),
            quote('SPXW', D, 'put', 7000, 33), quote('SPX', D, 'put', 7000, 44),
            quote('SPXW', D, 'call', 7005, 55),
        ];
        const s = chainSections({ [D]: quotes });
        expect(s.map((x) => [x.id, x.expiration, x.root, x.strikes])).toEqual([
            [`${D} SPX`, D, 'SPX', [7000]],
            [`${D} SPXW`, D, 'SPXW', [7000, 7005]],
        ]);
        expect(s[0].calls.get(7000)?.openInterest).toBe(22);
        expect(s[0].puts.get(7000)?.openInterest).toBe(44);
        expect(s[1].calls.get(7000)?.openInterest).toBe(11);
        expect(s.reduce((n, x) => n + x.calls.size + x.puts.size, 0)).toBe(quotes.length);
    });

    test('a date with one root is one section named by the date, strikes ascending', () => {
        const s = chainSections({ [D]: [quote('AAPL', D, 'put', 200, 1), quote('AAPL', D, 'call', 200, 2), quote('AAPL', D, 'call', 190, 3)] });
        expect(s.map((x) => [x.id, x.root, x.strikes])).toEqual([[D, null, [190, 200]]]);
    });

    test('roots that do not overlap stay together, dates are sorted, an empty date keeps its section', () => {
        const s = chainSections({ [D]: [quote('SPX', D, 'call', 7000, 1), quote('SPXW', D, 'call', 7005, 1)], '2026-12-31': [] });
        expect(s.map((x) => [x.id, x.strikes])).toEqual([['2026-12-31', []], [D, [7000, 7005]]]);
    });
});
