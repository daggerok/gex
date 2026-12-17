/// <reference lib="esnext" />
// Pure helpers for panning the GEX chart while it is zoomed. No React, no DOM,
// unit-tested in zoom-pan.test.ts.

/** True when the view `[a, b]` can still move in `dir` (not already at that edge of `base`). */
export function canPanRange(range: [number, number], base: [number, number], dir: -1 | 1): boolean {
    return dir < 0 ? range[0] > base[0] + 1e-9 : range[1] < base[1] - 1e-9;
}

/** Moves the visible strike range `[a, b]` by `shift` price units (negative = toward lower strikes),
 *  clamped so it never leaves the full data range `base` and keeps its width. Used by the mouse and
 *  touch drag and by the pan steps (zoom-smooth.ts panByViewShare). */
export function panRangeBy(range: [number, number], base: [number, number], shift: number): [number, number] {
    const [a, b] = range;
    let s = shift;
    if (a + s < base[0]) s = base[0] - a;
    if (b + s > base[1]) s = base[1] - b;
    return [a + s, b + s];
}

export type ChartKeyAction = 'panLeft' | 'panRight' | 'panUp' | 'panDown' | 'zoomIn' | 'zoomOut';

/** What a key press does on the GEX chart. Plain Left / Right move the chart like the arrow buttons,
 *  plain Up zooms in and Down zooms out (like TradingView).
 *  With Shift alone the arrows move the chart: Left and Right as without Shift, Up and Down move it up and down
 *  (owner 2026-12-16).
 *  With Ctrl, Alt (Option) or Shift held, Right and Up zoom in, Left and Down zoom out (Shift alone aside, see above). The + (or =)
 *  key zooms in and the - (or _) key zooms out, like the plus and minus buttons, unless Cmd, Ctrl or
 *  Alt is held: those are the browser's page zoom. Cmd (Meta) is otherwise left alone too:
 *  Cmd+Left / Right is the browser's back and forward. Anything else is not ours (null). */
export function chartKeyAction(e: { key: string; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean }): ChartKeyAction | null {
    if (e.metaKey) return null;
    if (!e.ctrlKey && !e.altKey) {
        if (e.key === '+' || e.key === '=') return 'zoomIn';
        if (e.key === '-' || e.key === '_') return 'zoomOut';
    }
    const modified = e.ctrlKey || e.altKey || e.shiftKey;
    if (!modified) return e.key === 'ArrowLeft' ? 'panLeft' : e.key === 'ArrowRight' ? 'panRight' : e.key === 'ArrowUp' ? 'zoomIn' : e.key === 'ArrowDown' ? 'zoomOut' : null;
    if (e.shiftKey && !e.ctrlKey && !e.altKey) {
        if (e.key === 'ArrowUp') return 'panUp';
        if (e.key === 'ArrowDown') return 'panDown';
        if (e.key === 'ArrowLeft') return 'panLeft';
        if (e.key === 'ArrowRight') return 'panRight';
    }
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') return 'zoomIn';
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') return 'zoomOut';
    return null;
}

/** Escape presses closer together than this many milliseconds count as one run:
 *  two in a run reset the chart zoom, three reset every reset button on the page. */
export const ESCAPE_RUN_MS = 1000;

/** The Escape run after a press at `now`: the earlier presses that are still within ESCAPE_RUN_MS of
 *  `now`, plus this one. Its length is how many presses are in the current run. */
export function recordEscape(history: readonly number[], now: number): number[] {
    return [...history.filter((t) => now - t <= ESCAPE_RUN_MS), now];
}

/** Name of the app-wide event the triple Escape fires after resetting the expirations: every panel
 *  that has a Reset button listens and resets itself. */
export const RESET_ALL_EVENT = 'app:reset-all';

/**
 * Two-finger pinch on the GEX chart. `start` is the visible strike range when the fingers touched down (the full range
 * `base` when not zoomed), `startDist` and `dist` the distance between the fingers then and now, `frac` where the middle
 * between the fingers is inside the plot (0 = left edge, 1 = right edge). Fingers moving apart (`dist` > `startDist`) zoom in,
 * together zoom out. The strike under the middle between the fingers stays under it. The width never gets below `minWidth`;
 * a range as wide as `base` or wider is null (the default view). The range never leaves `base`. Pure.
 */
export function pinchRange(start: [number, number], base: [number, number], startDist: number, dist: number, frac: number, minWidth: number): [number, number] | null {
    if (!(startDist > 0) || !(dist > 0)) return start;
    const w0 = start[1] - start[0];
    const width = Math.max(minWidth, (w0 * startDist) / dist);
    if (width >= base[1] - base[0]) return null;
    const f = Math.min(1, Math.max(0, frac));
    const anchor = start[0] + f * w0;
    let a = anchor - f * width;
    let b = a + width;
    if (a < base[0]) { b += base[0] - a; a = base[0]; }
    if (b > base[1]) { a -= b - base[1]; b = base[1]; }
    return [Math.max(a, base[0]), Math.min(b, base[1])];
}

/** "Nice" multipliers of a price step for the strike labels: 1, 2, 2.5, 5 times a power of ten. */
const NICE_STEPS = [1, 2, 2.5, 5];

/**
 * The X axis labels of the GEX chart: only strikes that exist (SPX 7810, 7815, never 7805.4), at most `maxTicks` of them.
 * Picks the smallest round step (1, 2, 2.5, 5 x 10^n, at least the smallest strike gap) whose multiples among the strikes
 * in `domain` fit in `maxTicks`, so the labels stay evenly spaced where the strikes are dense. `strikes` must be sorted.
 * When no round step fits (odd strikes, or the wings are denser than the step), every n-th strike in view is used.
 */
export function strikeTicks(strikes: readonly number[], domain: [number, number], maxTicks: number = 20): number[] {
    const inView = strikes.filter((k) => k >= domain[0] && k <= domain[1]);
    if (inView.length <= maxTicks) return inView;
    let gap = Infinity;
    for (let i = 1; i < inView.length; i++) gap = Math.min(gap, inView[i] - inView[i - 1]);
    const onStep = (k: number, step: number) => Math.abs(k / step - Math.round(k / step)) < 1e-6;
    for (let p = Math.floor(Math.log10(gap)); p <= Math.ceil(Math.log10(inView[inView.length - 1] || 1)) + 1; p++) {
        for (const m of NICE_STEPS) {
            const step = m * 10 ** p;
            if (step < gap - 1e-9) continue;
            const ticks = inView.filter((k) => onStep(k, step));
            if (ticks.length >= 2 && ticks.length <= maxTicks) return ticks;
        }
    }
    const every = Math.ceil(inView.length / maxTicks);
    return inView.filter((_, i) => i % every === 0);
}
