/// <reference lib="esnext" />
// ============================================================================
// SPOT VIEW - the view the GEX chart opens on and the Reset button returns to: the spot price in the middle of the
// plot, a window of +-SPOT_VIEW_HALF_PCT of the spot around it (SPX 6893: about 6735-7050). Strikes outside the window
// are simply out of range (the owner zooms out himself), the Y axes are fitted to the bars inside it (see `fitsWindow`).
// Pure functions, no React.
// ============================================================================

export type Range = [number, number];

/** Half width of the spot view as a share of the spot (owner screenshots 2026-12-16: SPX 6735-7050 around 6893, 2.3%). One constant to tune */
export const SPOT_VIEW_HALF_PCT = 0.023;

/**
 * The strike range of the spot view inside the data `domain`: centered on `spot`, moved (width kept) only when it would
 * stick out of the data. null when there is no usable spot or the window is as wide as the whole data (then the full
 * range is the view).
 */
export function spotViewWindow(domain: Range, spot: number | null, halfPct: number = SPOT_VIEW_HALF_PCT): Range | null {
    if (spot == null || !Number.isFinite(spot) || spot <= 0) return null;
    const half = spot * halfPct;
    let lo = spot - half;
    let hi = spot + half;
    if (lo <= domain[0] && hi >= domain[1]) return null;
    if (lo < domain[0]) { hi += domain[0] - lo; lo = domain[0]; }
    if (hi > domain[1]) { lo -= hi - domain[1]; hi = domain[1]; }
    if (lo < domain[0]) lo = domain[0];
    return lo < hi ? [lo, hi] : null;
}

/** Same range (or both null, the full range), within a relative tolerance of the width */
export function sameRange(a: Range | null, b: Range | null, tol = 1e-6): boolean {
    if (a === null || b === null) return a === b;
    const eps = Math.max(1e-9, (a[1] - a[0]) * tol);
    return Math.abs(a[0] - b[0]) <= eps && Math.abs(a[1] - b[1]) <= eps;
}

/**
 * The rows the Y axes are fitted to. At or below the width of the spot `view` the bars inside it (the scale does not
 * jump while panning there, and the biggest bar in the window fills the plot); a wider view, or no window, takes all rows
 * as before so that zooming out never clips everything. `shown` is the visible range (null = the whole data).
 */
export function fitRows<T extends { strike: number }>(rows: readonly T[], domain: Range, shown: Range | null, view: Range | null): readonly T[] {
    if (!view) return rows;
    const s = shown ?? domain;
    if (s[1] - s[0] > (view[1] - view[0]) * (1 + 1e-6)) return rows;
    const inside = rows.filter((r) => r.strike >= view[0] && r.strike <= view[1]);
    return inside.length ? inside : rows;
}
