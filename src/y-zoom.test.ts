/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { clampYPan, panScaledDomain, scaleDomain, stepYZoom, yPanLimits, zoomYKeepCenter, Y_ZOOM_MAX, Y_ZOOM_MIN, Y_ZOOM_STEP } from './y-zoom';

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

describe('panScaledDomain', () => {
    test('pan 0 is the zoomed domain', () => {
        expect(panScaledDomain([-40, 100], 2, 0)).toEqual([-20, 50]);
    });
    test('moves by a share of the visible height and keeps the height', () => {
        const [lo, hi] = panScaledDomain([-40, 100], 2, 0.5);
        expect([lo, hi]).toEqual([15, 85]);
        expect(hi - lo).toBe(70);
        expect(panScaledDomain([-40, 100], 2, -0.5)).toEqual([-55, 15]);
    });
    test('two axes move by the same share of their height (the same pixels)', () => {
        const a = panScaledDomain([-40, 100], 4, 0.3);
        const b = panScaledDomain([0, 10], 4, 0.3);
        expect((a[0] - -10) / (a[1] - a[0])).toBeCloseTo(0.3, 10);
        expect((b[0] - 0) / (b[1] - b[0])).toBeCloseTo(0.3, 10);
    });
});

describe('yPanLimits', () => {
    test('nothing to move while not zoomed in', () => {
        expect(yPanLimits([[-40, 100]], 1)).toEqual([0, 0]);
        expect(yPanLimits([[-40, 100]], 0.5)).toEqual([0, 0]);
    });
    test('the limits put the window exactly on the edges of the data', () => {
        const base: [number, number] = [-40, 100];
        const [lo, hi] = yPanLimits([base], 4);
        expect(panScaledDomain(base, 4, lo)[0]).toBeCloseTo(-40, 10);
        expect(panScaledDomain(base, 4, hi)[1]).toBeCloseTo(100, 10);
    });
    test('the axis that reaches furthest sets each limit', () => {
        const [lo, hi] = yPanLimits([[-68, 5], [0, 140]], 4);
        expect(lo).toBeCloseTo((-68 * 3) / 73, 10);
        expect(hi).toBeCloseTo(3, 10);
    });
    test('an empty axis is skipped', () => {
        expect(yPanLimits([[0, 0], [0, 10]], 2)).toEqual([0, 1]);
    });
});

describe('clampYPan', () => {
    test('keeps the pan inside the limits', () => {
        expect(clampYPan(5, [-1, 2])).toBe(2);
        expect(clampYPan(-5, [-1, 2])).toBe(-1);
        expect(clampYPan(0.5, [-1, 2])).toBe(0.5);
        expect(clampYPan(3, [0, 0])).toBe(0);
    });
});

describe('zoomYKeepCenter', () => {
    test('the value in the middle of the plot stays in the middle', () => {
        const base: [number, number] = [-68, 5];
        const mid = (k: number, p: number) => { const [lo, hi] = panScaledDomain(base, k, p); return (lo + hi) / 2; };
        const p2 = zoomYKeepCenter(-1.2, 2, 4, base);
        expect(mid(4, p2)).toBeCloseTo(mid(2, -1.2), 10);
        const p3 = zoomYKeepCenter(p2, 4, 3.2, base);
        expect(mid(3.2, p3)).toBeCloseTo(mid(4, p2), 10);
    });
    test('no pan stays no pan (the default view zooms around zero as before)', () => {
        expect(zoomYKeepCenter(0, 1, 1.25, [-68, 5])).toBe(0);
    });
});
