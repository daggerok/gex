// Vertical zoom of the GEX chart: one factor for every Y axis (Net GEX, AG, counts, put/call). A factor k shows the
// domain divided by k, so every bar and the AG line grow by k together and keep their proportions; k = 1 is the default view
export const Y_ZOOM_STEP = 1.25;
export const Y_ZOOM_MIN = 0.5;
/** One press of the vertical move buttons and keys, in visible heights */
export const Y_PAN_STEP = 0.2;
export const Y_ZOOM_MAX = 16;

/** One step of the vertical zoom: `in` multiplies the factor by 1.25, `out` divides it, kept inside the limits */
export function stepYZoom(k: number, dir: 'in' | 'out'): number {
    const next = dir === 'in' ? k * Y_ZOOM_STEP : k / Y_ZOOM_STEP;
    const clamped = Math.min(Y_ZOOM_MAX, Math.max(Y_ZOOM_MIN, next));
    return Math.abs(clamped - 1) < 1e-9 ? 1 : clamped;
}

/** The domain of an axis at factor k: both ends divided by k, so the zero line stays where it is */
export function scaleDomain(domain: [number, number], k: number): [number, number] {
    return k === 1 ? domain : [domain[0] / k, domain[1] / k];
}

/** The domain at factor k moved by `pan` visible heights: 0.1 moves the window up by a tenth of the plot (the chart goes
 *  down on screen), -0.1 down. Every axis moves the same number of pixels, so the series stay lined up */
export function panScaledDomain(domain: [number, number], k: number, pan: number): [number, number] {
    const z = scaleDomain(domain, k);
    if (pan === 0) return z;
    const s = pan * (z[1] - z[0]);
    return [z[0] + s, z[1] + s];
}

/** How far the vertical pan may go at factor k (in visible heights): until the window reaches the bottom or the top of the
 *  data range of the shown axis that reaches furthest. No pan while not zoomed in (k <= 1) */
export function yPanLimits(domains: readonly [number, number][], k: number): [number, number] {
    if (k <= 1) return [0, 0];
    let lo = 0;
    let hi = 0;
    for (const [a, b] of domains) {
        const span = b - a;
        if (!(span > 0)) continue;
        lo = Math.min(lo, (a * (k - 1)) / span);
        hi = Math.max(hi, (b * (k - 1)) / span);
    }
    return [lo, hi];
}

/** `pan` kept inside `limits` */
export function clampYPan(pan: number, limits: [number, number]): number {
    const p = Math.min(limits[1], Math.max(limits[0], pan));
    return Math.abs(p) < 1e-12 ? 0 : p;
}

/** The pan after the factor goes from k to k2 so the value in the middle of the plot stays there (measured on `domain`,
 *  the first shown axis). At pan 0 a zoom keeps the zero line where it is only when it is in the middle, so the old
 *  zoom around zero is not kept: zooming in on a part the user moved to keeps that part in view */
export function zoomYKeepCenter(pan: number, k: number, k2: number, domain: [number, number]): number {
    const [a, b] = domain;
    const span = b - a;
    if (!(span > 0) || pan === 0) return pan === 0 ? 0 : pan;
    const m = (a + b) / (2 * span);
    return (k2 / k) * (m + pan) - m;
}
