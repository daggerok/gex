/// <reference lib="esnext" />
// ---------------------------------------------------------------------------
// GEX level colors - shared by the GEX tab (Key Levels card + recharts
// reference lines) and the Chart tab's lightweight-charts price lines (plan sections
// 8.1 / 8.2) so both tabs use the exact same color per level.
//
// `hex` is for chart libraries that take raw colors (recharts and
// lightweight-charts). `dot` is the matching Tailwind class for
// HTML swatches; class names are spelled out literally so Tailwind's source
// scanner picks them up. Values follow the original Tab 2 design.
// ---------------------------------------------------------------------------

/**
 * `gammaFlip` is the single collapsed Gamma Flip value (GexLevels.gammaFlip),
 * used by BOTH ChartView.tsx (the Chart tab's lightweight-charts price lines)
 * AND GexView.tsx (the GEX tab's toggleable/colorable Key Levels panel) - a
 * short-lived adaptive gammaFlipPos/gammaFlipNeg dual-display mechanism in
 * GexView.tsx was removed; Gamma Flip is now one plain Key Level everywhere,
 * same as Max Net GEX/Min Net GEX/Max Pain.
 *
 * Resistance 1.5 / Support 1.5 (`maxNetGex1_5`/`minNetGex1_5`) existed briefly
 * between the primary wall and the distance-filtered `netGexPlus`/`netGexMinus`
 * (one shade lighter than `maxNetGex`/`minNetGex`, one shade darker than
 * `netGexPlus`/`netGexMinus`) but were removed entirely - the user found them not
 * working out after shipping them (see GexView.tsx's ALL_LEVEL_KEYS doc
 * comment, and the corresponding math/field removal in src/gex.ts/
 * src/types.ts, done in a separate PR).
 */
export type GexLevelKey = 'maxNetGex' | 'netGexPlus' | 'gammaFlip' | 'zeroGex' | 'minNetGex' | 'netGexMinus' | 'sumNetGexPlus' | 'sumNetGexMinus' | 'maxPain' | 'maxAbsGamma' | 'opexLow' | 'opexHigh' | 'sigma' | 'spot';

/** Every level key with ONE price in GexLevels (`levels[key]` is a number or null). `sigma` is a ladder of six strikes
 *  (GexLevels.sigma), `opexLow` and `opexHigh` the low and the high of the last OPEX day (GexLevels.opex), read through
 *  their own helpers in level-prefs.ts. */
export type PriceLevelKey = Exclude<GexLevelKey, 'sigma' | 'opexLow' | 'opexHigh'>;

export interface GexLevelColor {
    hex: string;
    dot: string;
}

export const GEX_LEVEL_COLORS: Record<GexLevelKey, GexLevelColor> = {
    maxNetGex: { hex: '#089981', dot: 'bg-[#089981]' },  // TradingView's default up green (owner 2026-10-25, was green-500)
    netGexPlus: { hex: '#86efac', dot: 'bg-green-300' },  // green-300 (Net GEX+)
    gammaFlip: { hex: '#a78bfa', dot: 'bg-violet-400' }, // violet-400
    zeroGex: { hex: '#d946ef', dot: 'bg-fuchsia-500' }, // fuchsia-500 (Zero GEX, the owner's per-strike sign change; violet is the Gamma Flip)
    minNetGex: { hex: '#f23645', dot: 'bg-[#f23645]' },  // TradingView's default down red (owner 2026-10-25, was red-500)
    netGexMinus: { hex: '#fca5a5', dot: 'bg-red-300' },     // red-300 (Net GEX-)
    sumNetGexPlus: { hex: '#22d3ee', dot: 'bg-cyan-400' },  // cyan-400
    sumNetGexMinus: { hex: '#f472b6', dot: 'bg-pink-400' },   // pink-400
    maxPain: { hex: '#facc15', dot: 'bg-yellow-400' },   // yellow-400
    maxAbsGamma: { hex: '#60a5fa', dot: 'bg-blue-400' }, // blue-400 (the AG series is blue too)
    // OPEX low and OPEX high (from the candles, not from the chain; src/opex.ts), two levels with their own colours (owner
    // 2026-12-07: "Opex Highs and Opex Lows should have different colors"): readable on the white and the slate-800 card
    // (3:1 or more, gex-colors.test.ts), apart from every other level, metric and custom colour, never the sign colours
    opexLow: { hex: '#dc2626', dot: 'bg-red-600' },      // red-600 (owner 2026-12-07: "some reddish color"; was lime-600 in PR 290), dotted on the Chart
    opexHigh: { hex: '#0891b2', dot: 'bg-cyan-600' },    // cyan-600
    // Sigma levels (all six, both modes): one grey, readable on the white and the dark card (owner 2026-10-25: grey and
    // dotted, 1σ / 2σ / 3σ told apart by their labels only)
    sigma: { hex: '#64748b', dot: 'bg-slate-500' },     // slate-500
    spot: { hex: '#f59e0b', dot: 'bg-amber-500' },       // amber-500
};

