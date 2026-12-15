/// <reference lib="esnext" />
// Smooth zoom of the GEX chart's strike axis: every step MULTIPLIES the visible width (12% of what is in view at any
// depth, never a share of the whole chain), the wheel and the trackpad zoom continuously around the cursor, and the
// steps glide with an ease-out tween. Pure, unit-tested in zoom-smooth.test.ts; the tween runner is range-motion.ts.
import type { ZoomRange } from './chart-zoom-store';
import { panRangeBy } from './zoom-pan';

/** One zoom click (buttons, keys) multiplies the visible width by this (out) or its inverse (in). */
export const ZOOM_STEP_FACTOR = 1.12;
/** One pan click (arrows, Left / Right keys) moves the view by this share of its own width. */
export const PAN_VIEW_SHARE = 0.1;
/** Glide of one zoom or pan step. */
export const ZOOM_ANIM_MS = 240;
/** Glide of a reset or a range selection (a bigger change). */
export const RESET_ANIM_MS = 340;
/** Wheel: exponent (base 2) of the width per pixel, line and page of deltaY (d3-zoom's defaults). */
export const WHEEL_EXP_PER_PX = 0.001;
export const WHEEL_EXP_PER_LINE = 0.05;
export const WHEEL_EXP_PER_PAGE = 1;
/** A trackpad pinch arrives as a wheel event with Ctrl and small deltas: this much stronger. */
export const WHEEL_PINCH_GAIN = 10;
/** One wheel event never changes the width by more than 2^this. */
export const WHEEL_MAX_EXP = 0.25;
/** A pixel-mode wheel delta this large (without Ctrl) is a mouse wheel notch, not a trackpad. */
export const WHEEL_NOTCH_MIN_PX = 50;

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/** The factor one wheel event multiplies the visible width by. Scrolling down (positive deltaY) zooms in, up zooms out;
 *  a pinch (Ctrl, fingers apart = negative deltaY) zooms in. */
export function wheelZoomFactor(deltaY: number, deltaMode: number, ctrl: boolean): number {
    const unit = deltaMode === 1 ? WHEEL_EXP_PER_LINE : deltaMode === 2 ? WHEEL_EXP_PER_PAGE : WHEEL_EXP_PER_PX;
    let e = deltaY * unit * (ctrl ? WHEEL_PINCH_GAIN : 1);
    e = ctrl ? e : -e;
    e = clamp(e, -WHEEL_MAX_EXP, WHEEL_MAX_EXP);
    return 2 ** e;
}

/** True for a mouse wheel notch (line or page mode, or a big pixel delta without Ctrl): it glides; a trackpad applies directly. */
export function isWheelNotch(deltaY: number, deltaMode: number, ctrl: boolean): boolean {
    return !ctrl && (deltaMode !== 0 || Math.abs(deltaY) >= WHEEL_NOTCH_MIN_PX);
}

/** A range `width` wide with the price `anchor` at `frac` of it (0 = left edge, 1 = right edge), slid to stay inside
 *  `base`. As wide as `base` or wider is null (the full view). */
export function zoomToWidth(anchor: number, frac: number, width: number, base: ZoomRange): ZoomRange | null {
    const f = clamp(frac, 0, 1);
    const bw = base[1] - base[0];
    if (width >= bw * (1 - 1e-9)) return null;
    let a = anchor - f * width;
    let b = a + width;
    if (a < base[0]) { b += base[0] - a; a = base[0]; }
    if (b > base[1]) { a -= b - base[1]; b = base[1]; }
    return [Math.max(a, base[0]), Math.min(b, base[1])];
}

/**
 * One zoom step: the width of `goal` (where a running tween is heading, else what is shown) times `factor`, anchored at
 * the price under `frac` of `shown` (what is on screen, so the strike under the cursor stays under it). Zooming in stops
 * at `minWidth` and returns `goal` itself (the caller sees "nothing to do"); a range already narrower than `minWidth`
 * (a drag selection) is never widened by a zoom in. Null = the full view.
 */
export function zoomAround(shown: ZoomRange, goal: ZoomRange, base: ZoomRange, factor: number, minWidth: number, frac: number): ZoomRange | null {
    const w0 = goal[1] - goal[0];
    const lo = Math.min(minWidth, w0);
    const w = Math.max(lo, w0 * factor);
    if (factor < 1 && w >= w0) return goal;
    const anchor = shown[0] + clamp(frac, 0, 1) * (shown[1] - shown[0]);
    return zoomToWidth(anchor, frac, w, base);
}

/** zoomAround with nothing running: what is shown is also the goal. */
export function zoomByFactor(range: ZoomRange, base: ZoomRange, factor: number, minWidth: number, frac: number): ZoomRange | null {
    return zoomAround(range, range, base, factor, minWidth, frac);
}

/** One pan step: `share` of the view's own width in `dir`, clamped inside `base`. */
export function panByViewShare(range: ZoomRange, base: ZoomRange, dir: -1 | 1, share: number): ZoomRange {
    return panRangeBy(range, base, dir * share * (range[1] - range[0]));
}

export function easeOutCubic(t: number): number {
    const x = clamp(t, 0, 1);
    return 1 - (1 - x) ** 3;
}

/** Share of a tween done at `nowMs` (0..1); a zero duration is done at once. */
export function tweenProgress(startMs: number, nowMs: number, durationMs: number): number {
    if (durationMs <= 0) return 1;
    return clamp((nowMs - startMs) / durationMs, 0, 1);
}

/** The range at progress `t`: both edges eased the same way, so a price at a fixed share of the range (the cursor's
 *  anchor) stays put on every frame. */
export function tweenRange(from: ZoomRange, to: ZoomRange, t: number): ZoomRange {
    if (t <= 0) return [from[0], from[1]];
    if (t >= 1) return [to[0], to[1]];
    const e = easeOutCubic(t);
    return [from[0] + (to[0] - from[0]) * e, from[1] + (to[1] - from[1]) * e];
}

export function sameRange(a: ZoomRange | null, b: ZoomRange | null, eps: number = 1e-9): boolean {
    if (a === null || b === null) return a === b;
    return Math.abs(a[0] - b[0]) <= eps && Math.abs(a[1] - b[1]) <= eps;
}
