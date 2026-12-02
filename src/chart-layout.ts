/**
 * Sizes of the GEX chart for the width of its box. A phone has about 335 px for the whole chart: with the desktop
 * sizes (two 64 px value columns, a 110 px strip for the level labels) the plot itself was left about 180 x 180 px.
 * The narrow layout gives the width back to the plot: short axis labels in narrow columns, smaller fonts, no legend
 * (the Net GEX and AG captions above the axes already name the series) and no "Strikes" caption inside the plot.
 */
export interface ChartLayout {
    /** Narrow (phone) layout. */
    compact: boolean;
    margin: { top: number; right: number; bottom: number; left: number };
    /** Width of the Net GEX (left) and AG (right) value columns. */
    yAxisWidth: number;
    /** Width of the shared counts / ratio column while one of those metrics is on. */
    secondaryWidth: number;
    /** Font size of the axis numbers. */
    tickFont: number;
    /** Candidate number of Net GEX axis labels. */
    yTickCount: number;
    /** Screen width one strike label needs, the number of X labels comes from it. */
    strikeLabelPx: number;
    /** Font size of the rotated level labels under the X axis, and their distance from the axis line. */
    levelFont: number;
    levelGap: number;
    /** The series legend above the plot. */
    legend: boolean;
    /** The "Strikes" caption inside the plot. */
    strikesCaption: boolean;
    /** Strikes shown around the spot when the ticker has no saved zoom; 0 = the whole chain. */
    defaultStrikes: number;
}

/** Chart boxes narrower than this use the narrow layout (a phone in portrait, also in full screen). */
export const COMPACT_CHART_MAX_PX = 520;

const WIDE: ChartLayout = {
    compact: false,
    margin: { top: 24, right: 16, bottom: 110, left: 8 },
    yAxisWidth: 64,
    secondaryWidth: 100,
    tickFont: 12,
    yTickCount: 8,
    strikeLabelPx: 70,
    levelFont: 10,
    levelGap: 28,
    legend: true,
    strikesCaption: true,
    defaultStrikes: 0,
};

const COMPACT: ChartLayout = {
    compact: true,
    margin: { top: 22, right: 2, bottom: 66, left: 0 },
    yAxisWidth: 38,
    secondaryWidth: 38,
    tickFont: 10,
    yTickCount: 6,
    strikeLabelPx: 48,
    levelFont: 9,
    levelGap: 22,
    legend: false,
    strikesCaption: false,
    defaultStrikes: 41,
};

/** `boxWidth` is the width of the chart box in px; 0 (not measured yet) is the wide layout. */
export function chartLayout(boxWidth: number): ChartLayout {
    return boxWidth > 0 && boxWidth < COMPACT_CHART_MAX_PX ? COMPACT : WIDE;
}

/**
 * Axis number for the narrow layout, at most 4 characters plus the sign: 21.41M -> 21M, 7.17M -> 7.2M,
 * -830.16K -> -830K, 0 -> 0. `signed` adds the plus of the Net GEX axis.
 */
export function fmtAxisShort(v: number, signed: boolean = false): string {
    if (isNaN(v)) return '';
    const a = Math.abs(v);
    const units: Array<[number, string]> = [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K'], [1, '']];
    let text = '0';
    for (let i = 0; i < units.length; i++) {
        const [div, suffix] = units[i];
        if (a < div && i < units.length - 1) continue;
        const n = a / div;
        // 999.6K rounds to 1000K: show it in the next unit instead
        if (Math.round(n) >= 1000 && i > 0) { text = '1' + units[i - 1][1]; break; }
        const s = n >= 9.95 ? String(Math.round(n)) : n.toFixed(1).replace(/\.0$/, '');
        text = s + (s === '0' ? '' : suffix);
        break;
    }
    if (text === '0') return '0';
    return (v < 0 ? '-' : signed ? '+' : '') + text;
}

/**
 * The strike range a narrow chart opens with: `count` strikes centred on the spot, so the bars near the price are
 * wide enough to read instead of the whole chain squeezed into one spike. Null (keep the whole chain) when the spot
 * is unknown or the chain has no more than `count` strikes. `strikes` must be sorted; half a strike gap is added on
 * each side so the edge bars are not cut.
 */
export function spotWindow(strikes: readonly number[], spot: number | null, count: number): [number, number] | null {
    if (spot === null || isNaN(spot) || count < 2 || strikes.length <= count) return null;
    let nearest = 0;
    for (let i = 1; i < strikes.length; i++) if (Math.abs(strikes[i] - spot) < Math.abs(strikes[nearest] - spot)) nearest = i;
    const half = Math.floor(count / 2);
    const lo = Math.max(0, Math.min(strikes.length - count, nearest - half));
    const hi = lo + count - 1;
    const pad = (strikes[hi] - strikes[lo]) / (count - 1) / 2;
    return [strikes[lo] - pad, strikes[hi] + pad];
}
