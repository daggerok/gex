/// <reference types="bun" />
/// <reference types="node" />
import { describe, expect, test } from 'bun:test';
import { levelTableRows, type LevelInput } from './level-rows';
import type { GexPoint } from './types';

const pt = (strike: number, over: Partial<GexPoint> = {}): GexPoint => ({
    strike, callGex: 1, putGex: -1, netGex: 0, absGamma: 2, callOi: 10, putOi: 20, callVolume: 4, putVolume: 2, ...over,
});
const profile = [pt(100), pt(105, { netGex: 5 }), pt(110, { callOi: 0 })];

describe('levelTableRows', () => {
    test('highest price first, levels without a price last in their own order, optional ones without a price dropped', () => {
        const levels: Array<LevelInput> = [
            { key: 'a', label: 'A', value: 100 },
            { key: 'b', label: 'B', value: null },
            { key: 'c', label: 'C', value: null, optional: true },
            { key: 'd', label: 'D', value: 110 },
            { key: 'e', label: 'E', value: null },
            { key: 's', id: 's:+1', label: 'S', value: 105, optional: true },
        ];
        expect(levelTableRows(levels, profile).map((r) => r.rowKey)).toEqual(['d', 's:+1', 'a', 'b', 'e']);
    });

    test('each row carries the profile row of its strike, the nearest one flagged as not exact', () => {
        const rows = levelTableRows([
            { key: 'flip', label: 'Gamma Flip', value: 104.2 },
            { key: 'max', label: 'Max', value: 105 },
            { key: 'top', label: 'Top', value: 110 },
        ], profile);
        const flip = rows.find((r) => r.key === 'flip')!;
        expect([flip.point?.strike, flip.exact]).toEqual([105, false]);
        const max = rows.find((r) => r.key === 'max')!;
        expect([max.point?.netGex, max.exact]).toEqual([5, true]);
        // the put/call ratio of that strike, null without calls
        expect(max.pc).toEqual({ byOi: 2, byVolume: 0.5 });
        expect(rows.find((r) => r.key === 'top')!.pc?.byOi).toBeNull();
    });

    test('no price or no profile: no point, the row stays', () => {
        const rows = levelTableRows([{ key: 'a', label: 'A', value: null }, { key: 'b', label: 'B', value: 3, suffix: '(est.)', tip: 't' }], []);
        expect(rows.map((r) => [r.rowKey, r.point, r.exact, r.pc, r.suffix ?? null])).toEqual([['b', null, true, null, '(est.)'], ['a', null, true, null, null]]);
    });
});
