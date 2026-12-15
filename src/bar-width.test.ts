/// <reference types="bun" />
/// <reference types="node" />
import { describe, expect, test } from 'bun:test';
import { barRect, barWidthPx, strikeSteps, typicalStrikeStep } from './bar-width';

describe('typicalStrikeStep', () => {
    const cases: Array<[number[], number | null]> = [
        [[600, 601, 602, 603], 1],
        [[603, 604, 604.78, 605, 606, 607, 608, 609, 609.78, 610, 611], 1],
        [[604, 605, 605.22, 606, 607], 1],
        [[590, 594.78, 595, 599.78, 600, 601, 602, 603], 1],
        [[95, 99.78, 100, 104.78, 105], 5],
        [[99.78, 100, 101, 102], 1],
        [[80, 90, 100, 105, 110, 115, 120, 130], 5],
        [[10, 11, 12, 12.5, 13, 14], 0.5],
        [[40, 43.5, 45, 48.5, 50], 1.5],
        [[20, 23, 24, 27, 28, 31, 32], 1],
        [[70, 71, 79, 80], 9],
        [[0.1, 0.2, 0.3], 0.1],
        [[5, 7.5], 2.5],
        [[5], null],
        [[], null],
    ];
    for (const [strikes, expected] of cases) {
        test(`${JSON.stringify(strikes)} -> ${expected}`, () => {
            expect(typicalStrikeStep(strikes)).toBe(expected);
        });
    }
});

describe('barWidthPx', () => {
    test('0.9 of a strike step at the current zoom', () => {
        expect(barWidthPx(1, [605, 665], 1200) as number).toBeCloseTo(18, 9);
        expect(barWidthPx(1, [616, 668], 1200) as number).toBeCloseTo(20.769230769, 6);
        expect(barWidthPx(1, [605, 665], 1200, 0.15) as number).toBeCloseTo(17, 9);
    });
    test('never thinner than 1 px', () => {
        expect(barWidthPx(1, [0, 6000], 1200)).toBe(1);
    });
    test('null until the plot is measured or with no step', () => {
        expect(barWidthPx(5, [100, 200], 0)).toBe(null);
        expect(barWidthPx(0, [100, 200], 800)).toBe(null);
        expect(barWidthPx(1, [200, 200], 800)).toBe(null);
    });
    test('continuous: a tiny zoom change is a tiny width change', () => {
        const a = barWidthPx(1, [605, 665], 1200) as number;
        const b = barWidthPx(1, [605, 664.9], 1200) as number;
        expect(Math.abs(a - b)).toBeLessThan(0.05);
    });
});

describe('barRect', () => {
    test('centred on the place recharts gave', () => {
        expect(barRect(100, 3, 17)).toEqual({ x: 93, width: 17 });
        expect(barRect(100, 3, null)).toEqual({ x: 100, width: 3 });
    });
});

describe('strikeSteps', () => {
    const steps = (strikes: number[]) => Array.from(strikeSteps(strikes).entries());
    test('SPY 2026-12-16: 5 apart on the left, 1 apart on the right, the joint gets the smaller gap', () => {
        expect(steps([675, 680, 685, 688, 689, 690])).toEqual([[675, 5], [680, 5], [685, 3], [688, 1], [689, 1], [690, 1]]);
    });
    test('an adjusted strike (QQQ 604.78 beside 605) keeps the regular step for both of the pair', () => {
        expect(steps([603, 604, 604.78, 605, 606])).toEqual([[603, 1], [604, 1], [604.78, 1], [605, 1], [606, 1]]);
    });
    test('a sparse region next to a twin keeps its folded gap', () => {
        expect(steps([590, 594.78, 595, 600, 605])).toEqual([[590, 5], [594.78, 5], [595, 5], [600, 5], [605, 5]]);
    });
    test('duplicates are ignored, the ends have one neighbour', () => {
        expect(steps([10, 10, 12, 13])).toEqual([[10, 2], [12, 1], [13, 1]]);
    });
    test('no step with fewer than two strikes', () => {
        expect(steps([5])).toEqual([]);
        expect(steps([])).toEqual([]);
    });
    test('neighbouring bars never overlap: each fills 0.9 of a step that is at most the gap to either neighbour', () => {
        const strikes = [640, 645, 650, 685, 688, 689, 690, 695];
        const m = strikeSteps(strikes);
        for (let i = 1; i < strikes.length; i++) {
            const half = (m.get(strikes[i - 1])! + m.get(strikes[i])!) * 0.45;
            expect(half).toBeLessThanOrEqual(strikes[i] - strikes[i - 1] + 1e-9);
        }
    });
});