/**
 * Absolute Gamma dots on the GEX chart (owner 2026-10-25, "AG dots v3", replaces the sign-coloured v2 dots): every strike
 * on the AG line gets a hollow RING - stroke in the Absolute Gamma line colour (`metricColors.absoluteGamma`, so it follows
 * a custom colour), no fill, so the bar or the card shows through. The dots no longer carry the Net GEX sign. Only the
 * ring of the hovered (active) dot takes a theme token: a high-contrast stroke readable on that theme's card
 * (white / slate-800) whatever the AG colour is.
 */
export const AG_DOT_HOVER_RING: Readonly<Record<'light' | 'dark', string>> = {
    light: '#0f172a', // slate-900
    dark: '#f8fafc', // slate-50
};

/** The OPEX days on the Chart (the verticals and the next-OPEX pill, DayMarks): one neutral colour, neither the OPEX low nor
 *  the OPEX high one, drawn while either of the two levels is on. */
export const OPEX_DAY_COLOR = '#64748b'; // slate-500

/** Text on the OPEX day-mark pills of the Chart (DayMarks, filled with OPEX_DAY_COLOR): white (4.8:1 on slate-500). */
export const OPEX_MARK_TEXT = '#ffffff';

/** Stroke width of the AG rings, in px (owner: ~1.5-2 px, readable in both themes). */
export const AG_DOT_STROKE_WIDTH = 1.75;

/**
 * The Board's trophy cups (owner 2026-10-26, replaces the blue peak dots BOARD_PEAK_DOT): a GOLD cup marks each column's
 * peak, a SILVER cup its runner-up (components/CupIcon.tsx). Light and dark values per theme. Contrast of the cup against
 * what it sits on (WCAG 1.4.11 asks 3:1 for graphics; base, green peak tint, red peak tint, ATM tint), checked in
 * gex-colors.test.ts: light gold #a17a00 3.96 / 3.29 / 3.17 / 3.36, light silver slate-500 4.76 / 3.95 / 3.81 / 4.03 (the
 * suggested #d4a017 and #8a94a6 measured 1.90-2.38 and 2.45-3.06 on white and the tints, too faint); dark gold #f5c542
 * 11.01 / 9.02 / 9.62 / 6.07, dark silver slate-300 12.02 / 9.85 / 10.51 / 6.63.
 */
export const BOARD_CUP: Readonly<Record<'gold' | 'silver', Readonly<Record<'light' | 'dark', string>>>> = {
    gold: { light: '#a17a00', dark: '#f5c542' },
    silver: { light: '#64748b', dark: '#cbd5e1' }, // slate-500 / slate-300
};

/** Lines the user adds to the Chart tab with a right click (not a GEX level, so it has no GexLevelKey). */
export const CUSTOM_LEVEL_COLOR: GexLevelColor = { hex: '#38bdf8', dot: 'bg-sky-400' }; // sky-400

/** Bar fills for the GEX tab: call-side (positive) vs put-side (negative).
 *  Used by the signed netGex pos/neg stacked bars. */
export const GEX_BAR_COLORS = {
    call: '#089981', // TradingView's default up green (owner 2026-10-25, was green-500 #22c55e)
    put: '#f23645',  // TradingView's default down red (owner 2026-10-25, was red-500 #ef4444)
} as const;

/**
 * Per-metric bar colors for the OI/Volume grouped-bar overlay (multi-metric
 * chart, section 8.1): call side stays green, put side stays red (same
 * convention as GEX_BAR_COLORS), with OI the solid shade and Volume the
 * lighter shade so the two are distinguishable when both are shown at once -
 * reuses the exact green-300/red-300 already defined above for
 * netGexPlus/netGexMinus, instead of inventing new colors.
 */
export const GEX_METRIC_COLORS: Record<'callOi' | 'putOi' | 'callVolume' | 'putVolume', string> = {
    callOi: '#22c55e',                            // green-500 (kept when the default sign green became #089981)
    callVolume: GEX_LEVEL_COLORS.netGexPlus.hex,  // green-300
    putOi: '#ef4444',                             // red-500 (kept when the default sign red became #f23645)
    putVolume: GEX_LEVEL_COLORS.netGexMinus.hex,    // red-300
};

