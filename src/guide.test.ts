/// <reference types="bun" />
/// <reference lib="esnext" />
import { expect, test } from 'bun:test';
import { matches, queryWords } from './guide';

test('the Guide search: every word typed, in any order and case, inside words too; an empty query shows everything', () => {
    expect(queryWords('  Gamma  FLIP ')).toEqual(['gamma', 'flip']);
    expect(queryWords('')).toEqual([]);
    const texts = ['Gamma Flip', 'The hypothetical underlying price where dealers\' modeled aggregate gamma would flip sign', undefined, null];
    expect(matches(queryWords('flip gamma'), texts)).toBe(true);
    expect(matches(queryWords('hypothet'), texts)).toBe(true);
    expect(matches(queryWords('gamma pain'), texts)).toBe(false);
    expect(matches([], texts)).toBe(true);
    expect(matches(queryWords('ГАММА'), ['Гамма-флип'])).toBe(true);
});
