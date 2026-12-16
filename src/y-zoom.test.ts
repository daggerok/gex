import { describe, expect, test } from 'bun:test';
import { scaleDomain, stepYZoom, Y_ZOOM_MAX, Y_ZOOM_MIN, Y_ZOOM_STEP } from './y-zoom';

describe('stepYZoom', () => {
    test('in multiplies and out divides by the step', () => {
        expect(stepYZoom(1, 'in')).toBeCloseTo(Y_ZOOM_STEP, 10);
        expect(stepYZoom(1, 'out')).toBeCloseTo(1 / Y_ZOOM_STEP, 10);
    });
    test('in then out comes back to exactly 1', () => {
        expect(stepYZoom(stepYZoom(1, 'in'), 'out')).toBe(1);
        expect(stepYZoom(stepYZoom(1, 'out'), 'in')).toBe(1);
    });
    test('stays inside the limits', () => {
        let k = 1;
        for (let i = 0; i < 50; i++) k = stepYZoom(k, 'in');
        expect(k).toBe(Y_ZOOM_MAX);
        for (let i = 0; i < 80; i++) k = stepYZoom(k, 'out');
        expect(k).toBe(Y_ZOOM_MIN);
    });
});

describe('scaleDomain', () => {
    test('k = 1 returns the same domain', () => {
        const d: [number, number] = [-40, 100];
        expect(scaleDomain(d, 1)).toBe(d);
    });
    test('both ends are divided by k, the zero line keeps its share of the height', () => {
        const [lo, hi] = scaleDomain([-40, 100], 2);
        expect([lo, hi]).toEqual([-20, 50]);
        expect(-lo / (hi - lo)).toBeCloseTo(40 / 140, 10);
    });
    test('a bar and the tallest bar keep their ratio on screen', () => {
        const base: [number, number] = [0, 100];
        const shown = (v: number, k: number) => v / (scaleDomain(base, k)[1] - scaleDomain(base, k)[0]);
        expect(shown(10, 2) / shown(80, 2)).toBeCloseTo(10 / 80, 10);
    });
});
