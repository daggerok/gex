// Vertical zoom of the GEX chart: one factor for every Y axis (Net GEX, AG, counts, put/call). A factor k shows the
// domain divided by k, so every bar and the AG line grow by k together and keep their proportions; k = 1 is the default view
export const Y_ZOOM_STEP = 1.25;
export const Y_ZOOM_MIN = 0.5;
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
