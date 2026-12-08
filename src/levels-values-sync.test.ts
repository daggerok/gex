/// <reference types="bun" />
/// <reference types="node" />
import { describe, expect, test } from 'bun:test';
import { atBottom, headerStick, valuesShift, wheelPixels } from './levels-values-sync';

describe('valuesShift', () => {
    test('moves the Values table to the Levels header: down when Levels is lower, up when it is higher', () => {
        expect(valuesShift(600, 520)).toBe(80);
        expect(valuesShift(500, 520)).toBe(-20);
        expect(valuesShift(520, 520)).toBe(0);
    });

    test('rounds to whole device pixels', () => {
        expect(valuesShift(600.4, 520)).toBe(80);
        expect(valuesShift(600.3, 520, 2)).toBe(80.5);
        expect(valuesShift(600.3, 520, 0)).toBe(80);
    });
});

describe('headerStick', () => {
    test('the header goes back down by an upward shift, stays put otherwise', () => {
        expect(headerStick(-197)).toBe(197);
        expect(headerStick(0)).toBe(0);
        expect(headerStick(80)).toBe(0);
    });
});

describe('atBottom', () => {
    test('at the bottom within 1 px, not above it', () => {
        expect(atBottom(137, 1017, 880)).toBe(true);
        expect(atBottom(136.4, 1017, 880)).toBe(true);
        expect(atBottom(100, 1017, 880)).toBe(false);
        // nothing to scroll: always at the bottom
        expect(atBottom(0, 500, 880)).toBe(true);
    });
});

describe('wheelPixels', () => {
    test('pixels as they are, lines of 16 px, pages of the scroller height', () => {
        expect(wheelPixels(-40, 0, 800)).toBe(-40);
        expect(wheelPixels(3, 1, 800)).toBe(48);
        expect(wheelPixels(1, 2, 800)).toBe(800);
    });
});
