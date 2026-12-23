/// <reference types="bun" />
/// <reference types="node" />
import { describe, expect, test } from 'bun:test';
import { ohlcKey, ohlcStateFor, sameSeries } from './use-ohlc';
import type { OhlcBar } from './types';

const bars: OhlcBar[] = [{ time: 0, open: 1, high: 2, low: 0.5, close: 1.5, volume: null }];
const oneYear = ohlcKey('QQQ', '1y', '', null);
const tenYears = ohlcKey('QQQ', '10y', '', null);

describe('the candles state the views read', () => {
    test('the key and what counts as the same series (only the range differs)', () => {
        expect(oneYear).toBe('QQQ|1y||');
        expect(sameSeries(oneYear, tenYears)).toBe(true);
        expect(sameSeries(oneYear, ohlcKey('SPY', '1y', '', null))).toBe(false);
        expect(sameSeries(oneYear, ohlcKey('QQQ', '1y', 'http://localhost:8787', null))).toBe(false);
        expect(sameSeries(oneYear, ohlcKey('QQQ', '1y', '', '2026-11-20'))).toBe(false);
    });

    test('the fetched candles of this request', () => {
        expect(ohlcStateFor({ key: oneYear, status: 'ok', bars }, oneYear, null)).toEqual({ key: oneYear, status: 'ok', bars, error: null });
    });

    test('a new range keeps the previous candles while it loads; a new symbol starts empty', () => {
        const kept = ohlcStateFor({ key: tenYears, status: 'loading' }, tenYears, { key: oneYear, bars });
        expect(kept.status).toBe('loading');
        expect(kept.bars).toBe(bars);
        const spy = ohlcKey('SPY', '1y', '', null);
        expect(ohlcStateFor({ key: spy, status: 'loading' }, spy, { key: oneYear, bars }).bars).toBeNull();
        // an old fetch result of another key is never shown as this one
        expect(ohlcStateFor({ key: oneYear, status: 'ok', bars }, spy, null)).toEqual({ key: spy, status: 'loading', bars: null, error: null });
    });

    test('an error leaves no candles (the OPEX level is then simply absent); no symbol is idle', () => {
        const err = new Error('down');
        expect(ohlcStateFor({ key: oneYear, status: 'error', error: err }, oneYear, { key: oneYear, bars })).toEqual({ key: oneYear, status: 'error', bars: null, error: err });
        expect(ohlcStateFor({ key: '', status: 'loading' }, ohlcKey('', '1y', '', null), null).status).toBe('idle');
    });
});
