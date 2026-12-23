/// <reference types="bun" />
/// <reference types="node" />
import { describe, expect, test } from 'bun:test';
import { canPanRange, chartKeyAction, ESCAPE_RUN_MS, panRangeBy, pinchRange, recordEscape, strikeTicks } from './zoom-pan';

const base: [number, number] = [0, 100];

describe('canPanRange', () => {
  test('false at the edge in that direction only', () => {
    expect(canPanRange([0, 20], base, -1)).toBe(false);
    expect(canPanRange([0, 20], base, 1)).toBe(true);
    expect(canPanRange([80, 100], base, 1)).toBe(false);
    expect(canPanRange([80, 100], base, -1)).toBe(true);
  });
});

describe('panRangeBy: free shift for the mouse drag', () => {
  test('shifts by any amount and keeps the width', () => {
    expect(panRangeBy([40, 60], base, 7.5)).toEqual([47.5, 67.5]);
    expect(panRangeBy([40, 60], base, -12)).toEqual([28, 48]);
  });

  test('is clamped to the data range', () => {
    expect(panRangeBy([40, 60], base, 100)).toEqual([80, 100]);
    expect(panRangeBy([40, 60], base, -100)).toEqual([0, 20]);
    expect(panRangeBy([0, 20], base, -5)).toEqual([0, 20]);
  });
});

describe('chartKeyAction', () => {
  const k = (key: string, mods: Partial<{ ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean }> = {}) => ({ key, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...mods });

  test('plain Left and Right move the chart, Up zooms in, Down zooms out, other keys are not ours', () => {
    expect(chartKeyAction(k('ArrowLeft'))).toBe('panLeft');
    expect(chartKeyAction(k('ArrowRight'))).toBe('panRight');
    expect(chartKeyAction(k('ArrowUp'))).toBe('zoomIn');
    expect(chartKeyAction(k('ArrowDown'))).toBe('zoomOut');
    expect(chartKeyAction(k('a'))).toBeNull();
  });

  test('Shift + arrows move the chart: Left and Right as plain, Up and Down vertically', () => {
    expect(chartKeyAction(k('ArrowLeft', { shiftKey: true }))).toBe('panLeft');
    expect(chartKeyAction(k('ArrowRight', { shiftKey: true }))).toBe('panRight');
    expect(chartKeyAction(k('ArrowUp', { shiftKey: true }))).toBe('panUp');
    expect(chartKeyAction(k('ArrowDown', { shiftKey: true }))).toBe('panDown');
    expect(chartKeyAction(k('ArrowUp', { shiftKey: true, ctrlKey: true }))).toBe('zoomIn');
  });

  test('with Ctrl or Alt: Right and Up zoom in, Left and Down zoom out', () => {
    for (const mod of ['ctrlKey', 'altKey'] as const) {
      expect(chartKeyAction(k('ArrowRight', { [mod]: true }))).toBe('zoomIn');
      expect(chartKeyAction(k('ArrowLeft', { [mod]: true }))).toBe('zoomOut');
      expect(chartKeyAction(k('ArrowUp', { [mod]: true }))).toBe('zoomIn');
      expect(chartKeyAction(k('ArrowDown', { [mod]: true }))).toBe('zoomOut');
    }
    expect(chartKeyAction(k('Enter', { shiftKey: true }))).toBeNull();
  });

  test('the plus and minus keys zoom in and out, with or without Shift (Shift+= types a plus)', () => {
    expect(chartKeyAction(k('+'))).toBe('zoomIn');
    expect(chartKeyAction(k('+', { shiftKey: true }))).toBe('zoomIn');
    expect(chartKeyAction(k('='))).toBe('zoomIn');
    expect(chartKeyAction(k('-'))).toBe('zoomOut');
    expect(chartKeyAction(k('_', { shiftKey: true }))).toBe('zoomOut');
  });

  test('plus and minus with Cmd, Ctrl or Alt are the browser page zoom or special characters, not ours', () => {
    expect(chartKeyAction(k('+', { metaKey: true }))).toBeNull();
    expect(chartKeyAction(k('=', { ctrlKey: true }))).toBeNull();
    expect(chartKeyAction(k('-', { ctrlKey: true }))).toBeNull();
    expect(chartKeyAction(k('-', { altKey: true }))).toBeNull();
  });

  test('Cmd is left to the browser (back and forward)', () => {
    expect(chartKeyAction(k('ArrowLeft', { metaKey: true }))).toBeNull();
    expect(chartKeyAction(k('ArrowRight', { metaKey: true, shiftKey: true }))).toBeNull();
  });
});

