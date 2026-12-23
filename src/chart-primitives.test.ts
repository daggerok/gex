/// <reference types="bun" />
/// <reference types="node" />
import { describe, expect, test } from 'bun:test';
import { placePills, segmentAt, segmentSpan, withAlpha } from './chart-primitives';

describe('withAlpha', () => {
    test('a #rrggbb colour becomes rgba with the given alpha', () => {
        expect(withAlpha('#d946ef', 0.18)).toBe('rgba(217, 70, 239, 0.18)');
        expect(withAlpha('#000000', 1)).toBe('rgba(0, 0, 0, 1)');
    });

    test('any other colour string is returned unchanged', () => {
        expect(withAlpha('red', 0.5)).toBe('red');
        expect(withAlpha('#abc', 0.5)).toBe('#abc');
    });
});

describe('PriceSegments geometry', () => {
    test('segmentSpan: clipped to the pane, null off the pane or shorter than minPx (on its full length)', () => {
        expect(segmentSpan(100, null, 800)).toEqual({ from: 100, to: 800 }); // to the right edge
        expect(segmentSpan(-50, 300, 800)).toEqual({ from: 0, to: 300 }); // started left of the pane
        expect(segmentSpan(900, null, 800)).toBeNull(); // the Sigma slot past the edge
        expect(segmentSpan(-50, -10, 800)).toBeNull();
        expect(segmentSpan(100, 103, 800, 4)).toBeNull(); // a taken one 3 px long at All
        expect(segmentSpan(-2, 3, 800, 4)).toEqual({ from: 0, to: 3 }); // 5 px long, half of it off the pane
    });
    test('segmentAt: within the tolerance and the x range, the nearest wins', () => {
        const spans = [{ id: 'a', x0: 100, x1: 400, y: 200 }, { id: 'b', x0: 300, x1: 800, y: 204 }, { id: 'c', x0: 0, x1: 800, y: 300 }];
        expect(segmentAt(spans, 150, 203)?.id).toBe('a');
        expect(segmentAt(spans, 350, 203)?.id).toBe('b'); // both in range, b is nearer
        expect(segmentAt(spans, 500, 199)?.id).toBe('b'); // a ended at 400
        expect(segmentAt(spans, 50, 200)).toBeNull(); // left of a
        expect(segmentAt(spans, 500, 250)).toBeNull(); // nothing within 5 px
        expect(segmentAt(spans, 500, 296)?.id).toBe('c');
    });
});

describe('placePills', () => {
    test('far apart pills sit centred on their lines, kept inside the pane', () => {
        expect(placePills([{ x: 100, w: 40, next: false }, { x: 300, w: 40, next: false }, { x: 395, w: 40, next: false }], 400)).toEqual([80, 280, 359]);
    });
    test('the next OPEX wins, then the newest past day; an overlapping older pill is left out', () => {
        // 390 px phone: Oct 16 at 300 and Nov 20 at 340 touch each other and the next OPEX at 370
        const lefts = placePills([{ x: 200, w: 36, next: false }, { x: 300, w: 36, next: false }, { x: 340, w: 36, next: false }, { x: 370, w: 90, next: true }], 390);
        expect(lefts).toEqual([182, null, null, 299]);
    });
    test('pills 2 px apart are both shown, closer ones are not', () => {
        expect(placePills([{ x: 20, w: 20, next: false }, { x: 42, w: 20, next: false }], 400)).toEqual([10, 32]);
        expect(placePills([{ x: 20, w: 20, next: false }, { x: 41, w: 20, next: false }], 400)).toEqual([null, 31]);
    });
});
