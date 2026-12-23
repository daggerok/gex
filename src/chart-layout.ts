/**
 * Sizes of the GEX chart for the width of its box and the size of the screen. A phone (portrait or landscape) gets the
 * narrow layout: with the desktop sizes (two 64 px value columns, a 110 px strip under the axis for the level labels,
 * a legend, a caption row) the plot was left less than half of the card (owner 2026-12-02: "we need less empty space on
 * phone! we must use as much space as possible", "no matter if its album or book view"). The narrow layout gives that
 * space back to the plot: short axis labels in narrow columns, smaller fonts, the level labels inside the plot along
 * their lines, the Net GEX and AG captions in the button row, no legend and no "Strikes" caption.
 */
export interface ChartLayout {
    /** Narrow (phone) layout. */
    compact: boolean;
    margin: { top: number; right: number; bottom: number; left: number };
    /** Width of the Net GEX (left) and AG (right) value columns. */
    yAxisWidth: number;
    /** Width of the shared counts / ratio column while one of those metrics is on. */
    secondaryWidth: number;
    /** Height of the strike axis band under the plot. */
    xAxisHeight: number;
    /** Font size of the axis numbers. */
    tickFont: number;
    /** Candidate number of Net GEX axis labels. */
    yTickCount: number;
    /** Screen width one strike label needs, the number of X labels comes from it. */
    strikeLabelPx: number;
    /** Font size of the level labels, and the distance of the rotated labels from the axis line. */
    levelFont: number;
    levelGap: number;
    /** 'below': rotated 45 degrees under the strike axis; 'inside': vertical along the level line at the top of the plot. */
    levelLabels: 'below' | 'inside';
    /** Two level labels closer than this many px share one text. */
    levelLabelMinGapPx: number;
    /** The series legend above the plot. */
    legend: boolean;
    /** The "Strikes" caption inside the plot. */
    strikesCaption: boolean;
    /** Strikes shown around the spot when the ticker has no saved zoom; 0 = the whole chain. */
    defaultStrikes: number;
}

/** Chart boxes narrower than this use the narrow layout (a phone in portrait, also in full screen). */
export const COMPACT_CHART_MAX_PX = 520;

/** A screen whose short side is below this is a phone: the narrow layout also in landscape, where the box is wide. */
export const PHONE_SHORT_SIDE_MAX_PX = 520;

/** True for a phone screen in either orientation (the short side of the window). */
export function isPhoneScreen(width: number, height: number): boolean {
    return width > 0 && height > 0 && Math.min(width, height) < PHONE_SHORT_SIDE_MAX_PX;
}

const WIDE: ChartLayout = {
    compact: false,
    margin: { top: 24, right: 16, bottom: 110, left: 8 },
    yAxisWidth: 64,
    secondaryWidth: 100,
    xAxisHeight: 30,
    tickFont: 12,
    yTickCount: 8,
    strikeLabelPx: 70,
    levelFont: 10,
    levelGap: 28,
    levelLabels: 'below',
    levelLabelMinGapPx: 18,
    legend: true,
    strikesCaption: true,
    defaultStrikes: 0,
};

const COMPACT: ChartLayout = {
    compact: true,
    // top: half of the top axis label; bottom: nothing under the strike numbers, the level labels are inside the plot
    margin: { top: 6, right: 0, bottom: 0, left: 0 },
    yAxisWidth: 34,
    secondaryWidth: 34,
    xAxisHeight: 18,
    tickFont: 10,
    yTickCount: 6,
    strikeLabelPx: 44,
    levelFont: 9,
    levelGap: 0,
    levelLabels: 'inside',
    levelLabelMinGapPx: 11,
    legend: false,
    strikesCaption: false,
    defaultStrikes: 41,
};

/** About this many px per strike when a phone chart opens around the spot: bars stay readable, the window fills the width. */
const PX_PER_DEFAULT_STRIKE = 9;

/**
 * `boxWidth` is the width of the chart box in px, 0 (not measured yet) is the wide layout. `phone` (isPhoneScreen) makes
 * a wide box compact too: a phone in landscape. The strikes a compact chart opens on grow with the box width, 21 to 81.
 */
export function chartLayout(boxWidth: number, phone: boolean = false): ChartLayout {
    if (boxWidth <= 0 || (boxWidth >= COMPACT_CHART_MAX_PX && !phone)) return WIDE;
    const strikes = Math.max(21, Math.min(81, Math.round(boxWidth / PX_PER_DEFAULT_STRIKE)));
    return { ...COMPACT, defaultStrikes: strikes % 2 === 0 ? strikes + 1 : strikes };
}

/**
 * CSS height of the chart box on a phone: the small viewport height (`svh`, the window with Safari's bars shown, so the
 * box does not jump while they hide on scroll) minus the sticky top bar (0 when it scrolls away), the button row and the
 * card frame, so the card fills the screen once scrolled to. Never below `minPx`.
 */
export function phoneChartHeight(topBarH: number, chromeH: number, minPx: number = 200): string {
    const minus = Math.max(0, Math.round(topBarH + chromeH));
    return `max(${minPx}px, calc(100svh - ${minus}px))`;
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

/** Trading sessions in a month: the OPEX days are one month apart, so this many bars are the distance of two OPEX verticals. */
export const SESSIONS_PER_MONTH = 21;

/** How the OPEX marks of the Chart thin out as the candles get dense (src/chart-primitives.ts PriceSegments and DayMarks). */
export interface OpexDensity {
    /** a past OPEX vertical carries its date pill ("Mar 20") */
    datePills: boolean;
    /** opacity of the past OPEX verticals */
    verticalAlpha: number;
    /** a taken OPEX low or high segment shorter than this many px is not drawn (an untaken one always is) */
    minTakenPx: number;
}

/** Two OPEX verticals need about this many px between them for a date pill ("Mar 20" in 10 px type plus a gap). */
export const OPEX_DATE_PILL_MIN_PX = 44;

/**
 * The OPEX marks for `pxPerMonth` px between two OPEX verticals (bar spacing x SESSIONS_PER_MONTH): date pills only when the
 * verticals are at least OPEX_DATE_PILL_MIN_PX apart, fainter verticals below 12 px (the All range, ten years, about 120 OPEX
 * days), taken segments shorter than 4 px left out. Pure.
 */
export function opexDensity(pxPerMonth: number): OpexDensity {
    return { datePills: pxPerMonth >= OPEX_DATE_PILL_MIN_PX, verticalAlpha: pxPerMonth < 12 ? 0.25 : 0.55, minTakenPx: 4 };
}