describe('recordEscape: runs of Escape presses within a second', () => {
  test('a single press is a run of one', () => {
    expect(recordEscape([], 1000)).toEqual([1000]);
  });

  test('presses within a second build up the run', () => {
    const r1 = recordEscape([], 1000);
    const r2 = recordEscape(r1, 1400);
    const r3 = recordEscape(r2, 1900);
    expect(r2).toEqual([1000, 1400]);
    expect(r3).toEqual([1000, 1400, 1900]);
  });

  test('a press more than a second after the earlier ones starts the run again', () => {
    expect(recordEscape([1000, 1400], 1400 + ESCAPE_RUN_MS + 1)).toEqual([1400 + ESCAPE_RUN_MS + 1]);
  });

  test('the window slides: the oldest press drops out when it is too old', () => {
    // 0, 600, 1300: at 1300 the press at 0 is 1300 ms old and drops out, 600 stays
    expect(recordEscape([0, 600], 1300)).toEqual([600, 1300]);
    // the press exactly ESCAPE_RUN_MS old still counts
    expect(recordEscape([0], ESCAPE_RUN_MS)).toEqual([0, ESCAPE_RUN_MS]);
  });
});

describe('pinchRange', () => {
  const base: [number, number] = [0, 100];

  test('fingers moving apart zoom in around the point between them, together zoom out', () => {
    // full range, fingers twice as far apart, middle at the centre: the middle half stays
    expect(pinchRange(base, base, 100, 200, 0.5, 4)).toEqual([25, 75]);
    // zoomed to [25, 75], fingers half as far apart: back to the full range (the default view)
    expect(pinchRange([25, 75], base, 200, 100, 0.5, 4)).toBeNull();
    // zoomed to [40, 60], fingers 1.5x closer: the width grows 1.5x around the centre
    expect(pinchRange([40, 60], base, 150, 100, 0.5, 4)).toEqual([35, 65]);
  });

  test('the strike under the middle between the fingers stays under it', () => {
    const r = pinchRange(base, base, 100, 200, 0.25, 4)!; // middle at a quarter of the plot: strike 25
    expect(r).toEqual([12.5, 62.5]);
    expect(r[0] + 0.25 * (r[1] - r[0])).toBe(25);
  });

  test('never narrower than the minimum width and never outside the full range', () => {
    expect(pinchRange(base, base, 100, 100_000, 0.5, 4)).toEqual([48, 52]);
    // pinching out at the left edge keeps the view inside the data: the range is shifted, not cut
    expect(pinchRange([0, 40], base, 100, 60, 0, 4)).toEqual([0, 66.66666666666667]);
    expect(pinchRange([60, 100], base, 100, 60, 1, 4)).toEqual([33.33333333333333, 100]);
  });

  test('a bad distance leaves the range alone', () => {
    expect(pinchRange([10, 20], base, 0, 50, 0.5, 4)).toEqual([10, 20]);
    expect(pinchRange([10, 20], base, 50, 0, 0.5, 4)).toEqual([10, 20]);
  });
});

describe('strikeTicks', () => {
  const range = (from: number, to: number, step: number) => Array.from({ length: Math.round((to - from) / step) + 1 }, (_, i) => from + i * step);

  test('only real strikes, on a round step (SPX: 5 apart near the money)', () => {
    const strikes = range(7645, 8015, 5);
    const ticks = strikeTicks(strikes, [7642.4, 8017.7]);
    expect(ticks.length).toBeLessThanOrEqual(20);
    expect(ticks.every((k) => strikes.includes(k))).toBe(true);
    expect(ticks).toEqual(range(7660, 8000, 20));
  });

  test('the wider strikes of the wings stay labels too, the domain edges and the spot are never labels', () => {
    const strikes = [...range(7000, 7600, 25), ...range(7605, 8000, 5), ...range(8025, 8500, 25)];
    const ticks = strikeTicks(strikes, [6990.3, 8512.7]);
    expect(ticks.every((k) => strikes.includes(k))).toBe(true);
    expect(ticks).toEqual(range(7000, 8500, 100));
  });

  test('few strikes in view: all of them', () => {
    expect(strikeTicks([100, 105, 110, 115, 120], [102, 118])).toEqual([105, 110, 115]);
  });

  test('half-dollar strikes keep their decimals', () => {
    const strikes = range(20, 45, 0.5);
    const ticks = strikeTicks(strikes, [19.7, 45.3]);
    expect(ticks.length).toBeLessThanOrEqual(20);
    expect(ticks.every((k) => strikes.includes(k))).toBe(true);
    expect(ticks).toEqual(range(20, 44, 2));
  });

  test('odd strikes with no round step: every n-th strike, still real ones', () => {
    const strikes = range(0, 60, 1).map((i) => 3.3 + i * 7.7);
    const ticks = strikeTicks(strikes, [0, 1000], 10);
    expect(ticks.length).toBeLessThanOrEqual(10);
    expect(ticks.every((k) => strikes.includes(k))).toBe(true);
  });
});
