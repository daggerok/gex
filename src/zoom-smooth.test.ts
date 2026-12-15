/// <reference types="bun" />
/// <reference types="node" />
import { describe, expect, test } from 'bun:test';
import type { ZoomRange } from './chart-zoom-store';
import { easeOutCubic, isWheelNotch, panByViewShare, sameRange, tweenProgress, tweenRange, wheelZoomFactor, zoomAround, zoomByFactor } from './zoom-smooth';

const base: ZoomRange = [0, 100];

const expectRange = (r: ZoomRange | null, expected: [number, number]) => {
    expect(r).not.toBe(null);
    const v = r as ZoomRange;
    expect(v[0]).toBeCloseTo(expected[0], 9);
    expect(v[1]).toBeCloseTo(expected[1], 9);
};

describe('wheelZoomFactor', () => {
    const cases: Array<[number, number, boolean, number]> = [
        [100, 0, false, 0.9330329915368074],
        [-100, 0, false, 1.0717734625362931],
        [10, 0, false, 0.9930924954370359],
        [-5, 0, true, 0.9659363289248456],
        [5, 0, true, 1.0352649238413776],
        [3, 1, false, 0.9012504626108302],
        [1, 2, false, 0.8408964152537145],
        [5000, 0, false, 0.8408964152537145],
        [-5000, 0, false, 1.189207115002721],
        [0, 0, false, 1],
    ];
    for (const [dy, mode, ctrl, expected] of cases) {
        test(`deltaY ${dy}, mode ${mode}, ctrl ${ctrl}`, () => {
            expect(wheelZoomFactor(dy, mode, ctrl)).toBeCloseTo(expected, 9);
        });
    }
});

describe('isWheelNotch', () => {
    test('a mouse wheel notch glides', () => {
        expect(isWheelNotch(100, 0, false)).toBe(true);
        expect(isWheelNotch(-120, 0, false)).toBe(true);
        expect(isWheelNotch(3, 1, false)).toBe(true);
    });
    test('a trackpad scroll or pinch applies directly', () => {
        expect(isWheelNotch(49, 0, false)).toBe(false);
        expect(isWheelNotch(4, 0, false)).toBe(false);
        expect(isWheelNotch(-8, 0, true)).toBe(false);
        expect(isWheelNotch(-100, 0, true)).toBe(false);
    });
});

describe('zoomByFactor', () => {
    test('a step is 20% of the view around the middle', () => {
        expectRange(zoomByFactor([40, 60], base, 0.8, 4, 0.5), [42, 58]);
        expectRange(zoomByFactor([40, 60], base, 1.25, 4, 0.5), [37.5, 62.5]);
    });
    test('the price under the cursor stays put', () => {
        const r = zoomByFactor([40, 60], base, 0.8, 4, 0.25) as ZoomRange;
        expectRange(r, [41, 57]);
        expect(r[0] + 0.25 * (r[1] - r[0])).toBeCloseTo(45, 9);
        expectRange(zoomByFactor([40, 60], base, 0.8, 4, 0), [40, 56]);
        expectRange(zoomByFactor([40, 60], base, 0.8, 4, 1), [44, 60]);
        expectRange(zoomByFactor([40, 60], base, 0.8, 4, 7), [44, 60]);
    });
    test('a share of the view whatever the full range', () => {
        expectRange(zoomByFactor([175, 225], [0, 400], 0.8, 4, 0.5), [180, 220]);
    });
    test('stops at the floor without a bounce', () => {
        expectRange(zoomByFactor([40, 45], base, 0.8, 4, 0.5), [40.5, 44.5]);
        const atFloor: ZoomRange = [40.5, 44.5];
        expect(zoomByFactor(atFloor, base, 0.8, 4, 0.5)).toBe(atFloor);
        const narrow: ZoomRange = [40, 42];
        expect(zoomByFactor(narrow, base, 0.8, 4, 0.5)).toBe(narrow);
        expectRange(zoomByFactor([40, 42], base, 1.25, 4, 0.5), [39.75, 42.25]);
    });
    test('zoom out slides inside the data and becomes the full view', () => {
        expectRange(zoomByFactor([1, 21], base, 1.25, 4, 0.5), [0, 25]);
        expect(zoomByFactor([10, 95], base, 1.25, 4, 0.5)).toBe(null);
        expect(zoomByFactor([0, 100], base, 1.25, 4, 0.5)).toBe(null);
    });
    test('in then out comes back', () => {
        expectRange(zoomByFactor(zoomByFactor([40, 60], base, 0.8, 4, 0.3) as ZoomRange, base, 1.25, 4, 0.3), [40, 60]);
    });
});

describe('zoomAround', () => {
    test('the width of the goal, the anchor of what is shown', () => {
        expectRange(zoomAround([40, 60], [41, 57], base, 0.8, 4, 0.25), [41.8, 54.6]);
    });
});

describe('panByViewShare', () => {
    test('a tenth of the view, clamped inside the data', () => {
        expectRange(panByViewShare([40, 60], base, 1, 0.1), [42, 62]);
        expectRange(panByViewShare([40, 60], base, -1, 0.1), [38, 58]);
        expectRange(panByViewShare([1, 21], base, -1, 0.1), [0, 20]);
        expectRange(panByViewShare([0, 20], base, -1, 0.1), [0, 20]);
        expectRange(panByViewShare([85, 100], base, 1, 0.1), [85, 100]);
    });
});

describe('tween', () => {
    test('easeOutCubic', () => {
        expect(easeOutCubic(0)).toBe(0);
        expect(easeOutCubic(0.5)).toBeCloseTo(0.875, 9);
        expect(easeOutCubic(1)).toBe(1);
        expect(easeOutCubic(-1)).toBe(0);
        expect(easeOutCubic(2)).toBe(1);
    });
    test('tweenProgress', () => {
        expect(tweenProgress(1000, 1090, 180)).toBeCloseTo(0.5, 9);
        expect(tweenProgress(1000, 900, 180)).toBe(0);
        expect(tweenProgress(1000, 2000, 180)).toBe(1);
        expect(tweenProgress(1000, 1000, 0)).toBe(1);
    });
    test('tweenRange', () => {
        expectRange(tweenRange([0, 10], [10, 30], 0.5), [8.75, 27.5]);
        expectRange(tweenRange([0, 10], [10, 30], 0), [0, 10]);
        expectRange(tweenRange([0, 10], [10, 30], 1), [10, 30]);
    });
    test('the anchor stays under the cursor on every frame', () => {
        const to = zoomByFactor([40, 60], base, 0.8, 4, 0.25) as ZoomRange;
        for (const t of [0.25, 0.5, 0.75]) {
            const r = tweenRange([40, 60], to, t);
            expect(r[0] + 0.25 * (r[1] - r[0])).toBeCloseTo(45, 9);
        }
    });
    test('sameRange', () => {
        expect(sameRange(null, null)).toBe(true);
        expect(sameRange([1, 2], [1, 2])).toBe(true);
        expect(sameRange([1, 2], null)).toBe(false);
        expect(sameRange([1, 2], [1, 2.1])).toBe(false);
    });
});