// ---------------------------------------------------------------------------
// USER-CUSTOMIZABLE PER-METRIC CHART COLORS (GEX tab multi-metric bar chart).
// Lets the user override the bar color for each of the 6 series (Net GEX
// positive/negative + the 4 OI/Volume metrics) via a color picker. Persisted
// in its own dedicated localStorage key rather than folded into the shared
// `Settings` object/`SETTINGS_KEY` blob (see settings-store.ts): `Settings` is
// loaded/saved as one object there, and this is a small, independent,
// GEX-chart-only preference - a separate key avoids coupling its shape (and
// any future additions to it) to unrelated settings migrations. Every
// localStorage access is wrapped in try/catch, matching this app's existing
// convention (settings-store.ts's cacheGet/cacheSet/loadSettings/saveSettings).
// ---------------------------------------------------------------------------

export interface MetricColorSet {
    netGexPos: string;
    netGexNeg: string;
    /** Absolute Gamma (AG) - single unsigned series, its own secondary Y
     *  axis, rendered as a filled area rather than bars (GexView.tsx). A
     *  blue not already used by any other metric/level, so AG's area reads
     *  as visually distinct from every signed call(green)/put(red) bar. */
    absoluteGamma: string;
    callOi: string;
    putOi: string;
    callVolume: string;
    putVolume: string;
    /** Per-strike put/call ratio lines, each on the shared ratio axis. */
    pcRatioOi: string;
    pcRatioVolume: string;
}

/** Defaults mirror today's hardcoded chart colors exactly. */
export const DEFAULT_METRIC_COLORS: MetricColorSet = {
    netGexPos: GEX_BAR_COLORS.call,
    netGexNeg: GEX_BAR_COLORS.put,
    absoluteGamma: '#3b82f6', // blue-500
    callOi: GEX_METRIC_COLORS.callOi,
    putOi: GEX_METRIC_COLORS.putOi,
    callVolume: GEX_METRIC_COLORS.callVolume,
    putVolume: GEX_METRIC_COLORS.putVolume,
    pcRatioOi: '#14b8a6',     // teal-500
    pcRatioVolume: '#f97316', // orange-500
};

export const METRIC_COLORS_KEY = 'gex.metricColors.v1';

/** Load custom metric colors from localStorage, merged over the defaults
 *  (forward-compatible: a stored blob missing a key, or from an older
 *  shape, still yields a complete, valid MetricColorSet). */
export function loadMetricColors(): MetricColorSet {
    try {
        const raw = localStorage.getItem(METRIC_COLORS_KEY);
        if (!raw) return { ...DEFAULT_METRIC_COLORS };
        const parsed = JSON.parse(raw);
        return { ...DEFAULT_METRIC_COLORS, ...parsed };
    } catch {
        return { ...DEFAULT_METRIC_COLORS };
    }
}

/** Persist custom metric colors to localStorage (best-effort; ignores quota/
 *  serialization errors, same convention as settings-store.ts's saveSettings). */
export function saveMetricColors(colors: MetricColorSet): void {
    try { localStorage.setItem(METRIC_COLORS_KEY, JSON.stringify(colors)); } catch { /* ignore */ }
}

// ---------------------------------------------------------------------------
// USER-CUSTOMIZABLE PER-LEVEL CHART COLORS (GEX tab Key Levels toggle+color
// panel). Exact same pattern as MetricColorSet above, covering every
// GexLevelKey including the plain `gammaFlip` entry: GexView.tsx treats
// Gamma Flip as one ordinary toggleable/colorable Key Level now (the earlier
// gammaFlipPos/gammaFlipNeg dual-display mechanism was removed), so it needs
// its own persisted color/selection state exactly like every other level.
// `spot` WAS excluded too (it used to always be drawn, un-toggleable) but is
// now a toggleable/colorable Key Level like the rest - it's the reference
// point every other level's position is read relative to, which is reason
// enough to let the user show/hide and recolor it the same way. A dedicated
// localStorage key (not METRIC_COLORS_KEY) keeps this independent of the
// metric-color blob, same reasoning as that key's own comment above.
// ---------------------------------------------------------------------------

export type LevelColorSet = Record<GexLevelKey, string>;

