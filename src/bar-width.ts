/// <reference lib="esnext" />
// Width of the Net GEX bars from the REGULAR strike step, not from the smallest gap between two strikes. recharts sizes
// a bar on a number axis by the smallest pixel gap between adjacent x values, so one adjusted strike (QQQ 604.78 next to
// 605, gap 0.22) made every bar about 4.5 times thinner, and the bars jumped back to wide as soon as the zoom left it.
// Pure, unit-tested in bar-width.test.ts.

/** Share of a strike step left empty between two bars (5% on each side): the bars matter more than the gaps. */
export const BAR_GAP_SHARE = 0.1;
/** A bar is never thinner than this. */
export const MIN_BAR_PX = 1;

const round6 = (x: number) => Math.round(x * 1e6) / 1e6;

/**
 * The regular gap between strikes (sorted ascending): the smallest gap after "twin" gaps are folded away. A twin gap is
 * strictly smaller than a third of each gap next to it, so the strike sits closer than a quarter of the cell to its
 * neighbour (an adjusted strike after a corporate action: QQQ 599.78, 604.78, 609.78 among whole strikes). It is added
 * to its smaller neighbour gap. Exactly a third (20, 23, 24, 27) is a regular quarter grid, not a twin. Chains without
 * twins keep their smallest gap. Null when there are fewer than two distinct strikes.
 */
export function typicalStrikeStep(strikes: readonly number[]): number | null {
    const g: number[] = [];
    for (let i = 1; i < strikes.length; i++) {
        const d = round6(strikes[i] - strikes[i - 1]);
        if (d > 0) g.push(d);
    }
    if (g.length === 0) return null;
    const twin = g.map((d, i) => {
        const left = i > 0 ? g[i - 1] : undefined;
        const right = i < g.length - 1 ? g[i + 1] : undefined;
        if (left === undefined && right === undefined) return false;
        return (left === undefined || d * 3 < left - 1e-9) && (right === undefined || d * 3 < right - 1e-9);
    });
    const work = g.slice();
    const got = g.map(() => false);
    for (let i = 0; i < g.length; i++) {
        if (!twin[i]) continue;
        const l = i > 0 && !got[i - 1] ? g[i - 1] : undefined;
        const r = i < g.length - 1 && !got[i + 1] ? g[i + 1] : undefined;
        if (l !== undefined && (r === undefined || l <= r)) { work[i - 1] += g[i]; got[i - 1] = true; }
        else if (r !== undefined) { work[i + 1] += g[i]; got[i + 1] = true; }
    }
    let best = Infinity;
    for (let i = 0; i < g.length; i++) if (!twin[i]) best = Math.min(best, work[i]);
    return Number.isFinite(best) ? round6(best) : null;
}

/** Width of one bar in px: the regular strike `step` minus the free share, at the current zoom (`domain` drawn over
 *  `plotPx`), at least MIN_BAR_PX, not rounded, so it changes continuously with the zoom. Null until the plot is measured. */
export function barWidthPx(step: number, domain: [number, number], plotPx: number, gapShare: number = BAR_GAP_SHARE): number | null {
    if (!(step > 0) || !(plotPx > 0) || !(domain[1] > domain[0])) return null;
    return Math.max(MIN_BAR_PX, (step * (1 - gapShare) * plotPx) / (domain[1] - domain[0]));
}

/** The rectangle of a bar recharts placed at `x` with `width`: `barPx` wide around the same centre (null = as placed). */
export function barRect(x: number, width: number, barPx: number | null): { x: number; width: number } {
    if (barPx === null) return { x, width };
    return { x: x + width / 2 - barPx / 2, width: barPx };
}
