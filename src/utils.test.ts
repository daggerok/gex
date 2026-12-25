/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import type { OptionQuote } from './types';
import { estimateSpot, suggestionOnEnter } from './utils';

// Enter in the ticker box (main.tsx onTickerKeyDown): a highlighted row of a list found for an older query must not win over
// the typed ticker (the flaky desk-atm e2e on slow CI: "SPY" + Enter loaded AAPB, the row under the resting mouse pointer).
describe('suggestionOnEnter', () => {
    const items = ['AAPB', 'SPY', 'SPYG'];
    test('the highlighted row of the list found for the typed text', () => {
        expect(suggestionOnEnter({ open: true, items, active: 2, listFor: 'SPY' }, 'SPY')).toBe('SPYG');
        expect(suggestionOnEnter({ open: true, items, active: 1, listFor: 'SPY' }, ' SPY ')).toBe('SPY');
    });
    test('a list of an older query (the debounced search has not answered yet): the typed ticker', () => {
        expect(suggestionOnEnter({ open: true, items, active: 0, listFor: '' }, 'SPY')).toBeNull();
        expect(suggestionOnEnter({ open: true, items, active: 0, listFor: null }, 'SPY')).toBeNull();
    });
    test('nothing highlighted, a closed list or a highlight past the end: the typed ticker', () => {
        expect(suggestionOnEnter({ open: true, items, active: -1, listFor: 'SPY' }, 'SPY')).toBeNull();
        expect(suggestionOnEnter({ open: false, items, active: 1, listFor: 'SPY' }, 'SPY')).toBeNull();
        expect(suggestionOnEnter({ open: true, items, active: 7, listFor: 'SPY' }, 'SPY')).toBeNull();
    });
});

describe('estimateSpot: only live quotes (review G-20)', () => {
    const leg = (side: 'call' | 'put', strike: number, bid: number | null, ask: number | null, last: number | null): OptionQuote =>
        ({ symbol: `${side}${strike}`, expiration: '2026-12-18', side, strike, bid, ask, mid: null, last } as OptionQuote);

    test('old last trades with no bid and ask give no spot', () => {
        const quotes = [leg('call', 5, 0, 0, 1.05), leg('put', 5, 0, 0, 0.2)];
        expect(estimateSpot(quotes, '2026-12-18')).toBeNull();
        expect(estimateSpot(quotes, '2026-12-18', true)).toBeCloseTo(5.85, 6); // the forward of VIX still may
    });

    test('a live pair wins over a closer pair of old trades', () => {
        const quotes = [leg('call', 5, null, null, 1), leg('put', 5, null, null, 1), leg('call', 2.5, 0.1, 0.2, 9), leg('put', 2.5, 0.3, 0.4, 9)];
        expect(estimateSpot(quotes, '2026-12-18')).toBeCloseTo(2.3, 6);
    });
});