/** Defaults mirror today's hardcoded GEX_LEVEL_COLORS hex values exactly. */
export const DEFAULT_LEVEL_COLORS: LevelColorSet = {
    maxNetGex: GEX_LEVEL_COLORS.maxNetGex.hex,
    netGexPlus: GEX_LEVEL_COLORS.netGexPlus.hex,
    gammaFlip: GEX_LEVEL_COLORS.gammaFlip.hex,
    zeroGex: GEX_LEVEL_COLORS.zeroGex.hex,
    minNetGex: GEX_LEVEL_COLORS.minNetGex.hex,
    netGexMinus: GEX_LEVEL_COLORS.netGexMinus.hex,
    sumNetGexPlus: GEX_LEVEL_COLORS.sumNetGexPlus.hex,
    sumNetGexMinus: GEX_LEVEL_COLORS.sumNetGexMinus.hex,
    maxPain: GEX_LEVEL_COLORS.maxPain.hex,
    maxAbsGamma: GEX_LEVEL_COLORS.maxAbsGamma.hex,
    opexLow: GEX_LEVEL_COLORS.opexLow.hex,
    opexHigh: GEX_LEVEL_COLORS.opexHigh.hex,
    sigma: GEX_LEVEL_COLORS.sigma.hex,
    spot: GEX_LEVEL_COLORS.spot.hex,
};

export const LEVEL_COLORS_KEY = 'gex.levelColors.v1';

/** Level keys renamed (callWall -> maxNetGex, ... on 2026-10-07; the one `opex` level split into `opexLow` and `opexHigh`
 *  on 2026-12-07): colors saved under an old key are carried over to the new key(s) so users keep their picks. */
export const LEGACY_LEVEL_COLOR_KEYS: Readonly<Record<string, GexLevelKey | readonly GexLevelKey[]>> = {
    callWall: 'maxNetGex',
    putWall: 'minNetGex',
    callWall2: 'netGexPlus',
    putWall2: 'netGexMinus',
    gammaRangeHigh: 'sumNetGexPlus',
    gammaRangeLow: 'sumNetGexMinus',
    opex: ['opexLow', 'opexHigh'],
};

/** The default colour of the old single `opex` level (lime-400, PR 288). saveLevelColors writes the full set, so most users
 *  have it stored without ever picking it: stored as is, it is not a choice and the two new levels take their own defaults. */
export const OLD_OPEX_DEFAULT_COLOR = '#a3e635';

/** The default colour of OPEX Low in PR 290 (lime-600), replaced by red-600 the same day: stored as is, it is not a choice either. */
export const OLD_OPEX_LOW_DEFAULT_COLOR = '#65a30d';

/** Merges saved colors over the defaults, mapping legacy keys to their new names
 *  (a value saved under the new key wins over one under the legacy key; an `opex` colour still at its old default is not
 *  carried over, nor an `opexLow` still at its PR 290 default lime). */
export function mergeLevelColors(parsed: unknown): LevelColorSet {
    const out: LevelColorSet = { ...DEFAULT_LEVEL_COLORS };
    if (!parsed || typeof parsed !== 'object') return out;
    const saved = parsed as Record<string, unknown>;
    for (const [oldKey, newKeys] of Object.entries(LEGACY_LEVEL_COLOR_KEYS)) {
        const value = saved[oldKey];
        if (typeof value !== 'string') continue;
        if (oldKey === 'opex' && value.toLowerCase() === OLD_OPEX_DEFAULT_COLOR) continue;
        for (const newKey of typeof newKeys === 'string' ? [newKeys] : newKeys) out[newKey] = value;
    }
    for (const key of Object.keys(DEFAULT_LEVEL_COLORS) as GexLevelKey[]) {
        const value = saved[key];
        if (typeof value !== 'string') continue;
        if (key === 'opexLow' && value.toLowerCase() === OLD_OPEX_LOW_DEFAULT_COLOR) continue;
        out[key] = value;
    }
    return out;
}

/** Load custom level colors from localStorage, merged over the defaults
 *  (forward-compatible, same convention as loadMetricColors). */
export function loadLevelColors(): LevelColorSet {
    try {
        const raw = localStorage.getItem(LEVEL_COLORS_KEY);
        if (!raw) return { ...DEFAULT_LEVEL_COLORS };
        return mergeLevelColors(JSON.parse(raw));
    } catch {
        return { ...DEFAULT_LEVEL_COLORS };
    }
}

/** Persist custom level colors to localStorage (best-effort, same convention
 *  as saveMetricColors). */
export function saveLevelColors(colors: LevelColorSet): void {
    try { localStorage.setItem(LEVEL_COLORS_KEY, JSON.stringify(colors)); } catch { /* ignore */ }
}
