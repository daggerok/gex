import { describe, expect, test } from 'bun:test';
import { fitRows, sameRange, spotViewWindow } from './spot-view';

describe('spotViewWindow', () => {
    test('is centered on the spot, 2.3% each side', () => {
        const w = spotViewWindow([6000, 8000], 6893.46);
        expect(w).not.toBeNull();
        const [lo, hi] = w!;
        expect((lo + hi) / 2).toBeCloseTo(6893.46, 6);
        expect(hi - lo).toBeCloseTo(6893.46 * 0.046, 6);
        expect(lo).toBeCloseTo(6735, -1);
        expect(hi).toBeCloseTo(7052, -1);
    });
    test('keeps its width and moves inside the data near an edge', () => {
        const w = spotViewWindow([690, 760], 700)!;
        expect(w[0]).toBe(690);
        expect(w[1] - w[0]).toBeCloseTo(700 * 0.046, 6);
    });
    test('null without a spot or when the window covers all data', () => {
        expect(spotViewWindow([6000, 8000], null)).toBeNull();
        expect(spotViewWindow([6000, 8000], NaN)).toBeNull();
        expect(spotViewWindow([690, 710], 700)).toBeNull();
    });
});

describe('sameRange', () => {
    test('null equals null only, ranges by value', () => {
        expect(sameRange(null, null)).toBe(true);
        expect(sameRange(null, [1, 2])).toBe(false);
        expect(sameRange([1, 2], [1, 2.0000000001])).toBe(true);
        expect(sameRange([1, 2], [1, 2.1])).toBe(false);
    });
});

describe('fitRows', () => {
    const rows = [100, 110, 120, 130, 140].map((strike) => ({ strike }));
    const view: [number, number] = [110, 130];
    test('at the view width only the rows inside it', () => {
        expect(fitRows(rows, [100, 140], view, view).map((r) => r.strike)).toEqual([110, 120, 130]);
        expect(fitRows(rows, [100, 140], [115, 135], view).map((r) => r.strike)).toEqual([110, 120, 130]);
    });
    test('wider than the view, the full range or no view: all rows', () => {
        expect(fitRows(rows, [100, 140], null, view)).toHaveLength(5);
        expect(fitRows(rows, [100, 140], [105, 135], view)).toHaveLength(5);
        expect(fitRows(rows, [100, 140], view, null)).toHaveLength(5);
    });
    test('no row inside the view: all rows', () => {
        expect(fitRows(rows, [100, 140], [111, 112], [111, 112])).toHaveLength(5);
    });
});
