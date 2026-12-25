/// <reference lib="esnext" />
import * as React from 'react';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Area, Bar, CartesianGrid, ComposedChart, Legend, Line, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { attachLongPress } from '../long-press';
import { FullscreenButton } from '../components/FullscreenButton';
import { useFullscreen } from '../use-fullscreen';
import { Tip } from '../components/Tip';
import { LevelName, LevelStrike } from '../components/LevelCell';
import { levelTableRows } from '../level-rows';
import { useLevelsValuesSync } from '../use-levels-values-sync';
import { ToolbarRow } from '../components/ToolbarRow';
import { canPanRange, chartKeyAction, panRangeBy, pinchRange, recordEscape, RESET_ALL_EVENT, strikeTicks } from '../zoom-pan';
import { clampYPan, panScaledDomain, scaleDomain, stepYZoom, yPanLimits, zoomYKeepCenter, Y_PAN_STEP, Y_ZOOM_MIN } from '../y-zoom';
import { isWheelNotch, panByViewShare, PAN_VIEW_SHARE, RESET_ANIM_MS, wheelZoomFactor, ZOOM_ANIM_MS, ZOOM_STEP_FACTOR, zoomAround, zoomByFactor } from '../zoom-smooth';
import { useRangeMotion } from '../use-range-motion';
import { prefersReducedMotion } from '../reduced-motion';
import { barWidthPx, typicalStrikeStep } from '../bar-width';
import { netGexBarShape } from '../components/NetGexBar';
import { AXIS_NEUTRAL, countAxisColor, netGexAxisColor, ratioAxisColor } from '../axis-colors';
import { FadePresence } from '../components/FadePresence';
import { CustomLevelEditor, type LevelDraft } from '../components/CustomLevelEditor';
import { ToggleChip } from '../components/ToggleChip';
import { ALL_LEVEL_KEYS, DEFAULT_SELECTED_LEVELS, gammaFlipUnavailableText, levelLabelItems, LEVEL_CHART_LABEL_KEY, LEVEL_LABEL_KEY, LEVEL_TOOLTIP_KEY, levelPrice, resetLevelPrefs, setLevelColor, sigmaLines, sigmaMode, toggleLevel, useLevelPrefs, zeroGexDisplay, type ToggleableLevelKey } from '../level-prefs';
import { HelpButton } from '../components/HelpButton';
import { GEX_HELP_KEYS } from '../help-texts';
import { axisDragScale, dragYZoom } from '../axis-drag';
import { AxisDragZone, type AxisDrag } from '../components/AxisDragZone';
import { AG_AREA_CLASS, agActiveDotRenderer, agDotRenderer, agHolesStyle, agRingIds } from '../components/AgRings';
import { DEFAULT_GEX_METRICS, GEX_METRICS, netGexView, resetMetricColors, useMetricColors, type GexMetric } from '../metric-prefs';
import { isApplePlatform, levelColorOf, nearestStrike, defaultLevelName, proposeLevelColor } from '../custom-levels';
import { loadChartZooms, saveChartZooms, withZoom, zoomFor } from '../chart-zoom-store';
import { chartLayout, fmtAxisShort, phoneChartHeight, spotWindow, type ChartLayout } from '../chart-layout';
import { fitRows, sameRange, SPOT_VIEW_HALF_PCT, spotViewWindow } from '../spot-view';
import { usePhoneScreen } from '../use-phone-screen';
import { customLevelsLocked, useCustomLevels } from '../use-custom-levels';
import { groupLevelLabels, groupNearLevelLabels, labelLayout, LEVEL_LABEL_SEPARATOR, type LevelLabelGroup, type LevelLabelItem } from '../level-labels';
import { computeOiVolumeTotals, computePCRatio, gexBarHalves, pcRatioByStrike, sumAbsGamma, trimZeroBoundaries } from '../gex';
import {
    AG_DOT_HOVER_RING, CUSTOM_LEVEL_COLOR, DEFAULT_LEVEL_COLORS, DEFAULT_METRIC_COLORS, GEX_LEVEL_COLORS, loadLevelColors, loadMetricColors, saveLevelColors, saveMetricColors,
    type GexLevelKey, type LevelColorSet, type MetricColorSet,
} from '../gex-colors';
import { useI18n } from '../i18n';
import { opexDate, opexSideLabel, opexSideText } from '../opex-view';
import { accentOf, useDarkClass } from '../theme';
import type { DataProvider, GexLevels, GexPoint, OptionQuote, Settings } from '../types';
import { fmt, fmtCompact, fmtInt, fmtSignedCompact } from '../utils';
import { watchScrollFade } from '../scroll-fade';

// ============================================================================
// GEX VIEW (Tab 2) - plan section 8.1 (`agentic-workspace docs/repos/gex/spec-gex-app.md`). A pure consumer of chain data App already holds: it never
// fetches, and every number comes from src/gex.ts (rule R1) - this file only
// selects which quotes to pass in and formats the results.
// ============================================================================

export type { GexMetric };
export { GEX_METRICS };
/** OI and Volume metrics: translucent areas on their own shared counts axis (like AG, other colors). */
type CountMetric = 'callOi' | 'putOi' | 'callVolume' | 'putVolume';
/** Per-strike put/call ratio lines on their own ratio axis. */
type RatioMetric = 'pcRatioOi' | 'pcRatioVolume';
/** Per-strike ratios above this are drawn at the cap (the hover shows the real value). */
const RATIO_PLOT_CAP = 5;

/** The GexPoint (src/gex.ts/src/types.ts) field a metric plots. Identical to
 *  the metric's own name for every metric except 'absoluteGamma', whose
 *  value lives in GexPoint's `absGamma` field - that field keeps its shorter
 *  math-layer name (matching callGex/putGex/netGex) while the toggle UI/
 *  settings persistence spells the metric out in full for clarity. Used
 *  anywhere a GexPoint field needs to be read generically by metric name
 *  (trimZeroBoundaries' `keys`, the hover-tooltip's per-row value lookup).  */
const metricDataKey = (m: GexMetric): keyof GexPoint => (m === 'absoluteGamma' ? 'absGamma' : m === 'pcRatioOi' ? 'putOi' : m === 'pcRatioVolume' ? 'putVolume' : m);

export interface GexViewProps {
    settings: Settings;
    provider: DataProvider;
    /** Symbol of the loaded chain ('' when nothing is loaded). */
    symbol: string;
    /** Spot the levels were computed with (App spot, or parity estimate). */
    spot: number | null;
    spotIsEstimated: boolean;
    /** Quotes of selectedExps (from App's shared useGexLevels slice). */
    quotes: OptionQuote[];
    /** Shared GexLevels computed ONCE in App (also drawn by the Chart tab). */
    levels: GexLevels | null;
    /** No open interest and no volume for any selected quote: a message instead of the chart, "n/a" instead of zeros. */
    oiUnknown: boolean;
    /** True when `symbol` is a futures-priced volatility index (VIX, VXN).
     *  This tab shows a "not supported" message instead of GEX numbers ONLY
     *  when `levels` is also null (toggle off, or Black-76 pricing failed for
     *  every selected quote) - see useGexLevels' doc comment. When real
     *  per-quote-forward levels ARE available, this only adds a small note
     *  clarifying they're futures-terms-based, not spot-based. */
    isFuturesPriced: boolean;
    /** Shared with Desk and Chart (one picker in main.tsx's panel, not an
     *  independent copy) - read here only to reset zoom when it changes. */
    selectedExps: string[];
    /** Non-empty; defaults to ['netGex'] (main.tsx), matching the old single-select default. */
    metrics: GexMetric[];
    setMetrics: (metrics: GexMetric[]) => void;
}

/**
 * Custom <ReferenceLine> label renderer (Part 3, revised): rotates a Key
 * Level's chart label -45deg and hangs it BELOW the chart's X-axis, with the
 * label's LAST character anchored right at the level's own strike/X-axis
 * tick position and the rest of the text trailing down-and-to-the-left from
 * there - same diagonal slant and the same bottom-left-to-top-right READING
 * direction as before, just relocated: it now reads as a label hanging off
 * the axis tick rather than one sitting above the bars. This replaced an
 * earlier version that anchored near the TOP of the plot area instead (see
 * git history) - the user found that placement visually cluttered the bars
 * themselves (diagonal labels sitting on top of the chart's own data), and
 * wanted them moved below the X-axis instead, like a chart library's rotated
 * axis-tick labels, just one per Key Level rather than one per axis tick.
 *
 * recharts hands a vertical <ReferenceLine>'s label render function a
 * `viewBox` whose `x` is this line's own pixel column, whose `y` is the TOP
 * of the whole plot area, and whose `height` is the plot area's height (see
 * recharts' ReferenceLine.getVerticalLineEndPoints + Label's
 * CartesianLabelContextProvider: a vertical line's rect is {x: coord, y:
 * plotTop, width: 0, height: plotHeight}) - so `viewBox.y + viewBox.height`
 * is the BOTTOM of the plot area, i.e. the X axis line itself. `BOTTOM_GAP`
 * (28px) clears recharts' own numeric X-axis tick labels (the "7,320" etc.
 * strike numbers already rendered just below the axis, ~18-20px tall at this
 * chart's 11px tick font) before the diagonal label starts, so the two don't
 * visually collide. The chart container's own `margin.bottom` was widened
 * (see its usage site) to make room for this - a vertical <ReferenceLine>'s label is
 * rendered as a sibling layer of the plotted bars, not inside their clipped
 * group, so it is NOT clipped by the chart's own plot-area clipPath, but it
 * IS clipped by the SVG/<ResponsiveContainer>'s own bottom edge if the chart
 * isn't given enough total height via `margin.bottom` to draw into -
 * verified live (Playwright) that widening `margin.bottom` alone is
 * sufficient, no clipPath workaround needed.
 *
 * EVERY label anchors at the exact same offset below the axis (no
 * per-level stagger, same reasoning as the original top-anchored version
 * this replaces) - only each level's own strike (X position) and the -45deg
 * rotation keep labels apart. Same accepted limitation as before: two levels
 * whose strikes sit very close together can still have their diagonal labels
 * overlap - individually readable, just closer together.
 *
 * `textAnchor="end"` (flipped from the old version's `"start"`) is what
 * moves the ANCHORED character from the first to the last: with the same
 * `rotate(-45 ${x} ${y})` pivot, the text before the anchor now extends in
 * the LOCAL -x direction (characters precede the anchor for `text-anchor:
 * end`), which the same -45deg rotation sends down-and-to-the-left on
 * screen - verified live (Playwright screenshot, see the PR) that this
 * reads correctly (last character at the axis tick, trailing down-left),
 * not assumed from the transform math alone.
 */
function renderRotatedLevelLabel(group: LevelLabelGroup, layout: Pick<ChartLayout, 'levelFont' | 'levelGap'>) {
    return (props: { viewBox?: { x?: number; y?: number; height?: number } }) => {
        const vx = props.viewBox?.x;
        const vy = props.viewBox?.y;
        const vh = props.viewBox?.height;
        if (vx == null || vy == null || vh == null) return <React.Fragment />;
        const BOTTOM_GAP = layout.levelGap; // clears recharts' own numeric X-axis tick labels below the axis line
        const x = vx + 4;
        const y = vy + vh + BOTTOM_GAP;
        // Levels on the same price share one label (see level-labels.ts): one line
        // "A + B" when it is short enough, otherwise one level per line, each in
        // its own color. The extra lines are offset in the ROTATED frame, so they
        // stack perpendicular to the text direction and never overlap.
        const LINE_HEIGHT = layout.levelFont + 2;
        if (labelLayout(group) === 'inline') {
            return (
                <text x={x} y={y} transform={`rotate(-45 ${x} ${y})`} fontSize={layout.levelFont} textAnchor="end">
                    {group.items.map((item, i) => (
                        <React.Fragment key={item.key}>
                            {i > 0 && <tspan fill="#94a3b8">{LEVEL_LABEL_SEPARATOR}</tspan>}
                            <tspan fill={item.color}>{item.text}</tspan>
                        </React.Fragment>
                    ))}
                </text>
            );
        }
        return (
            <g transform={`rotate(-45 ${x} ${y})`}>
                {group.items.map((item, i) => (
                    <text key={item.key} x={x} y={y + i * LINE_HEIGHT} fill={item.color} fontSize={layout.levelFont} textAnchor="end">
                        {item.text}
                    </text>
                ))}
            </g>
        );
    };
}

/** Rough width of one character of the level labels, as a share of the font size, to tell whether a label fits. */
const LABEL_CHAR_EM = 0.58;

/**
 * Level label of the phone layout (`levelLabels: 'inside'`): vertical text along the level's own line, read from bottom
 * to top, starting at the top of the plot, so the strip under the strike axis that the rotated labels need is not there
 * at all and the plot gets that height. A halo in the card color (`.gex-level-halo`, index.css) keeps the text readable
 * over the bars. Levels on one price, or too close to print apart, share the label as on the wide chart; when "A + B"
 * is longer than the plot is high, each level gets its own column next to the line instead.
 */
function renderInsideLevelLabel(group: LevelLabelGroup, layout: Pick<ChartLayout, 'levelFont'>) {
    return (props: { viewBox?: { x?: number; y?: number; height?: number } }) => {
        const vx = props.viewBox?.x;
        const vy = props.viewBox?.y;
        const vh = props.viewBox?.height;
        if (vx == null || vy == null || vh == null) return <React.Fragment />;
        const f = layout.levelFont;
        const top = vy + 3;
        // the glyphs sit on the left of a -90 degree baseline: the anchor goes one font size right of the line
        const colX = (i: number) => vx + 1 + f * 0.85 + i * (f + 1);
        const joined = group.items.map((i) => i.text).join(LEVEL_LABEL_SEPARATOR);
        if (group.items.length < 2 || joined.length * f * LABEL_CHAR_EM <= vh - 6) {
            const x = colX(0);
            return (
                <text x={x} y={top} transform={`rotate(-90 ${x} ${top})`} fontSize={f} textAnchor="end" className="gex-level-halo">
                    {group.items.map((item, i) => (
                        <React.Fragment key={item.key}>
                            {i > 0 && <tspan fill="#94a3b8">{LEVEL_LABEL_SEPARATOR}</tspan>}
                            <tspan fill={item.color}>{item.text}</tspan>
                        </React.Fragment>
                    ))}
                </text>
            );
        }
        return (
            <g>
                {group.items.map((item, i) => {
                    const x = colX(i);
                    return (
                        <text key={item.key} x={x} y={top} transform={`rotate(-90 ${x} ${top})`} fill={item.color} fontSize={f} textAnchor="end" className="gex-level-halo">
                            {item.text}
                        </text>
                    );
                })}
            </g>
        );
    };
}

/** The level label renderer of the layout: rotated under the strike axis (wide) or along the line inside the plot (phone). */
const levelLabelRenderer = (group: LevelLabelGroup, layout: ChartLayout) =>
    layout.levelLabels === 'inside' ? renderInsideLevelLabel(group, layout) : renderRotatedLevelLabel(group, layout);

/** Height of the strip at the bottom of the plot, right above the X axis line, that holds the "Strikes" caption. */
const STRIKES_CAPTION_H = 20;

/** Heading style shared by the sidebar cards and the chart title. */
const HEADING_CLASS = 'text-base font-semibold text-slate-800 dark:text-slate-100';

/** Y axis tick renderer that colors every label with `colorOf(value)` (recharts' default tick
 *  is one color per axis). `format` is applied here because a custom tick bypasses tickFormatter. */
const coloredTick = (colorOf: (v: number) => string, format: (v: number) => string, placement?: { dx: number; anchor: 'start' | 'end' }, fontSize: number = 12) => (props: { x?: number | string; y?: number | string; payload?: { value?: unknown }; textAnchor?: string }) => {
    // recharts types x and y as number | string: coerce, so the dx offset is never a string concatenation
    const v = props.payload?.value;
    const x = Number(props.x);
    const y = Number(props.y);
    if (typeof v !== 'number' || props.x == null || props.y == null || !Number.isFinite(x) || !Number.isFinite(y)) return <React.Fragment />;
    return (
        <text x={x + (placement?.dx ?? 0)} y={y} dy="0.355em" textAnchor={placement?.anchor ?? (props.textAnchor as 'start' | 'middle' | 'end' | 'inherit' | undefined) ?? 'end'} fill={colorOf(v)} fontSize={fontSize}>
            {format(v)}
        </text>
    );
};

/** One icon set for every zoom button: heavy inline SVG strokes and solid heads painted with
 *  `currentColor`, so all of them share one style and follow the theme (the emoji did neither:
 *  some rendered in colored squares, the plus and minus were black on the dark theme). */
type ZoomIconKind = 'plus' | 'minus' | 'reset' | 'left' | 'right' | 'up' | 'down';
const ZOOM_ICON_SHAPES: Record<ZoomIconKind, React.ReactNode> = {
    plus: <path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" strokeWidth="2.6" />,
    minus: <path d="M5 12h14" fill="none" stroke="currentColor" strokeWidth="2.6" />,
    // two arrows chasing each other in a circle (a sync symbol)
    reset: (
        <>
            <path d="M5.6 9.6 A7 7 0 0 1 18.8 10.4" fill="none" stroke="currentColor" strokeWidth="2" />
            <path d="M18.4 14.4 A7 7 0 0 1 5.2 13.6" fill="none" stroke="currentColor" strokeWidth="2" />
            <polygon points="15.6,10 22,10 18.8,13.8" fill="currentColor" />
            <polygon points="2,14 8.4,14 5.2,10.2" fill="currentColor" />
        </>
    ),
    left: (<><path d="M20 12H9" fill="none" stroke="currentColor" strokeWidth="2.6" /><polygon points="3,12 11,5.5 11,18.5" fill="currentColor" /></>),
    right: (<><path d="M4 12h11" fill="none" stroke="currentColor" strokeWidth="2.6" /><polygon points="21,12 13,5.5 13,18.5" fill="currentColor" /></>),
    up: (<><path d="M12 20V9" fill="none" stroke="currentColor" strokeWidth="2.6" /><polygon points="12,3 5.5,11 18.5,11" fill="currentColor" /></>),
    down: (<><path d="M12 4v11" fill="none" stroke="currentColor" strokeWidth="2.6" /><polygon points="12,21 5.5,13 18.5,13" fill="currentColor" /></>),
};
const ZoomIcon: React.FC<{ kind: ZoomIconKind }> = ({ kind }) => (
    <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" className="block">{ZOOM_ICON_SHAPES[kind]}</svg>
);

/** The counts axis and the put/call ratio axis share ONE column on the right: the counts axis
 *  owns this width and left-aligns its ticks, the ratio axis is 1px wide (recharts skips a zero-width axis) and draws its ticks
 *  right-aligned inside the same column (see `coloredTick`'s `placement`), so switching between OI, Volume
 *  and P/C metrics never changes the plot width. The column is only reserved while one of them is on. Its width is
 *  `secondaryWidth` of chart-layout.ts. */

/**
 * Box of the chart's hover tooltip: fades in and out. It stays mounted and starts at opacity 0, the
 * visible value is applied one frame later, because an element created already at its final style
 * never transitions (so the first hover would pop in).
 */
const TooltipFade: React.FC<{ shown: boolean; children: React.ReactNode }> = ({ shown, children }) => {
    const [on, setOn] = useState(false);
    useEffect(() => {
        const id = requestAnimationFrame(() => setOn(shown));
        return () => cancelAnimationFrame(id);
    }, [shown]);
    return (
        <div
            style={{ opacity: on ? 1 : 0 }}
            className="rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs shadow transition-opacity duration-200 ease-out"
        >
            {children}
        </div>
    );
};

/** How long the cursor must rest on the chart before the hover tooltip appears. */
const TOOLTIP_DELAY_MS = 500;

/** Chart margins and axis widths live in chart-layout.ts (`chartLayout`: a wide set and a narrow one for a phone).
 *  The Net GEX and AG captions are positioned from them: the left axis column starts at `margin.left` and is
 *  `yAxisWidth` wide, the AG axis is the first one on the right, after the shared secondary column
 *  (`secondaryWidth` + the 1px ratio axis). */
/** The X axis band under the plot is `layout.xAxisHeight` (recharts' default 30px on the wide chart). The "Strikes"
 *  caption sits INSIDE the plot, right above the axis line, and the Net GEX domain is extended downwards by that strip
 *  (see `yDomain`), so the lowest negative bar stops above the caption. */
const RATIO_AXIS_WIDTH = 1;
/** A phone's chart card around the box: the 4 px row gap under the buttons, 4 px padding top and bottom, 1 px borders. */
const PHONE_CARD_CHROME_PX = 4 + 8 + 2;

/** Small borderless zoom button holding a ZoomIcon. */
const ZOOM_BTN = 'shrink-0 select-none rounded-md px-1.5 py-0.5 font-medium leading-none hover:bg-slate-200/70 dark:hover:bg-slate-700/70 disabled:cursor-default';


/** Sidebar table in the same style as the Values table: one bordered box whose first row is the centered
 *  heading, with a divider under it, then tight rows. */
const Card: React.FC<{ title: string; className?: string; children: React.ReactNode }> = ({ title, className = '', children }) => (
    <section className={'rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/60 ' + className}>
        <h3 className={'px-3 py-1.5 text-center ' + HEADING_CLASS}>{title}</h3>
        <div className="border-t border-slate-200 dark:border-slate-700 px-3 py-1">
            {children}
        </div>
    </section>
);

/** Height of one row of the Levels table and of the Values table. Both use it, so that every Values row sits at the height
 *  of its Levels row: beside it on a phone, and from `lg` at the same top (src/use-levels-values-sync.ts). */
const LEVEL_ROW_H = 'h-[26px]';

/** The sidebar tables (Metrics, Cursor, Levels) all use this one row height, so their rows line up and read as one design. */
const SIDEBAR_ROW_H = LEVEL_ROW_H;

/** Opaque card colour of the Values header cells (the card is white, dark: slate-800 at 60% over slate-900, the same as the
 *  .gex-level-halo of index.css): when the table is shifted up the header stays at the top of its box over the rows. */
const VALUES_HEAD_BG = 'bg-white dark:bg-[#172033]';

const Row: React.FC<{ label: string; value: string; valueClass?: string; dot?: string; dotColor?: string }> = ({ label, value, valueClass, dot, dotColor }) => (
    <div className={`flex ${SIDEBAR_ROW_H} items-center justify-between gap-3 text-sm`}>
        <span className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
            {dot && <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${dot}`} aria-hidden="true" />}
            {dotColor && <span className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: dotColor }} aria-hidden="true" />}
            {label}
        </span>
        <span className={`font-medium tabular-nums ${valueClass ?? 'text-slate-800 dark:text-slate-100'}`}>{value}</span>
    </div>
);

// ---------------------------------------------------------------------------
// Chart zoom persistence (xZoom survives a reload - same spirit as
// main.tsx's activeTab/selectedExps/gexMetrics persistence, but scoped to
// THIS chart specifically, so it lives here rather than in Settings/
// settings-store.ts, same reasoning as gex-colors.ts's own dedicated-key
// pattern for metric/level colors). `xZoom` is a STRIKE-PRICE range - utterly
// meaningless for a different ticker with a different strike scale (SPX's
// 7000s vs AAPL's 100s) - so the persisted blob carries its own `symbol` and
// is only ever applied when it still matches the symbol currently loaded
// (see the zoomResetKey effect below); a mismatch (reload with a different
// ticker, or switching tickers mid-session) behaves exactly like today, a
// plain reset to the default full-range/unzoomed view.
// ---------------------------------------------------------------------------
/** Stable empty profile while there are no levels. */
const NO_PROFILE: GexPoint[] = [];

export const GexView: React.FC<GexViewProps> = ({
    settings, provider, symbol, spot: effSpot, spotIsEstimated: effSpotIsEstimated, quotes, levels, oiUnknown, isFuturesPriced,
    selectedExps, metrics, setMetrics,
}) => {
    const { t: tr, lang } = useI18n();
    const fs = useFullscreen();
    const ax = accentOf(settings.colorTheme);
    const na = tr('gex.na');
    /** Why the Gamma Flip is not shown: too little IV coverage near spot (computeGexLevels' gate). */
    const [customLevels, setCustomLevels] = useCustomLevels(symbol);

    // quotes / effSpot / levels come from App's useGexLevels (computed once,
    // shared with the Chart tab). The bars draw the profile the levels were computed from (GEX-M3): the same reference
    // price (the forward for VIX / VXN), and no second computeGexProfile per render of a new slice.
    const totals = useMemo(() => computeOiVolumeTotals(quotes), [quotes]);
    const profile: GexPoint[] = levels?.profile ?? NO_PROFILE;
    const pcr = useMemo(
        () => (levels ? { byOi: levels.pcRatioOi, byVolume: levels.pcRatioVolume } : computePCRatio(quotes)),
        [levels, quotes],
    );

    // Regime: Neutral when exactly 0 or when spot/quotes (or gamma) are missing.
    const net = levels && profile.length ? levels.totalNetGex : 0;
    const regime = net > 0 ? 'positive' : net < 0 ? 'negative' : 'neutral';
    const netClass = net > 0
        ? 'text-[var(--gex-pos)]'
        : net < 0 ? 'text-[var(--gex-neg)]' : undefined;

    // ---- Chart data (display only: zero-boundary trimming + splitting sign
    // for colors). No more spot-percentage windowing (removed) - the chart
    // now shows the FULL range of real data for the selected expirations by
    // default; drilling into a sub-range is what xZoom is for.
    // The only trimming left is per-edge: drop all-zero strikes beyond a
    // single boundary marker on each side (trimZeroBoundaries, src/gex.ts),
    // evaluated against whichever metrics are currently selected - a strike
    // only counts as zero when every one of `metrics`'s fields reads 0 there.
    // Net GEX view (the switch inside the Net GEX chip): 'net' draws netGex per strike, 'split' ("Abs GEX") draws call GEX up and
    // put GEX down at every strike (gexBarHalves, src/gex.ts)
    const gexView = netGexView.use();
    const split = gexView === 'split';
    const chart = useMemo(() => {
        if (!profile.length) return null;
        // metrics.map(metricDataKey): a metric name is usually its own
        // GexPoint field, except 'absoluteGamma' (field `absGamma`) - so AG
        // participates in the zero-boundary trim via its own field, exactly
        // like every other metric (e.g. AG selected alone trims by its own
        // leading/trailing zero strikes, same as netGex alone does today).
        // In the split view a strike whose calls and puts cancel (netGex 0) still draws both bars, so the Net GEX metric
        // trims by its absolute gamma there
        const visible = trimZeroBoundaries(profile, metrics.map((m) => (m === 'netGex' && split ? 'absGamma' : metricDataKey(m))));
        if (!visible.length) return null; // pathological: all-zero across the current selection
        const step = typicalStrikeStep(visible.map((p) => p.strike));
        const pad = step !== null ? step : Math.max(1, visible[0].strike * 0.01);
        const minK = Math.min(visible[0].strike, effSpot ?? Infinity);
        const maxK = Math.max(visible[visible.length - 1].strike, effSpot ?? -Infinity);
        // Every GexPoint field is carried through (not just the selected
        // metrics) so toggling metrics on/off never needs to recompute rows -
        // only which Bars/axes get rendered below changes.
        //
        // putOiNeg/putVolumeNeg mirror putOi/putVolume onto the negative axis
        // for the bars only (same signed call/put convention netGex already
        // uses) - the real p.putOi/p.putVolume values (from src/gex.ts, rule
        // R1) are left untouched and carried through via `...p`, so the
        // tooltip/legend can still report the actual non-negative count.
        const rows = visible.map((p) => ({
            ...p,
            ...gexBarHalves(p, gexView),
            putOiNeg: -p.putOi,
            putVolumeNeg: -p.putVolume,
            // Per-strike put/call ratios (src/gex.ts, rule R1): the real value for
            // the hover, and a capped copy for the line so one outlier strike
            // cannot flatten the whole ratio axis.
            pcRatioOi: pcRatioByStrike(p).byOi,
            pcRatioVolume: pcRatioByStrike(p).byVolume,
            pcRatioOiPlot: (() => { const r = pcRatioByStrike(p).byOi; return r == null ? null : Math.min(r, RATIO_PLOT_CAP); })(),
            pcRatioVolumePlot: (() => { const r = pcRatioByStrike(p).byVolume; return r == null ? null : Math.min(r, RATIO_PLOT_CAP); })(),
        }));
        // strikeStep: the regular gap between strikes (typicalStrikeStep, an adjusted strike like QQQ 604.78 does not count):
        // the bar width, the domain padding, the Zero GEX band, and 4 of them are the zoom-in floor
        return { rows, domain: [minK - pad, maxK + pad] as [number, number], strikeStep: pad };
    }, [profile, effSpot, metrics, gexView]);

    // ---- Multi-metric selection --------------------------------------------
    // netGex keeps its signed pos/neg stacked treatment. The 4 OI/Volume
    // metrics now follow the same signed call/put convention: Call OI/Volume
    // draw as plain positive bars (dataKey === the metric itself); Put OI/
    // Volume draw mirrored onto the negative axis (dataKey === `${m}Neg`,
    // see the `rows` comment above) - independently per metric, so selecting
    // only "Put OI" still draws it negative without "Call OI" also being on.
    // All metrics share one Y axis (see "Chart axes + zoom" below) - when
    // netGex is combined with an OI/Volume metric, the OI/Volume bars will
    // look small/flat next to netGex's much larger dollar-gamma magnitude.
    // That's an accepted, explicit tradeoff, not something normalized away.
    // 'absoluteGamma' (AG) is excluded from countMetrics/the shared bar axis
    // entirely - it gets its own secondary Y axis and its own Area/filled-
    // line rendering further down (hasAbsoluteGamma), deliberately NOT one
    // of the Bar-based count metrics sharing yBase/yDomain with netGex/OI/
    // Volume (it would also dominate that shared axis, since AG >= |netGex|
    // at every strike by construction - see GexPoint.absGamma's doc comment).
    const countMetrics = GEX_METRICS.filter((m) => (m === 'callOi' || m === 'putOi' || m === 'callVolume' || m === 'putVolume') && metrics.includes(m)) as CountMetric[];
    const ratioMetrics = GEX_METRICS.filter((m) => (m === 'pcRatioOi' || m === 'pcRatioVolume') && metrics.includes(m)) as RatioMetric[];
    // The shared counts/ratio column on the right is only reserved while a count or ratio metric is on, otherwise the plot uses that width (1px keeps the axis mounted, recharts skips a zero-width axis)
    // Width of the chart box picks the sizes (chart-layout.ts): a phone gets narrow value columns, short numbers, no legend
    const [chartBoxW, setChartBoxW] = useState(0);
    // A phone in landscape has a wide box but the same small screen: it gets the narrow layout too (isPhoneScreen)
    const { phone, topBarH } = usePhoneScreen();
    // memoized: effects and memos below depend on the layout object
    const layout = useMemo(() => chartLayout(chartBoxW, phone), [chartBoxW, phone]);
    const secondaryWidth = countMetrics.length + ratioMetrics.length > 0 ? layout.secondaryWidth : RATIO_AXIS_WIDTH;
    const hasNetGex = metrics.includes('netGex');
    const hasAbsoluteGamma = metrics.includes('absoluteGamma');
    const isPutMetric = (m: GexMetric) => m === 'putOi' || m === 'putVolume';
    /** dataKey the <Bar> for a count metric actually plots - put metrics plot
     *  their negated mirror field, so the bar draws below zero (see `rows`). */
    const barKeyFor = (m: CountMetric) => (isPutMetric(m) ? `${m}Neg` : m);
    /** Short label (chip body, Legend abbreviation) - "AG" for Absolute
     *  Gamma, matching the reference tool's own abbreviation; the metric's
     *  one plain name for everything else. */
    const metricLabel = (m: GexMetric) => tr('gex.metric.' + (m === 'netGex' && split ? 'netGexSplit' : m));
    /** Fuller label used wherever there's room to spell things out (chart
     *  title, hover-tooltip rows) - every other metric already reads fully
     *  via metricLabel; only Absolute Gamma has a distinct short ("AG") vs.
     *  full ("Absolute Gamma") form. */
    /**
     * Legend order key (owner 2026-10-25): negative bars sit left and positive right, so the legend reads "(−)", Absolute
     * Gamma, "(+)" in both the Net GEX and the Abs GEX view (only the words change); the other metrics follow by name.
     */
    const legendSortKey = (dataKey: unknown, value: unknown): string => {
        if (dataKey === 'neg') return '0';
        if (dataKey === 'absGamma') return '1';
        if (dataKey === 'pos') return '2';
        return `3 ${String(value ?? '')}`;
    };
    const metricLabelFull = (m: GexMetric) => (m === 'absoluteGamma' ? tr('gex.metric.absoluteGammaFull') : metricLabel(m));
    /** Reads a chart row's value for a metric generically (see
     *  metricDataKey's doc comment for why AG needs this instead of
     *  `row[m]` directly). */
    const metricValue = (m: GexMetric, row: Record<string, number | null>): number | null => (m === 'pcRatioOi' || m === 'pcRatioVolume' ? row[m] ?? null : row[metricDataKey(m)] ?? 0);

    // ---- Per-metric bar colors (user-customizable, persisted) --------------
    // The colours are shared with the Chart tab (metric-prefs.ts)
    const metricColors = useMetricColors();
    // AG rings (owner 2026-10-25, v3 + v4): a hollow ring at every strike, stroke in the AG line colour (follows a custom
    // colour), the AG line and fill cut out inside every ring (components/AgRings.tsx); the hovered ring is larger and takes
    // the theme's hover token
    const dark = useDarkClass();
    const agIds = agRingIds(useId());
    const colorFor = (m: GexMetric, sign?: 'pos' | 'neg'): string => {
        if (m === 'netGex') return sign === 'neg' ? metricColors.netGexNeg : metricColors.netGexPos;
        return metricColors[m];
    };
    // Metrics-panel "Reset" (distinct from the chart header's "Reset zoom"):
    // back to the original default selection (Net GEX only) and default colors.
    const resetMetricsPanel = () => {
        setMetrics([...DEFAULT_GEX_METRICS]);
        resetMetricColors();
        netGexView.set(netGexView.fallback);
    };
    // AG is a dollar-gamma magnitude, same unit/scale as netGex (just
    // unsigned - no cancellation between call/put) - formatted the same way
    // (compact + the "$/1%" unit), not as a plain integer count like OI/Volume.
    const fmtMetricValue = (m: GexMetric, v: number | null) => (
        v == null ? na
            : m === 'pcRatioOi' || m === 'pcRatioVolume' ? fmt(v)
            : m === 'netGex' ? `${fmtSignedCompact(v)} ${tr('gex.unit')}`
            : m === 'absoluteGamma' ? `${fmtCompact(v)} ${tr('gex.unit')}`
                : fmtInt(v)
    );
    // Chart captions. Net GEX and Absolute Gamma are written right above the value labels of their own axes
    // (left and first right axis, see chart-layout.ts), Net GEX green when the total Net GEX is positive
    // and red otherwise, AG in its blue. The other selected metrics are listed at the top right of the header,
    // each in its own series color, and the strike axis caption is at the bottom.
    const otherMetrics = metrics.filter((m) => m !== 'netGex' && m !== 'absoluteGamma');

    // ---- Key Levels: toggleable + colorable <ReferenceLine>s ---------------
    // Same pattern as the metrics panel above: per-level show/hide + a color picker. Both the selection
    // ('gex.selectedLevels.v1') and the colours ('gex.levelColors.v1') are remembered in the browser by
    // level-prefs.ts; unlike metrics there is no "at least one must stay on" rule, toggling every level off
    // is valid. Reset restores DEFAULT_SELECTED_LEVELS (every level except DEFAULT_OFF_LEVELS).
    // Which levels are on and their colours are shared with the Chart tab (level-prefs.ts)
    const { selected: selectedLevels, colors: levelColors } = useLevelPrefs();
    const zeroArea = zeroGexDisplay.use() === 'area';
    const sigmaView = sigmaMode.use();
    const resetLevelsPanel = () => resetLevelPrefs();

    const levelLabel = (key: ToggleableLevelKey): string => tr(LEVEL_LABEL_KEY[key]);
    const levelChartLabel = (key: ToggleableLevelKey): string => tr(LEVEL_CHART_LABEL_KEY[key]);
    /** Part 4 hover-tooltip text for a Key Levels panel entry. Spot gets its
     *  own variant when the shown value is a put-call-parity estimate rather
     *  than a provider-reported price (`effSpotIsEstimated`) - folds that
     *  signal into the tooltip instead of only a sidebar badge, so it isn't
     *  lost now that Spot is a toggleable level like the rest. */
    const levelTooltip = (key: ToggleableLevelKey): string => {
        if (key === 'spot' && effSpotIsEstimated) return tr('gex.level.tooltip.spotEstimated');
        return tr(LEVEL_TOOLTIP_KEY[key]);
    };

    // ---- Zoom (section 8.1 part 2) ------------------------------------------
    // recharts 3.9 has no built-in rectangular zoom, so horizontal zoom
    // follows recharts' own documented drag-to-select recipe: mousedown/
    // mousemove/mouseup on the chart track a strike range (via activeLabel,
    // the dataKey value under the cursor - works regardless of how many Y
    // axes are in play), shown live with a ReferenceArea, and committed to
    // `xZoom` on mouseup (overriding the auto-windowed `chart.domain`).
    // The +/- buttons and keys multiply the visible width by 1/1.12 or 1.12 (zoomByFactor), the wheel and the trackpad
    // zoom continuously around the cursor (wheelZoomFactor), the arrows move a tenth of the view (panByViewShare); every
    // step glides (range-motion.ts, 180 ms, a reset 260 ms, at once with prefers-reduced-motion). The vertical zoom and move are
    // `yZoom` and `yPan` below. It resets whenever the loaded
    // ticker or expiration selection changes (UNLESS a persisted zoom for
    // THIS symbol is restored instead - see the effect below), so a stale
    // window never outlives the data it was drawn against.
    const [xZoom, setXZoom] = useState<[number, number] | null>(null);
    // Vertical zoom factor of every Y axis (src/y-zoom.ts); 1 = the default view. Kept for this visit only, Reset sets it back
    const [yZoom, setYZoom] = useState(1);
    // Vertical move of every Y axis in visible heights (src/y-zoom.ts panScaledDomain): only while zoomed in vertically, by
    // dragging the chart up or down (owner 2026-12-16). Clamped where it is used (yPanEff), for this visit only like yZoom
    const [yPan, setYPan] = useState(0);
    useEffect(() => { setYZoom(1); setYPan(0); }, [symbol]);
    // Every write of the strike range goes through `motion` (glides, gesture frames, instant jumps), never setXZoom directly
    const motion = useRangeMotion(setXZoom);
    // Last row the chart tooltip showed, kept so the tooltip can fade out on it (see the Tooltip below).
    const lastTooltipRow = useRef<Record<string, number | null> | null>(null);
    const [dragStart, setDragStart] = useState<number | null>(null);
    const [dragEnd, setDragEnd] = useState<number | null>(null);

    const zoomResetKey = `${symbol}|${selectedExps.join(',')}`;
    useEffect(() => {
        // Restore a persisted zoom ONLY when it was captured for this exact
        // symbol (ChartZoomState's own doc comment above) - a reload with
        // the same ticker still selected (main.tsx's own already-shipped
        // ticker restore) brings the zoom back exactly as it was; a reload
        // or in-session switch to a DIFFERENT ticker falls through to the
        // same plain reset this effect always did.
        // Every ticker has its own remembered zoom (chart-zoom-store.ts), the one of THIS symbol comes back
        motion.flush(zoomFor(loadChartZooms(), symbol));
        setDragStart(null);
        setDragEnd(null);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [zoomResetKey]);
    // The default view and the Reset target (owner 2026-12-16): the spot in the middle of the plot, +-2.3% of it around
    // (spot-view.ts); a narrow chart takes the strikes around the spot instead (spotWindow, the whole chain in 250 px is one
    // spike). null = the whole data range (no spot, or the window covers all data)
    const defaultView = useMemo((): [number, number] | null => {
        if (!chart) return null;
        if (layout.compact) return spotWindow(chart.rows.map((r) => r.strike), effSpot, layout.defaultStrikes);
        return spotViewWindow(chart.domain, effSpot, SPOT_VIEW_HALF_PCT);
    }, [chart, effSpot, layout.compact, layout.defaultStrikes]);
    // A chart with no saved zoom opens on the default view. Once per ticker and expiration choice and never saved
    // (a saved view of a past spot would be stale), so Reset brings the same view back
    const autoWindowKeyRef = useRef<string | null>(null);
    useEffect(() => {
        if (!chart || autoWindowKeyRef.current === zoomResetKey) return;
        autoWindowKeyRef.current = zoomResetKey;
        if (zoomFor(loadChartZooms(), symbol)) return;
        if (defaultView) motion.flush(defaultView);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [zoomResetKey, chart]);

    // Persist is called EXPLICITLY from each user-driven mutation below
    // (zoomX/panX/the reset button/onChartMouseUp), NOT from a generic
    // useEffect reacting to [symbol, xZoom]. A reactive effect
    // was tried first and found to race the restore effect above under
    // React 18 StrictMode's deliberate dev-only double-invocation of
    // effects on mount (verified live: the restore effect's own setXZoom/
    // setYZoomFactor calls, plus a save-effect re-running with the PRE-
    // update closure values during that same double-invoke pass, clobbered
    // the just-restored real data with stale defaults before the second
    // pass re-read its own corruption back as "the persisted value").
    // Calling saveChartZoom only from genuine user actions - never from an
    // effect that also fires as a side effect of restoring on mount -
    // removes the feedback loop entirely, regardless of how many times any
    // effect is invoked. `symbol` is read from the surrounding closure
    // (stable for the lifetime of a single click handler), guarded the same
    // way the old effect was (skip when no ticker is loaded).
    // The write is coalesced (review, LOW): a wheel or trackpad scroll zooms many times a second and each step parsed and
    // wrote the whole zoom map synchronously. The last value of a burst is written 250 ms later, and at once when the
    // ticker changes, the view unmounts or the page is hidden, so a switch or a reload never loses it.
    const pendingZoomSave = useRef<{ symbol: string; xZoom: [number, number] | null } | null>(null);
    const zoomSaveTimer = useRef<number | null>(null);
    const flushZoomSave = useCallback(() => {
        if (zoomSaveTimer.current !== null) { window.clearTimeout(zoomSaveTimer.current); zoomSaveTimer.current = null; }
        const p = pendingZoomSave.current;
        pendingZoomSave.current = null;
        if (p) saveChartZooms(withZoom(loadChartZooms(), p.symbol, p.xZoom));
    }, []);
    useEffect(() => {
        window.addEventListener('pagehide', flushZoomSave);
        return () => { window.removeEventListener('pagehide', flushZoomSave); flushZoomSave(); };
    }, [symbol, flushZoomSave]);
    const persistZoom = (next: { xZoom?: [number, number] | null }) => {
        if (!symbol) return;
        pendingZoomSave.current = { symbol, xZoom: next.xZoom !== undefined ? next.xZoom : xZoom };
        if (zoomSaveTimer.current !== null) window.clearTimeout(zoomSaveTimer.current);
        zoomSaveTimer.current = window.setTimeout(flushZoomSave, 250);
    };

    // Arrow buttons move the CHART in the direction of the arrow (click right: the picture moves
    // right), so the visible window moves the opposite way: `-dir` below. Horizontal moves the
    // strike range, vertical the value axis (dir 1 = the chart moves up). They only matter once
    // zoomed, the buttons are disabled otherwise, and an arrow is disabled when the chart cannot
    // move any further in its direction.
    /** The range the next step builds on: where a running tween is heading, else what is shown. */
    const goalZoom = (): [number, number] | null => { const t = motion.target(); return t === undefined ? motion.shown() : t; };
    const minZoomWidth = () => 4 * (chart?.strikeStep ?? 1);
    /** Glides to `next` (null = the full range) and saves it; at once for prefers-reduced-motion. */
    const zoomTo = (next: [number, number] | null, ms: number) => {
        const base = chart?.domain;
        if (!base) return;
        motion.to(next, base, prefersReducedMotion() ? 0 : ms);
        // The default view is not saved (no entry = the default view); the full range is saved as the data range itself
        persistZoom({ xZoom: sameRange(next, defaultView) ? null : next ?? base });
    };
    const resetZoom = () => {
        resetYAxis();
        if (!chart) { motion.flush(null); persistZoom({ xZoom: null }); return; }
        resetXAxis();
    };
    const panX = (dir: -1 | 1) => {
        const base = chart?.domain;
        const cur = goalZoom();
        if (!base || !cur) return;
        zoomTo(panByViewShare(cur, base, -dir as -1 | 1, PAN_VIEW_SHARE), ZOOM_ANIM_MS);
    };
    const canPanX = (dir: -1 | 1) => !!xZoom && !!chart && canPanRange(xZoom, chart.domain, -dir as -1 | 1);
    // Horizontal (strike axis) zoom buttons and keys: one step multiplies the visible width by 1/1.12 (in) or 1.12 (out)
    // around the middle, built on where a running glide is heading, so three fast clicks give 0.8^3. Zooming out to the
    // full data range returns to the default view (xZoom = null).
    const zoomX = (dir: 'in' | 'out') => {
        const base = chart?.domain;
        if (!base) return;
        const goal = goalZoom();
        const cur = goal ?? base;
        const next = zoomByFactor(cur, base, dir === 'in' ? 1 / ZOOM_STEP_FACTOR : ZOOM_STEP_FACTOR, minZoomWidth(), 0.5);
        if (next === cur || (next === null && goal === null)) return;
        zoomTo(next, ZOOM_ANIM_MS);
    };

    // Keyboard on the GEX tab (not while typing in an input): Left / Right move the chart like the
    // arrow buttons (only while zoomed), Ctrl / Alt(Option) / Shift + Right or Up zoom in, + Left or
    // Down zoom out (chartKeyAction). The listener is registered once and calls the latest handlers.
    const keyHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {});
    // The current run of Escape presses (performance.now() times), for the double-Escape zoom reset.
    const escapeRunRef = useRef<number[]>([]);
    keyHandlerRef.current = (e: KeyboardEvent) => {
        // Escape while a drag is in progress cancels it: a range selection is dropped without
        // zooming, a Cmd/Option move puts the chart back where it was.
        if (e.key === 'Escape' && (dragStart != null || cancelPanRef.current)) {
            e.preventDefault();
            setDragStart(null);
            setDragEnd(null);
            cancelPanRef.current?.();
            escapeRunRef.current = []; // cancelling a drag is not the first press of a run
            return;
        }
        // Escape twice within a second (not typing in an input) resets the chart zoom. A third press
        // is handled app-wide (main.tsx): it resets every reset button, this view included.
        if (e.key === 'Escape' && !e.repeat) {
            const el = e.target as HTMLElement | null;
            if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
            escapeRunRef.current = recordEscape(escapeRunRef.current, performance.now());
            if (escapeRunRef.current.length === 2 && goalZoom() !== null) { e.preventDefault(); resetZoom(); }
            return;
        }
        if (e.defaultPrevented || !chart) return;
        const el = e.target as HTMLElement | null;
        if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
        const action = chartKeyAction(e);
        if (!action) return;
        if (action === 'panUp' || action === 'panDown') {
            const dir = action === 'panUp' ? -1 : 1;
            if (!canPanY(dir)) return; // not zoomed in vertically or at the edge: leave the key alone
            e.preventDefault();
            panY(dir);
        } else if (action === 'panLeft' || action === 'panRight') {
            if (!goalZoom()) return; // nothing to move at the full range, leave the key alone
            e.preventDefault();
            panX(action === 'panLeft' ? -1 : 1);
        } else {
            e.preventDefault();
            zoomX(action === 'zoomIn' ? 'in' : 'out');
        }
    };
    // Mouse wheel and two-finger trackpad scroll over the chart zoom it, anchored at the cursor: scrolling
    // DOWN zooms in, UP zooms out (a pinch, which arrives as Ctrl + wheel, zooms the natural way). The
    // listener is native and not passive so the page does not scroll while the cursor is on the chart.
    const chartBoxRef = useRef<HTMLDivElement | null>(null);
    // The box element as state too (GEX-M9): the observers and native listeners below attach to it and are keyed on it. They
    // were keyed on `!!chart`, which stays true across the futures-priced placeholder (no chart box rendered), so after VIX
    // -> SPX zoom, pinch and the axis captions stayed dead until a tab switch.
    const [chartBox, setChartBox] = useState<HTMLDivElement | null>(null);
    const chartBoxCallbackRef = useCallback((el: HTMLDivElement | null) => {
        chartBoxRef.current = el;
        setChartBox(el);
    }, []);
    // Height of the chart box in px: the Strikes caption strip is a fixed pixel height, the Net GEX domain is padded by its share of the plot
    const [chartBoxH, setChartBoxH] = useState(0);
    // Height of the button row above the chart: a phone's chart box is the screen minus this row and the card frame
    const [headerH, setHeaderH] = useState(0);
    const headerRoRef = useRef<ResizeObserver | null>(null);
    const headerCallbackRef = useCallback((el: HTMLDivElement | null) => {
        headerRoRef.current?.disconnect();
        headerRoRef.current = null;
        if (!el) return;
        const measure = () => setHeaderH(Math.round(el.getBoundingClientRect().height));
        measure();
        if (typeof ResizeObserver !== 'undefined') {
            headerRoRef.current = new ResizeObserver(measure);
            headerRoRef.current.observe(el);
        }
    }, []);
    // Edges of the axis tick labels (px from the chart box's left edge): the Net GEX caption lines up with the RIGHT edge of
    // the left labels, the AG caption with the LEFT edge of the right labels. The labels are only as wide as their text, so
    // the real text is measured instead of the axis column
    const [captionX, setCaptionX] = useState<{ net: number | null; ag: number | null }>({ net: null, ag: null });
    useLayoutEffect(() => {
        const box = chartBoxRef.current;
        if (!box) return;
        // recharts draws its ticks after this component renders, so measure again whenever the chart's DOM changes
        const measure = () => {
            const grid = box.querySelector('.recharts-cartesian-grid');
            let net: number | null = null;
            let ag: number | null = null;
            if (grid) {
                const g = grid.getBoundingClientRect();
                const boxLeft = box.getBoundingClientRect().left;
                let agLo = Infinity, netHi = -Infinity;
                box.querySelectorAll('.recharts-wrapper text').forEach((t) => {
                    const r = t.getBoundingClientRect();
                    if (r.width === 0) return;
                    if (r.left >= g.right - 1 && r.left < g.right + layout.yAxisWidth) agLo = Math.min(agLo, r.left);
                    if (r.right <= g.left + 1 && r.right > g.left - layout.yAxisWidth) netHi = Math.max(netHi, r.right);
                });
                if (agLo < Infinity) ag = agLo - boxLeft;
                if (netHi > -Infinity) net = netHi - boxLeft;
            }
            setCaptionX((prev) => {
                const same = (x: number | null, y: number | null) => (x === null || y === null ? x === y : Math.abs(x - y) <= 0.5);
                return same(prev.net, net) && same(prev.ag, ag) ? prev : { net, ag };
            });
        };
        measure();
        const mo = new MutationObserver(measure);
        mo.observe(box, { subtree: true, childList: true, characterData: true, attributes: true });
        return () => mo.disconnect();
    }, [chartBox, layout]);
    const wheelHandlerRef = useRef<(e: WheelEvent) => void>(() => {});
    wheelHandlerRef.current = (e: WheelEvent) => {
        if (!chart) return;
        e.preventDefault();
        // continuous: the width is multiplied by 2^(deltaY x 0.002), anchored at the cursor; a mouse wheel notch glides, a
        // trackpad scroll or pinch is applied on the next frame, and while a glide runs every event retargets it
        const factor = wheelZoomFactor(e.deltaY, e.deltaMode, e.ctrlKey);
        if (factor === 1) return;
        const axisLine = chartBoxRef.current?.querySelector('.recharts-xAxis .recharts-cartesian-axis-line');
        const rect = axisLine?.getBoundingClientRect();
        const frac = rect && rect.width > 0 ? (e.clientX - rect.left) / rect.width : 0.5;
        const base = chart.domain;
        const tweening = motion.target() !== undefined;
        const goalRaw = goalZoom();
        const goal = goalRaw ?? base;
        const next = zoomAround(motion.shown() ?? base, goal, base, factor, minZoomWidth(), frac);
        if (next === goal || (next === null && goalRaw === null)) return;
        if (tweening || isWheelNotch(e.deltaY, e.deltaMode, e.ctrlKey)) zoomTo(next, ZOOM_ANIM_MS);
        else { motion.set(next); persistZoom({ xZoom: next }); }
    };
    useEffect(() => {
        const el = chartBoxRef.current;
        if (!el || typeof ResizeObserver === 'undefined') return;
        const measureBox = () => { const r = el.getBoundingClientRect(); setChartBoxH(Math.round(r.height)); setChartBoxW(Math.round(r.width)); };
        const ro = new ResizeObserver(measureBox);
        ro.observe(el);
        measureBox();
        return () => ro.disconnect();
    }, [chartBox]);
    useEffect(() => {
        const el = chartBoxRef.current;
        if (!el) return;
        const onWheel = (e: WheelEvent) => wheelHandlerRef.current(e);
        el.addEventListener('wheel', onWheel, { passive: false });
        return () => el.removeEventListener('wheel', onWheel);
    }, [chartBox]);

    // Triple Escape (main.tsx) resets every reset button: this view resets Metrics, Levels and the zoom.
    const resetAllRef = useRef<() => void>(() => {});
    resetAllRef.current = () => { resetMetricsPanel(); resetLevelsPanel(); resetZoom(); };
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => keyHandlerRef.current(e);
        const onResetAll = () => resetAllRef.current();
        window.addEventListener('keydown', onKey);
        window.addEventListener(RESET_ALL_EVENT, onResetAll);
        return () => { window.removeEventListener('keydown', onKey); window.removeEventListener(RESET_ALL_EVENT, onResetAll); };
    }, []);

    // TradingView-style mouse: pressing and dragging moves the chart left or right with the cursor (only
    // while zoomed, there is nothing to move at the full range), holding Cmd or Shift while dragging
    // selects a range to zoom into instead (recharts' own selection drag, left to run). The capture
    // handler on the chart box starts the move and stops recharts' selection for a plain press, window
    // listeners follow the drag outside the box.
    const [panning, setPanning] = useState(false);
    // Set while a move drag is running: puts the chart back and ends the drag (Escape).
    const cancelPanRef = useRef<(() => void) | null>(null);
    /**
     * Opens the custom level editor for the strike under the pointer: a new level on that strike, or the existing level
     * when one already sits on it (the strike nearest to its price). Returns false when the pointer is not over the plot,
     * so the browser's own menu is left alone there.
     */
    const openLevelEditor = (e: { clientX: number; clientY: number }): boolean => {
        if (customLevelsLocked()) return false; // a backtest shows the snapshot's levels, read-only
        const strike = cursorStrikeRef.current;
        const box = chartBoxRef.current;
        if (strike == null || !box) return false;
        const rect = box.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        // the editor is not a zoom: drop any selection that was started
        setDragStart(null);
        setDragEnd(null);
        const strikes = profile.map((p) => p.strike);
        const existing = customLevels.find((c) => !c.hidden && nearestStrike(c.price, strikes) === strike);
        setLevelDraft(existing
            ? { x, y, price: existing.price, name: existing.name, color: levelColorOf(existing), editId: existing.id }
            : { x, y, price: strike, name: defaultLevelName(customLevels, strike, levels?.spot ?? effSpot, { above: tr('chart.custom.buyside'), below: tr('chart.custom.sellside'), plain: tr('chart.custom.defaultName') }), color: proposeLevelColor(customLevels, strike, levels?.spot ?? effSpot) });
        return true;
    };
    // ---- Touch screen: long press opens the level editor, two fingers pinch to zoom, one finger drags the zoomed chart ----
    // (the mouse has right click, the wheel and the drag above). The handlers are native so they can stop the page from scrolling
    // or zooming while the fingers are on the plot; a vertical drag is left to the browser (touch-action: pan-y on the box).
    const touchRef = useRef<{ chart: typeof chart; open: (p: { clientX: number; clientY: number }) => boolean; finish: (next: [number, number] | null) => void }>(null as never);
    touchRef.current = { chart, open: openLevelEditor, finish: (next) => { motion.flush(next); persistZoom({ xZoom: next }); } };
    useEffect(() => {
        const el = chartBoxRef.current;
        if (!el) return;
        const stopLong = attachLongPress(el, (p) => touchRef.current.open(p));
        const plot = () => {
            const r = el.querySelector('.recharts-xAxis .recharts-cartesian-axis-line')?.getBoundingClientRect();
            return r && r.width > 0 ? r : null;
        };
        type Gesture = { kind: 'pinch'; start: [number, number]; dist: number; frac: number; last: [number, number] | null } | { kind: 'pan'; x: number; range: [number, number]; moved: boolean; last: [number, number] };
        let g: Gesture | null = null;
        const dist = (e: TouchEvent) => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
        const begin = (e: TouchEvent) => {
            const { chart: c } = touchRef.current;
            // a touch during a glide stops it where it is (and saves that)
            if (motion.target() !== undefined) touchRef.current.finish(motion.shown());
            const z = motion.shown();
            const r = plot();
            if (!c || !r) { g = null; return; }
            if (e.touches.length === 2) {
                const mid = (e.touches[0].clientX + e.touches[1].clientX) / 2;
                g = { kind: 'pinch', start: z ?? c.domain, dist: dist(e), frac: (mid - r.left) / r.width, last: z };
            } else if (e.touches.length === 1 && z) {
                g = { kind: 'pan', x: e.touches[0].clientX, range: z, moved: false, last: z };
            } else g = null;
        };
        const move = (e: TouchEvent) => {
            const { chart: c } = touchRef.current;
            const r = plot();
            if (!g || !c || !r) return;
            if (g.kind === 'pinch' && e.touches.length === 2) {
                const next = pinchRange(g.start, c.domain, g.dist, dist(e), g.frac, 4 * (c.strikeStep ?? 1));
                g.last = next;
                motion.set(next);
                if (e.cancelable) e.preventDefault();
            } else if (g.kind === 'pan' && e.touches.length === 1) {
                const dx = e.touches[0].clientX - g.x;
                if (!g.moved && Math.abs(dx) < 8) return;
                g.moved = true;
                const perPx = (g.range[1] - g.range[0]) / r.width;
                g.last = panRangeBy(g.range, c.domain, -dx * perPx);
                motion.set(g.last);
                if (e.cancelable) e.preventDefault();
            }
        };
        const end = (e: TouchEvent) => {
            const done = g;
            if (done && done.kind === 'pinch' && e.touches.length < 2) { touchRef.current.finish(done.last); g = null; }
            else if (done && done.kind === 'pan' && e.touches.length === 0) { if (done.moved) touchRef.current.finish(done.last); g = null; }
        };
        // A touch keeps sending its move and end events to the element it started on. The chart redraws while the fingers move,
        // and when that element is replaced the events go to the detached node and never bubble up to the box. So the
        // handlers are also put on every touched element for the length of the gesture; `seen` drops the second delivery
        // when the element is still in the box.
        const seen = new WeakSet<Event>();
        const bound: EventTarget[] = [];
        const onMove = (e: TouchEvent) => { if (seen.has(e)) return; seen.add(e); move(e); };
        const unbindTouched = () => {
            bound.forEach((t) => { t.removeEventListener('touchmove', onMove as EventListener); t.removeEventListener('touchend', onEnd as EventListener); t.removeEventListener('touchcancel', onEnd as EventListener); });
            bound.length = 0;
        };
        const onEnd = (e: TouchEvent) => {
            if (seen.has(e)) return;
            seen.add(e);
            end(e);
            if (e.touches.length === 0) unbindTouched();
        };
        const onStart = (e: TouchEvent) => {
            begin(e);
            for (let i = 0; i < e.changedTouches.length; i++) {
                const t = e.changedTouches[i].target;
                if (t === el || bound.indexOf(t) >= 0) continue;
                bound.push(t);
                t.addEventListener('touchmove', onMove as EventListener, { passive: false });
                t.addEventListener('touchend', onEnd as EventListener, { passive: true });
                t.addEventListener('touchcancel', onEnd as EventListener, { passive: true });
            }
        };
        el.addEventListener('touchstart', onStart, { passive: true });
        el.addEventListener('touchmove', onMove, { passive: false });
        el.addEventListener('touchend', onEnd, { passive: true });
        el.addEventListener('touchcancel', onEnd, { passive: true });
        return () => {
            stopLong();
            unbindTouched();
            el.removeEventListener('touchstart', onStart);
            el.removeEventListener('touchmove', onMove);
            el.removeEventListener('touchend', onEnd);
            el.removeEventListener('touchcancel', onEnd);
        };
    }, [chartBox]);

    const saveLevel = (name: string, color: string) => {
        if (!levelDraft) return;
        if (levelDraft.editId) setCustomLevels(customLevels.map((c) => (c.id === levelDraft.editId ? { ...c, name, color } : c)));
        else {
            const id = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : String(Date.now()) + Math.random();
            setCustomLevels([...customLevels, { id, name, price: levelDraft.price, color }]);
        }
        setLevelDraft(null);
    };
    const deleteLevel = () => {
        if (!levelDraft?.editId) return;
        setCustomLevels(customLevels.filter((c) => c.id !== levelDraft.editId));
        setLevelDraft(null);
    };
    const onChartPointerDownCapture = (e: React.MouseEvent<HTMLDivElement>) => {
        // Ctrl+click is the secondary click on macOS (left-button mousedown with Ctrl held, then the browser's own menu):
        // open the level editor here and suppress that menu instead of relying on the `contextmenu` event
        if (e.button === 0 && e.ctrlKey && isApplePlatform()) {
            if (openLevelEditor(e)) { e.preventDefault(); e.stopPropagation(); }
            return;
        }
        // A press with the right (or middle) button never starts the range selection either: the secondary click opens the
        // level editor, and a selection started by it would be left hanging (its mouse up goes to the context menu event)
        if (e.button !== 0) { e.stopPropagation(); return; }
        if ((e.target as Element).closest('[data-axis-drag]')) return; // the axis strips have their own drag (AxisDragZone)
        if (e.metaKey || e.shiftKey) return; // Cmd / Shift: let recharts select a range
        // a plain press never starts the selection, whether or not there is anything to move
        e.stopPropagation();
        const startRange = motion.shown();
        // left and right while zoomed by strikes, up and down while zoomed in vertically
        const limits = yLimits(yZoom);
        const canY = limits[0] < limits[1];
        if ((!startRange && !canY) || !chart) return;
        const axisLine = e.currentTarget.querySelector('.recharts-xAxis .recharts-cartesian-axis-line');
        const plotWidth = axisLine ? axisLine.getBoundingClientRect().width : 0;
        const plotHeight = e.currentTarget.querySelector('.recharts-cartesian-grid')?.getBoundingClientRect().height
            ?? chartBoxH - layout.margin.top - layout.margin.bottom - layout.xAxisHeight;
        if (plotWidth <= 0 || plotHeight <= 0) return;
        e.preventDefault();
        // a press during a glide stops it where it is
        if (startRange && motion.target() !== undefined) { motion.flush(startRange); persistZoom({ xZoom: startRange }); }
        const startX = e.clientX;
        const startY = e.clientY;
        const startPan = yPanEff;
        const base = chart.domain;
        const perPx = startRange ? (startRange[1] - startRange[0]) / plotWidth : 0;
        let last: [number, number] | null = startRange;
        setPanning(true);
        const onMove = (m: MouseEvent) => {
            // the chart follows the cursor: dragging right shows lower strikes, dragging down shows higher values
            if (startRange) {
                last = panRangeBy(startRange, base, -(m.clientX - startX) * perPx);
                motion.set(last);
            }
            if (canY) setYPan(clampYPan(startPan + (m.clientY - startY) / plotHeight, limits));
        };
        const end = () => {
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
            cancelPanRef.current = null;
            setPanning(false);
        };
        const onUp = () => {
            end();
            if (!startRange) return;
            motion.flush(last);
            persistZoom({ xZoom: last });
        };
        // Escape: back to where the drag started, nothing is saved
        cancelPanRef.current = () => {
            end();
            setYPan(startPan);
            if (startRange) motion.flush(startRange); // drops a frame still queued, which would move the chart off the restored range
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
    };

    const onChartMouseDown = (state: { activeLabel?: string | number }) => {
        if (typeof state?.activeLabel === 'number') { setDragStart(state.activeLabel); setDragEnd(state.activeLabel); }
    };
    /** Everything right of the plot: the AG, counts and ratio axes and the margin */
    const rightAxesWidth = layout.margin.right + secondaryWidth + RATIO_AXIS_WIDTH + layout.yAxisWidth;
    const chartGuides = GEX_HELP_KEYS.map((k) => tr(k));
    // Hover-intent for the chart tooltip: it shows only once the cursor has stopped for
    // TOOLTIP_DELAY_MS, fades out as soon as the cursor moves again or leaves the chart.
    const [tooltipArmed, setTooltipArmed] = useState(false);
    const tooltipTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const rearmTooltip = () => {
        setTooltipArmed(false);
        if (tooltipTimer.current) clearTimeout(tooltipTimer.current);
        tooltipTimer.current = setTimeout(() => setTooltipArmed(true), TOOLTIP_DELAY_MS);
    };
    const disarmTooltip = () => {
        if (tooltipTimer.current) clearTimeout(tooltipTimer.current);
        tooltipTimer.current = null;
        setTooltipArmed(false);
    };
    useEffect(() => () => { if (tooltipTimer.current) clearTimeout(tooltipTimer.current); }, []);
    useEffect(() => () => { cancelPanRef.current?.(); }, []); // unmounted mid-drag: drop the window listeners
    // Strike under the cursor, for the Cursor table in the sidebar. Updated on every mouse move over the chart
    // (no hover delay, unlike the tooltip), null once the cursor leaves the chart.
    const [cursorStrike, setCursorStrike] = useState<number | null>(null);
    // The same strike as a ref, read synchronously by a right click (the state may not have re-rendered since the pointer moved)
    const cursorStrikeRef = useRef<number | null>(null);
    // Custom level editor: opened at the pointer by a right click, a two-finger click on a trackpad or Ctrl+click on macOS
    const [levelDraft, setLevelDraft] = useState<LevelDraft | null>(null);
    useEffect(() => { setLevelDraft(null); }, [symbol]);
    // 'touch' or 'mouse', from the last press on the chart: on a touch screen the tapped strike stays in the
    // Cursor table when the finger lifts (there is no mouse leave), so it can be read after scrolling down.
    const pointerTypeRef = useRef<string>('mouse');
    // A tap or a finger moving over the chart (touch screens): recharts gives the strike under the finger. The ref too, so a
    // long press reads the strike of its own touch, not one a synthesized mouse move of an earlier tap may or may not have left
    const onChartClick = (state: { activeLabel?: string | number }) => {
        if (typeof state?.activeLabel !== 'number') return;
        cursorStrikeRef.current = state.activeLabel;
        setCursorStrike(state.activeLabel);
    };
    const onChartMouseMove = (state: { activeLabel?: string | number }) => {
        rearmTooltip();
        cursorStrikeRef.current = typeof state?.activeLabel === 'number' ? state.activeLabel : null;
        setCursorStrike(typeof state?.activeLabel === 'number' ? state.activeLabel : null);
        if (dragStart == null) return;
        if (typeof state?.activeLabel === 'number') setDragEnd(state.activeLabel);
    };
    const onChartMouseUp = () => {
        if (dragStart != null && dragEnd != null && dragStart !== dragEnd) {
            const next: [number, number] = [Math.min(dragStart, dragEnd), Math.max(dragStart, dragEnd)];
            zoomTo(next, RESET_ANIM_MS);
        }
        setDragStart(null);
        setDragEnd(null);
    };


    // ---- Chart axes + zoom ---------------------------------------------------
    // Single shared Y axis for every selected metric (no dual-axis split).
    //
    // Now that Put OI/Volume also draw negative (mirroring netGex's existing
    // call/put convention), the domain tracks each side's extent
    // independently - posMax from netGex's positive half + any selected call
    // metric, negMax (a magnitude) from netGex's negative half + any selected
    // put metric - and fits the axis to [-negMax, posMax] rather than forcing
    // a single +/-max symmetric domain. This is a deliberate choice over
    // symmetric: it's what the axis already did for OI/Volume-only selections
    // before this change (a plain [0, max], i.e. negMax implicitly 0 - the
    // positive-only case below reproduces that exactly), so e.g. "Call OI"
    // alone still fills the whole chart height, not just the top half; "Put
    // OI" alone now mirrors that, filling the whole height below zero
    // ([-negMax, 0]) rather than wasting the top half on an empty positive
    // side a forced symmetric domain would leave. Pixels-per-unit is a single
    // linear scale across the whole domain either way, so a call bar and a
    // put bar of equal magnitude still draw with equal height whenever both
    // sides are in play - independent sizing only moves where the zero line
    // sits, it never distorts the relative bar heights.
    // The rows the Y axes are fitted to: the bars inside the default view while the view is not wider than it, all rows
    // when zoomed out further (spot-view.ts fitRows). Panning at the view width keeps the scale steady
    const yFitRows = useMemo(() => (chart ? fitRows(chart.rows, chart.domain, xZoom, defaultView) : []), [chart, xZoom, defaultView]);
    const yBase = useMemo((): [number, number] => {
        if (!chart) return [0, 1];
        let posMax = 0;
        let negMax = 0;
        for (const row of yFitRows) {
            if (hasNetGex) {
                posMax = Math.max(posMax, row.pos);
                negMax = Math.max(negMax, Math.abs(row.neg));
            }
        }
        if (posMax === 0 && negMax === 0) return [0, 1];
        // 5% breathing-room padding above the max / below the min, so the
        // tallest/most-negative bar doesn't visually touch the plot area's
        // top/bottom edge. Padding is added PER SIDE, only on a side that
        // actually has data (posMax/negMax > 0) - a positive-only selection
        // (e.g. "Call OI" alone) keeps its zero baseline exactly at 0
        // instead of gaining an empty padded strip below zero where no bar
        // ever draws; a side with real extent gets the same proportional
        // gap either way.
        const padPos = posMax > 0 ? posMax * 0.05 : 0;
        const padNeg = negMax > 0 ? negMax * 0.05 : 0;
        return [-(negMax + padNeg), posMax + padPos];
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [chart, yFitRows, hasNetGex]);

    // Signed formatting once the domain can actually go negative - true
    // whenever netGex is selected, or any put metric (now also negative) is.
    const yTickFormatter = (v: number) => (layout.compact ? fmtAxisShort(v, yBase[0] < 0) : yBase[0] < 0 ? fmtSignedCompact(v) : fmtCompact(v));
    const xDomain = xZoom ?? chart?.domain ?? ([0, 1] as [number, number]);
    // Zoomed: recharts gets only the strikes in view plus two neighbours on each side (by index, so the lines and areas
    // still run to the edge where strikes are far apart) instead of every strike clipped by allowDataOverflow. The Y domains
    // (yBase, agBase, ...) still come from all of chart.rows, so the scale does not jump while panning.
    const plotRows = useMemo(() => {
        if (!chart) return [];
        if (!xZoom) return chart.rows;
        const rows = chart.rows;
        let lo = 0;
        while (lo < rows.length && rows[lo].strike < xZoom[0]) lo++;
        let hi = rows.length;
        while (hi > 0 && rows[hi - 1].strike > xZoom[1]) hi--;
        return rows.slice(Math.max(0, lo - 2), Math.min(rows.length, hi + 2));
    }, [chart, xZoom]);
    // Width of the plot in px, measured from the X axis line, to turn "labels this close on screen would overlap" into a price gap
    const [plotPx, setPlotPx] = useState(0);
    useLayoutEffect(() => {
        const measure = () => {
            const w = chartBoxRef.current?.querySelector('.recharts-xAxis .recharts-cartesian-axis-line')?.getBoundingClientRect().width ?? 0;
            setPlotPx((prev) => (Math.abs(prev - w) < 1 ? prev : w));
        };
        measure();
        const box = chartBoxRef.current;
        if (!box || typeof ResizeObserver === 'undefined') return;
        const ro = new ResizeObserver(() => window.requestAnimationFrame(measure));
        ro.observe(box);
        return () => ro.disconnect();
        // Not after every render: reading getBoundingClientRect forces a layout, and a render happens on every mouse move.
        // The plot only changes width with the box (observer above) or when the Y axis labels change (domain, ticks)
    }, [chart, yBase[0], yBase[1], chartBoxH, layout]);
    // Two level labels closer than this many px print over each other (wide: rotated 45 degrees, 12 px between text
    // lines; phone: vertical text one font size wide)
    // Net GEX bars: 0.7 of the REGULAR strike step at the current zoom (bar-width.ts), drawn by our own shape, so an adjusted
    // strike in view no longer thins every bar and the width follows the zoom continuously
    const barPx = chart ? barWidthPx(chart.strikeStep, xDomain, plotPx) : null;
    const barShape = useMemo(() => netGexBarShape(barPx), [barPx]);
    const labelGap = plotPx > 0 ? (layout.levelLabelMinGapPx * (xDomain[1] - xDomain[0])) / plotPx : 0;
    // X axis labels: real strikes of the chain only (SPX 7810, 7815, never the 7805.4 of a nice-number axis), as many as fit
    // at about 70 px each (a "7,645" label is ~40 px wide), at most 20
    const STRIKE_LABEL_PX = layout.strikeLabelPx;
    const xTicks = useMemo(() => {
        if (!chart) return [];
        const maxTicks = plotPx > 0 ? Math.max(2, Math.min(20, Math.floor(plotPx / STRIKE_LABEL_PX))) : 20;
        return strikeTicks(chart.rows.map((r) => r.strike), xDomain, maxTicks);
    }, [chart, xDomain[0], xDomain[1], plotPx, STRIKE_LABEL_PX]);

    // ---- AG's own secondary Y axis (deliberate exception to the "one
    // shared Y axis" rule above) ---------------------------------------------
    // AG is always unsigned (absGamma >= 0 by construction) and, by
    // construction, always >= |netGex| at every strike - sharing yBase/
    // yDomain with the signed netGex/OI/Volume convention would either get
    // clipped by that axis' much smaller range or force every other metric's
    // bars down to a sliver next to AG's own larger magnitude. So AG gets its
    // own independent [0, max] domain (plus the same 5%-headroom padding as
    // yBase) instead of any of yBase's signed/symmetry
    // logic, which is specific to netGex/OI/Volume's convention and doesn't
    // apply here.
    const agBase = useMemo((): [number, number] => {
        if (!chart) return [0, 1];
        let max = 0;
        for (const row of yFitRows) max = Math.max(max, row.absGamma ?? 0);
        if (max === 0) return [0, 1];
        return [0, max * 1.05];
    }, [chart, yFitRows]);
    const agTickFormatter = (v: number) => (layout.compact ? fmtAxisShort(v) : fmtCompact(v));

    // ---- OI / Volume counts axis (shared by the four metrics) ---------------
    // Same signed call/put convention as before (calls above zero, puts
    // mirrored below it), same per-side 5% headroom as yBase, but on their own
    // axis now: contracts are not dollars of gamma, and sharing the Net GEX
    // axis made them a flat sliver (see the metrics comment above).
    const cntBase = useMemo((): [number, number] => {
        if (!chart || countMetrics.length === 0) return [0, 1];
        let posMax = 0;
        let negMax = 0;
        for (const row of yFitRows) {
            for (const m of countMetrics) {
                const v = (row as Record<string, number>)[m] ?? 0;
                if (isPutMetric(m)) negMax = Math.max(negMax, v);
                else posMax = Math.max(posMax, v);
            }
        }
        if (posMax === 0 && negMax === 0) return [0, 1];
        return [-(negMax * 1.05), posMax * 1.05];
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [chart, yFitRows, countMetrics.join(',')]);
    const cntTickFormatter = (v: number) => (layout.compact ? fmtAxisShort(v, cntBase[0] < 0) : cntBase[0] < 0 ? fmtSignedCompact(v) : fmtCompact(v));

    // ---- Put/call ratio axis: [0, max plotted ratio] (plotted values are capped at RATIO_PLOT_CAP) ----
    const ratioBase = useMemo((): [number, number] => {
        if (!chart || ratioMetrics.length === 0) return [0, 1];
        let max = 0;
        for (const row of yFitRows) {
            for (const m of ratioMetrics) max = Math.max(max, ((row as Record<string, number | null>)[`${m}Plot`] ?? 0));
        }
        return max === 0 ? [0, 1] : [0, max * 1.05];
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [chart, yFitRows, ratioMetrics.join(',')]);
    // Vertical move limits at factor k: the data range of every shown axis (yPanLimits). The pan in use is the stored one
    // clamped, so a zoom out that leaves less room never shows an empty plot
    const shownYBases = (): [number, number][] => [
        ...(hasNetGex ? [yBase] : []),
        ...(hasAbsoluteGamma ? [agBase] : []),
        ...(countMetrics.length > 0 ? [cntBase] : []),
        ...(ratioMetrics.length > 0 ? [ratioBase] : []),
    ];
    const yLimits = (k: number) => yPanLimits(shownYBases(), k);
    const yPanEff = clampYPan(yPan, yLimits(yZoom));
    /** One vertical zoom step: the value in the middle of the plot stays there once the chart was moved (zoomYKeepCenter) */
    const stepY = (dir: 'in' | 'out') => {
        const k2 = stepYZoom(yZoom, dir);
        if (k2 === yZoom) return;
        applyYZoom(k2, yZoom, yPanEff);
    };
    /** Vertical zoom to factor `k2`, the pan carried over from factor `k` and pan `pan` */
    const applyYZoom = (k2: number, k: number, pan: number) => {
        const first = shownYBases()[0];
        setYZoom(k2);
        setYPan(first ? clampYPan(zoomYKeepCenter(pan, k, k2, first), yLimits(k2)) : 0);
    };
    /** A drag on the numbers of an axis (TradingView way). Escape puts the axis back and the rest of the drag does nothing */
    const startAxisDrag = (axis: 'x' | 'y'): AxisDrag | null => {
        if (!chart) return null;
        const base = chart.domain;
        const k = yZoom;
        const pan = yPanEff;
        // a press during a glide stops it where it is
        const shown = motion.shown();
        if (axis === 'x' && motion.target() !== undefined) { motion.flush(shown); persistZoom({ xZoom: shown ?? base }); }
        const from = shown ?? base;
        const minWidth = minZoomWidth();
        let last: [number, number] | null | undefined;
        let live = true;
        const stop = () => { live = false; cancelPanRef.current = null; };
        cancelPanRef.current = () => {
            stop();
            if (axis === 'y') { setYZoom(k); setYPan(pan); }
            else if (last !== undefined) motion.flush(shown);
        };
        return {
            move: (dx, dy) => {
                if (!live) return;
                if (axis === 'y') { applyYZoom(dragYZoom(k, dy), k, pan); return; }
                // right squeezes, left stretches, as the time axis of the Chart tab does
                last = zoomByFactor(from, base, axisDragScale(dx), minWidth, 0.5);
                motion.set(last);
            },
            end: () => {
                if (!live) return;
                stop();
                if (last === undefined) return;
                motion.flush(last);
                persistZoom({ xZoom: last ?? base });
            },
        };
    };
    const resetXAxis = () => { if (chart && !sameRange(goalZoom(), defaultView)) zoomTo(defaultView, RESET_ANIM_MS); };
    const resetYAxis = () => { setYZoom(1); setYPan(0); };
    /** One step of the Up and Down buttons and Shift + Up / Down: the chart moves by a fifth of the plot height (dir -1 up, 1 down) */
    const panY = (dir: -1 | 1) => {
        const lim = yLimits(yZoom);
        setYPan(clampYPan(yPanEff + dir * Y_PAN_STEP, lim));
    };
    const canPanY = (dir: -1 | 1) => {
        const lim = yLimits(yZoom);
        return dir < 0 ? yPanEff > lim[0] + 1e-9 : yPanEff < lim[1] - 1e-9;
    };
    // why Move Up and Move Down are off: there is nothing to move until the chart is taller than the plot
    const needYZoom = canPanY(-1) || canPanY(1) ? '' : tr('gex.zoom.needY');
    const agDomain = useMemo(() => panScaledDomain(agBase, yZoom, yPanEff), [agBase, yZoom, yPanEff]);
    const cntDomain = useMemo(() => panScaledDomain(cntBase, yZoom, yPanEff), [cntBase, yZoom, yPanEff]);
    const ratioDomain = useMemo(() => panScaledDomain(ratioBase, yZoom, yPanEff), [ratioBase, yZoom, yPanEff]);
    // The lowest negative bar must not reach the "Strikes" caption inside the plot: extend the bottom of the domain so
    // the caption strip (plus a small gap) is empty plot. Only when the domain goes negative, a positive-only
    // selection keeps its zero baseline
    const yDomain = useMemo((): [number, number] => {
        const plotH = chartBoxH - layout.margin.top - layout.margin.bottom - layout.xAxisHeight;
        const zoomed = scaleDomain(yBase, yZoom);
        const fitted: [number, number] = !layout.strikesCaption || yBase[0] >= 0 || plotH <= 4 * STRIKES_CAPTION_H
            ? zoomed
            : [zoomed[1] - (zoomed[1] - zoomed[0]) / (1 - (STRIKES_CAPTION_H + 6) / plotH), zoomed[1]];
        // the vertical move is a share of the whole axis height, the caption strip included, so this axis moves by the same
        // pixels as the others (panScaledDomain)
        return panScaledDomain(fitted, 1, yPanEff);
    }, [yBase, yZoom, yPanEff, chartBoxH, layout]);

    // Sidebar Key Levels card: one plain "Gamma Flip" row, same as every
    // other non-optional level (maxNetGex/minNetGex/maxPain) - not `optional`,
    // so even with no data at all it still shows a placeholder row reading
    // "-". `spot` is likewise never `optional` (GexLevels.spot is a plain
    // `number`, not nullable, whenever `levels` itself is non-null) and
    // carries its own `suffix` - the former "(est.)" badge from the
    // now-removed symbol/spot header block, folded into this row instead of
    // being dropped (see `gex.level.tooltip.spotEstimated` for the matching
    // tooltip variant).
    //
    // Built in a fixed logical order here (matching levelPanelKeysBase'
    // order); the sidebar Card below re-sorts its OWN rendering by strike
    // price descending (see `.sort()` at the JSX usage site) - this array's
    // build order is otherwise unused for display purposes, only for feeding
    // that sort.
    const opex = levels?.opex ?? null;
    const keyLevels: Array<{ key: ToggleableLevelKey; id?: string; label: string; value: number | null; optional?: boolean; suffix?: string; tip?: string }> = [
        { key: 'maxNetGex', label: levelLabel('maxNetGex'), value: levels?.maxNetGex ?? null },
        { key: 'netGexPlus', label: levelLabel('netGexPlus'), value: levels?.netGexPlus ?? null, optional: true },
        { key: 'gammaFlip', label: levelLabel('gammaFlip'), value: levels?.gammaFlip ?? null },
        { key: 'zeroGex', label: levelLabel('zeroGex'), value: levels?.zeroGex ?? null },
        { key: 'spot', label: levelLabel('spot'), value: levels?.spot ?? null, suffix: effSpotIsEstimated ? tr('spot.estimated') : undefined },
        { key: 'minNetGex', label: levelLabel('minNetGex'), value: levels?.minNetGex ?? null },
        { key: 'netGexMinus', label: levelLabel('netGexMinus'), value: levels?.netGexMinus ?? null, optional: true },
        { key: 'sumNetGexPlus', label: levelLabel('sumNetGexPlus'), value: levels?.sumNetGexPlus ?? null, optional: true },
        { key: 'sumNetGexMinus', label: levelLabel('sumNetGexMinus'), value: levels?.sumNetGexMinus ?? null, optional: true },
        { key: 'maxPain', label: levelLabel('maxPain'), value: levels?.maxPain ?? null },
        // The tables show every level whatever is switched on (owner, 2026-11-27): the Metrics and Levels chips choose what
        // the CHART draws, never which rows the tables have. So Max AG is here with the AG metric off too
        { key: 'maxAbsGamma', label: levelLabel('maxAbsGamma'), value: levels?.maxAbsGamma ?? null, optional: true },
        // Sigma: one row per strike of the chosen mode ("Sigma +1σ"), with the Sigma level chip off too
        ...sigmaLines(levels, sigmaView).map((l) => ({
            key: 'sigma' as const, id: l.key, label: `${levelLabel('sigma')} ${l.level.side > 0 ? '+' : '−'}${l.text}`, value: l.strike, optional: true,
        })),
        // OPEX (from the candles, src/opex.ts): the low and the high of the last OPEX day with its date and whether a later
        // session traded beyond it; the tooltip has the counts of the loaded candles. No rows without candles, VIX or futures
        ...(opex ? [
            { key: 'opexLow' as const, id: 'opex:low', label: `${tr('gex.chart.opexLow')} ${opexDate(opex.last.day, lang)}`, value: opex.last.low, optional: true, suffix: tr(opex.last.sweptLow ? 'gex.level.opexSwept' : 'gex.level.opexOpen'), tip: opexSideText(opex, 'low', tr, lang) },
            { key: 'opexHigh' as const, id: 'opex:high', label: `${tr('gex.chart.opexHigh')} ${opexDate(opex.last.day, lang)}`, value: opex.last.high, optional: true, suffix: tr(opex.last.takenHigh ? 'gex.level.opexTaken' : 'gex.level.opexNotTaken'), tip: opexSideText(opex, 'high', tr, lang) },
        ] : []),
    ];

    // Values panel open/closed: per-viewer convenience, remembered in localStorage
    // (reads and writes are guarded, the panel works without storage).
    const VALUES_OPEN_KEY = 'gex.valuesOpen.v1';
    const [valuesOpen, setValuesOpen] = useState<boolean>(() => {
        try { return localStorage.getItem(VALUES_OPEN_KEY) === '1'; } catch { return false; }
    });
    const toggleValues = () => setValuesOpen((open) => {
        const next = !open;
        try { localStorage.setItem(VALUES_OPEN_KEY, next ? '1' : '0'); } catch { /* ignore */ }
        return next;
    });
    // Rows of the Levels table (sidebar, bottom) and of the Values table under the chart: one list (src/level-rows.ts) drives
    // both tables, so a level sits in the same row of each. From `lg` the rows also share their tops: the sidebar is the one
    // scroller and the Values table follows it (src/use-levels-values-sync.ts; owner 2026-12-07: "levels must be scrolled up
    // if we open values table, so they will be in agreement with values").
    // The user's custom levels are NOT in these tables (owner's decision, to keep the tables simple): they live on the charts
    // and in the Levels panel above.
    const levelRows = levelTableRows(keyLevels, profile);
    const valuesShown = levelRows.some((r) => r.point);
    const sync = useLevelsValuesSync(valuesShown, valuesOpen);
    useEffect(() => watchScrollFade(sync.aside.current), [sync.aside]);

    // Cursor table rows: the profile row of the strike under the mouse (or the tapped one on a touch screen),
    // empty while there is none. A ratio with no call side on a real strike still shows the dash.
    const cursorPoint = cursorStrike != null ? profile.find((p) => p.strike === cursorStrike) ?? null : null;
    const cursorPc = cursorPoint ? pcRatioByStrike(cursorPoint) : null;
    const cursorRows: Array<{ label: string; value: string; color: string; valueClass?: string }> = [
        { label: tr('gex.values.strike'), value: cursorPoint ? fmt(cursorPoint.strike) : '', color: '#94a3b8' },
        {
            label: tr('gex.metric.netGex'),
            value: cursorPoint ? fmtSignedCompact(cursorPoint.netGex) : '',
            color: cursorPoint && cursorPoint.netGex < 0 ? metricColors.netGexNeg : metricColors.netGexPos,
            valueClass: cursorPoint ? (cursorPoint.netGex > 0 ? 'text-[var(--gex-pos)]' : cursorPoint.netGex < 0 ? 'text-[var(--gex-neg)]' : undefined) : undefined,
        },
        { label: tr('gex.metric.absoluteGamma'), value: cursorPoint ? fmtCompact(cursorPoint.absGamma) : '', color: metricColors.absoluteGamma },
        { label: tr('gex.metric.callOi'), value: cursorPoint ? fmtInt(cursorPoint.callOi) : '', color: metricColors.callOi },
        { label: tr('gex.metric.putOi'), value: cursorPoint ? fmtInt(cursorPoint.putOi) : '', color: metricColors.putOi },
        { label: tr('gex.metric.callVolume'), value: cursorPoint ? fmtInt(cursorPoint.callVolume) : '', color: metricColors.callVolume },
        { label: tr('gex.metric.putVolume'), value: cursorPoint ? fmtInt(cursorPoint.putVolume) : '', color: metricColors.putVolume },
        { label: tr('gex.metric.pcRatioOi'), value: cursorPc ? (cursorPc.byOi != null ? fmt(cursorPc.byOi) : na) : '', color: metricColors.pcRatioOi },
        { label: tr('gex.metric.pcRatioVolume'), value: cursorPc ? (cursorPc.byVolume != null ? fmt(cursorPc.byVolume) : na) : '', color: metricColors.pcRatioVolume },
    ];

    const box = 'flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5';
    const emptyBox = 'grid h-full min-h-[240px] place-items-center rounded-xl border border-dashed border-slate-300 dark:border-slate-700 px-4 text-center text-sm text-slate-400';

    // Gate is now just "is a ticker loaded" (meta exists): the picker + Load
    // button live in the shared panel (main.tsx), so a loaded ticker with
    // nothing fetched yet for the selected expirations is an expected,
    // incomplete-until-Load state (quotes/levels below), not an error - see
    // main.tsx's gexQuotesByExp comment. Previously this also required
    // `gexExpirations.length > 0` (data already loaded for SOME expiration),
    // which no longer applies since this tab no longer restricts selection to
    // already-loaded dates.
    if (!symbol) {
        return (
            <main className="mx-auto w-full px-4 pt-4 lg:px-6">
                <div className={emptyBox}>{tr('gex.empty.noData')}</div>
            </main>
        );
    }

    // Futures-priced volatility index (VIX, VXN) with no real levels: either
    // settings.vixFuturesPricing is off, or it's on but Black-76 pricing
    // failed for every selected quote (no `forward` resolved) - App's
    // useGexLevels already decided `levels` is null for exactly these cases
    // (see its doc comment), so this is the only gate needed here. When
    // `levels` IS present (pricing succeeded), fall through to the normal
    // rendering path below - same computeGexProfile/computeGexLevels output
    // as every other symbol, just built from each quote's own forward
    // (src/gex.ts section 9) instead of one shared spot. The Desk tab (plain
    // chain table) was always unaffected either way.
    if (isFuturesPriced && !levels) {
        return (
            <main className="mx-auto w-full px-4 pt-4 lg:px-6">
                <div className={emptyBox}>{tr('gex.empty.futuresPriced', { symbol })}</div>
            </main>
        );
    }

    const chartMessage = selectedExps.length === 0
        ? tr('gex.empty.noSelection')
        : !chart ? tr(oiUnknown ? 'gex.empty.noOi' : 'gex.empty.noGamma') : null;

    return (
        <main className="mx-auto flex w-full flex-1 flex-col px-4 pt-4 lg:min-h-0 lg:px-6">
            {/* ---- Metrics + Levels: the toolbar row shared with the Board and Chart tabs (components/ToolbarRow.tsx) ---- */}
            <ToolbarRow metrics={metrics} setMetrics={setMetrics} levels={levels} symbol={symbol} colorTheme={settings.colorTheme} spotEstimated={effSpotIsEstimated} />

            {provider.mode === 'lazy' && (
                <div className="mb-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3 py-2 text-xs text-slate-500 dark:text-slate-400">
                    {tr('gex.lazyHint')}
                </div>
            )}

            {/* Futures-priced symbol WITH real levels (toggle on, pricing
                succeeded): the Key Levels below are computed per-expiration-
                forward, not spot (section 9) - say so, briefly. */}
            {isFuturesPriced && levels && (
                <div className="mb-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3 py-2 text-xs text-slate-500 dark:text-slate-400">
                    {tr('gex.futuresPricedHint', { symbol })}
                </div>
            )}

            {/* Big screens: sidebar (Metrics, Cursor, Levels) on the left, chart and Values on the right.
                Small screens: one column in this order, Metrics, chart, then Levels and Values side by
                side in ONE row (a two column grid), Values always open and scrolling sideways inside its
                column. The sidebar and the right column are `display: contents` there, so their
                children are the grid items and `order` puts Levels and Values after the chart. */}
            <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-0 gap-y-4 lg:flex lg:min-h-0 lg:flex-1 lg:flex-row lg:gap-4">
                {/* ---- Sidebar: Cursor, Metrics, Levels ---- */}
                {/* From `lg` up the sidebar has the height of the window: the Cursor card gives way first (it scrolls), and when even
                    that is not enough the sidebar itself scrolls, the page never does. Cursor is on top (owner 2026-12-07: "move
                    Cursor table above Metrics and Levels", "as it is not so important when I scroll up"): when Values opens and
                    the sidebar slides to its bottom, Cursor is the card that leaves the view first. On a phone `order` keeps
                    Metrics, chart, Cursor, Levels */}
                <aside ref={sync.aside} data-gex-sidebar className="themed-scroll contents lg:flex lg:min-h-0 lg:w-[320px] lg:shrink-0 lg:flex-col lg:gap-4 lg:overflow-y-auto">
                    {/* Cursor: the data of the strike under the mouse, live while the cursor moves over the chart.
                        It takes all the space above Metrics and Levels (flex-1), its rows share that height. The card is
                        ALWAYS there (empty values while the pointer is not over the plot): when it was only rendered with a
                        cursor, the sidebar changed size every time the pointer crossed the strike axis and Levels jumped. */}
                    {(
                        <section className="order-3 col-span-2 flex min-h-[9.5rem] flex-col overflow-hidden rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/60 lg:order-none lg:col-auto lg:flex-1">
                            <h3 className={'border-b border-slate-200 dark:border-slate-700 px-3 py-1.5 text-center ' + HEADING_CLASS}>{tr('gex.sidebar.cursor')}</h3>
                            {/* The rows keep the common height and start at the top, the card takes the space above Metrics and
                                Levels, and when that space is smaller than the rows the list scrolls instead of growing the page */}
                            <div ref={watchScrollFade} data-cursor-list className="themed-scroll flex min-h-0 flex-1 flex-col overflow-y-auto px-3 py-1">
                                {cursorRows.map((r) => (
                                    <div key={r.label} className={`flex ${SIDEBAR_ROW_H} shrink-0 items-center justify-between gap-3 text-sm`}>
                                        <span className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
                                            <span className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: r.color }} aria-hidden="true" />
                                            {r.label}
                                        </span>
                                        <span className={'font-medium tabular-nums ' + (r.valueClass ?? 'text-slate-800 dark:text-slate-100')}>{r.value}</span>
                                    </div>
                                ))}
                            </div>
                        </section>
                    )}
                    {/* One Metrics table instead of the old OI Volume / GEX Analysis /
                        P/C Ratio cards: every total in one place, each row with the
                        color of the matching chart series (custom colors included). */}
                    <Card title={tr('gex.sidebar.metrics')} className="order-2 col-span-2 lg:order-none lg:col-auto">
                        {/* Total Net GEX first, then Regime, then one total per metric in the
                            order of the metric toggles above the chart (GEX_METRICS): AG, Call
                            OI, Put OI, Call Volume, Put Volume, P/C OI, P/C Volume. */}
                        <Row
                            label={tr('gex.sidebar.totalNetGex')}
                            value={levels && profile.length ? `${fmtSignedCompact(levels.totalNetGex)} ${tr('gex.unit')}` : na}
                            valueClass={netClass}
                            dotColor={net < 0 ? metricColors.netGexNeg : metricColors.netGexPos}
                        />
                        {/* Regime value: green for positive gamma, red for negative, grey for neutral */}
                        <Row
                            label={tr('gex.sidebar.regime')}
                            value={tr('gex.regime.' + regime)}
                            valueClass={regime === 'positive' ? 'text-[var(--gex-pos)]' : regime === 'negative' ? 'text-[var(--gex-neg)]' : 'text-slate-500 dark:text-slate-400'}
                            dotColor={regime === 'negative' ? metricColors.netGexNeg : regime === 'positive' ? metricColors.netGexPos : AXIS_NEUTRAL}
                        />
                        <Row
                            label={tr('gex.sidebar.totalAg')}
                            value={profile.length ? `${fmtCompact(sumAbsGamma(profile))} ${tr('gex.unit')}` : na}
                            dotColor={metricColors.absoluteGamma}
                        />
                        <Row label={tr('gex.sidebar.totalCallOi')} value={oiUnknown ? na : fmtInt(totals.callOi)} dotColor={metricColors.callOi} />
                        <Row label={tr('gex.sidebar.totalPutOi')} value={oiUnknown ? na : fmtInt(totals.putOi)} dotColor={metricColors.putOi} />
                        <Row label={tr('gex.sidebar.totalCallVolume')} value={oiUnknown ? na : fmtInt(totals.callVolume)} dotColor={metricColors.callVolume} />
                        <Row label={tr('gex.sidebar.totalPutVolume')} value={oiUnknown ? na : fmtInt(totals.putVolume)} dotColor={metricColors.putVolume} />
                        <Row label={tr('gex.sidebar.pcRatioOi')} value={pcr.byOi != null ? fmt(pcr.byOi) : na} dotColor={metricColors.pcRatioOi} />
                        <Row label={tr('gex.sidebar.pcRatioVolume')} value={pcr.byVolume != null ? fmt(pcr.byVolume) : na} dotColor={metricColors.pcRatioVolume} />
                    </Card>
                    {/* Levels sits at the bottom of the sidebar (mt-auto), level by level with the Values table under the
                        chart: the same rows (levelTableRows) and row height, and from `lg` the same tops (useLevelsValuesSync) */}
                    <section data-levels-card className="order-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/60 max-lg:rounded-r-none max-lg:border-r-0 lg:order-none lg:mt-auto">
                        <h3 className={'px-3 py-1.5 text-center ' + HEADING_CLASS}>{tr('gex.sidebar.keyLevels')}</h3>
                        <div className="border-t border-slate-200 dark:border-slate-700">
                            <div ref={sync.levelsHead} data-levels-head className={`flex ${LEVEL_ROW_H} items-center justify-between border-b border-slate-200 dark:border-slate-700 px-3 text-xs text-slate-500 dark:text-slate-400`}>
                                <span className="font-medium">{tr('gex.values.level')}</span>
                                <span className="font-medium">{tr('gex.values.strike')}</span>
                            </div>
                            {levelRows.map((r) => (
                                <div key={r.rowKey} data-level-row={r.rowKey} className={`flex ${LEVEL_ROW_H} items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-700/50 px-3 text-sm last:border-0`}>
                                    <LevelName dot={GEX_LEVEL_COLORS[r.key].dot} label={r.label} />
                                    <LevelStrike
                                        id={r.rowKey}
                                        value={r.value != null ? fmt(r.value) : na}
                                        suffix={r.value != null ? r.suffix : undefined}
                                        tip={r.tip}
                                        unavailable={r.key === 'gammaFlip' && levels?.gammaFlipUnavailable ? gammaFlipUnavailableText(levels, tr) : undefined}
                                    />
                                </div>
                            ))}
                        </div>
                    </section>
                </aside>

                {/* ---- Main chart ---- */}
                <div className="contents lg:flex lg:min-h-0 lg:min-w-0 lg:flex-1 lg:flex-col lg:gap-4">
                {/* A phone: the card runs from edge to edge (out of the page gutter) with a 4 px frame, every pixel goes to the plot */}
                <section ref={fs.ref as React.RefObject<HTMLElement>} className={'order-1 col-span-2 flex min-w-0 flex-1 flex-col border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/60 lg:order-none lg:col-auto lg:min-h-0 ' + (layout.compact ? '-mx-4 rounded-none border-x-0 p-1' : 'rounded-xl p-2 sm:p-3') + (fs.full ? ' !fixed inset-0 z-[60] !mx-0 !rounded-none !bg-white dark:!bg-slate-900' : '')}>
                    {/* Header: the HORIZONTAL zoom row centered above the chart as `<- - x + ->`, the
                        metrics other than Net GEX and AG at the top right (those two are written above
                        their own axes inside the chart). The strike axis caption is at the bottom. */}
                    <div ref={headerCallbackRef} className={'grid grid-cols-[1fr_auto_1fr] gap-2 ' + (layout.compact ? 'mb-1 items-center' : 'mb-2 items-start')}>
                        {/* a phone has one help button here, the Net GEX caption next to it (the AG one before the full screen button
                            on the right), so the plot needs no caption strip; the wide chart keeps a full screen button in both corners */}
                        {layout.compact ? (
                            <div className="flex min-w-0 items-center gap-1">
                                <HelpButton label={tr('gex.help.label')} paragraphs={chartGuides} align="left" buttonClass={ZOOM_BTN} />
                                {chart && hasNetGex && (
                                    <span data-axis-caption="net" className="truncate text-xs font-semibold" style={{ color: net > 0 ? metricColors.netGexPos : metricColors.netGexNeg }}>{metricLabel('netGex')}</span>
                                )}
                            </div>
                        ) : (
                            <div><FullscreenButton full={fs.full} onToggle={fs.toggle} /></div>
                        )}
                        <div className="flex items-center gap-1 text-xs text-slate-400">
                            <Tip text={tr('gex.zoom.panLeft')}>
                                <button
                                    type="button"
                                    onClick={() => panX(-1)}
                                    disabled={!canPanX(-1)}
                                    aria-label={tr('gex.zoom.panLeft')}
                                    className={ZOOM_BTN + (!canPanX(-1) ? ' opacity-40' : '')}
                                >
                                    <ZoomIcon kind="left" />
                                </button>
                            </Tip>
                            <Tip text={tr('gex.zoom.panDown') + needYZoom}><button type="button" onClick={() => panY(1)} disabled={!canPanY(1)} data-y-pan="down" aria-label={tr('gex.zoom.panDown')} className={ZOOM_BTN + (!canPanY(1) ? ' opacity-40' : '')}><ZoomIcon kind="down" /></button></Tip>
                            <Tip text={tr('gex.zoom.xOut') + tr('gex.zoom.shiftY')}><button type="button" onClick={(e) => (e.shiftKey ? stepY('out') : zoomX('out'))} aria-label={tr('gex.zoom.xOut')} className={ZOOM_BTN}><ZoomIcon kind="minus" /></button></Tip>
                            <Tip text={tr('gex.zoom.resetH')}>
                                <button
                                    type="button"
                                    onClick={resetZoom}
                                    disabled={sameRange(xZoom, defaultView) && yZoom === 1}
                                                                    aria-label={tr('gex.zoom.resetH')}
                                    className={ZOOM_BTN + (sameRange(xZoom, defaultView) && yZoom === 1 ? ' opacity-40' : '')}
                                >
                                    <ZoomIcon kind="reset" />
                                </button>
                            </Tip>
                            <Tip text={tr('gex.zoom.xIn') + tr('gex.zoom.shiftY')}><button type="button" onClick={(e) => (e.shiftKey ? stepY('in') : zoomX('in'))} aria-label={tr('gex.zoom.xIn')} className={ZOOM_BTN}><ZoomIcon kind="plus" /></button></Tip>
                            <Tip text={tr('gex.zoom.panUp') + needYZoom}><button type="button" onClick={() => panY(-1)} disabled={!canPanY(-1)} data-y-pan="up" aria-label={tr('gex.zoom.panUp')} className={ZOOM_BTN + (!canPanY(-1) ? ' opacity-40' : '')}><ZoomIcon kind="up" /></button></Tip>
                            <Tip text={tr('gex.zoom.panRight')}>
                                <button
                                    type="button"
                                    onClick={() => panX(1)}
                                    disabled={!canPanX(1)}
                                    aria-label={tr('gex.zoom.panRight')}
                                    className={ZOOM_BTN + (!canPanX(1) ? ' opacity-40' : '')}
                                >
                                    <ZoomIcon kind="right" />
                                </button>
                            </Tip>
                        </div>
                        {/* the full screen button sits in both top corners, the right one after the metrics */}
                        <div className={'flex min-w-0 justify-end text-right ' + (layout.compact ? 'items-center gap-1' : 'items-start gap-2')}>
                            <h3 className={'min-w-0 ' + (layout.compact ? 'truncate text-xs font-semibold' : HEADING_CLASS)}>
                                {otherMetrics.map((m, i) => (
                                    <React.Fragment key={m}>
                                        {i > 0 && <span className="text-slate-400">, </span>}
                                        <span style={{ color: metricColors[m] }}>{metricLabel(m)}</span>
                                    </React.Fragment>
                                ))}
                            </h3>
                            {layout.compact && chart && hasAbsoluteGamma && (
                                <span className="shrink-0 text-xs font-semibold" style={{ color: metricColors.absoluteGamma }}>{metricLabel('absoluteGamma')}</span>
                            )}
                            <FullscreenButton full={fs.full} onToggle={fs.toggle} />
                        </div>
                    </div>
                    {/* select-none: dragging across the chart to zoom (onChartMouseDown/
                        onChartMouseUp below) is a mousedown+drag+mouseup gesture over plain
                        SVG <text> elements (axis ticks, Key Level labels) - without this,
                        the browser's default text-selection drag kicks in at the same time,
                        visibly highlighting those labels mid-drag. Scoped to just this chart
                        container, not the whole page, so text elsewhere (inputs, sidebar
                        values, etc.) stays normally selectable. */}
                    <div
                        ref={chartBoxCallbackRef}
                        // browser checks read the drawn strike range and the bar width (zoom-smooth.e2e.ts)
                        data-x-domain={chart ? xDomain[0] + ',' + xDomain[1] : undefined}
                        data-bar-px={barPx ?? undefined}
                        className={'relative select-none touch-pan-y ' + (layout.compact ? '' : 'h-[420px] sm:h-[360px] lg:h-auto lg:min-h-[240px] lg:flex-1') + (fs.full ? ' !h-auto flex-1' : '') + (panning ? ' cursor-grabbing' : xZoom || yLimits(yZoom)[1] > yLimits(yZoom)[0] ? ' cursor-grab' : '')}
                        // A phone: the box fills the screen under the sticky bar and the button row (phoneChartHeight)
                        style={layout.compact && !fs.full ? { height: phoneChartHeight(topBarH, headerH + PHONE_CARD_CHROME_PX) } : undefined}
                        onPointerDownCapture={(e) => { pointerTypeRef.current = e.pointerType; }}
                        onMouseDownCapture={onChartPointerDownCapture}
                        onContextMenu={(e) => { if (openLevelEditor(e)) e.preventDefault(); }}
                        onDoubleClick={resetZoom}
                    >
                        <FadePresence value={levelDraft}>
                            {(d) => (
                                <CustomLevelEditor
                                    key={`${d.x}:${d.y}`}
                                    draft={d}
                                    boxWidth={chartBoxRef.current?.clientWidth ?? 0}
                                    onSave={saveLevel}
                                    onCancel={() => setLevelDraft(null)}
                                    onDelete={deleteLevel}
                                />
                            )}
                        </FadePresence>
                        {/* Chart controls guide: a "?" button in each bottom corner, over the empty strip under the plot
                            (only the level labels use that space), one paragraph per instruction */}
                        {!layout.compact && <div className="absolute bottom-0 left-0 z-20"><HelpButton label={tr('gex.help.label')} paragraphs={chartGuides} align="left" buttonClass={ZOOM_BTN} /></div>}
                        {!layout.compact && <div className="absolute bottom-0 right-0 z-20"><HelpButton label={tr('gex.help.label')} paragraphs={chartGuides} align="right" buttonClass={ZOOM_BTN} /></div>}
                        {/* The numbers of every axis can be dragged to zoom that axis */}
                        {chart && !chartMessage && ([
                            { name: 'y-left', axis: 'y', style: { left: 0, width: layout.margin.left + layout.yAxisWidth, top: 0, bottom: layout.margin.bottom + layout.xAxisHeight } },
                            { name: 'y-right', axis: 'y', style: { right: 0, width: rightAxesWidth, top: 0, bottom: layout.margin.bottom + layout.xAxisHeight } },
                            { name: 'x', axis: 'x', style: { left: layout.margin.left + layout.yAxisWidth, right: rightAxesWidth, bottom: layout.margin.bottom, height: layout.xAxisHeight } },
                        ] as const).map((z) => (
                            <AxisDragZone
                                key={z.name}
                                name={z.name}
                                axis={z.axis}
                                style={z.style}
                                enabled={!panning && dragStart === null}
                                onStart={() => startAxisDrag(z.axis)}
                                onReset={z.axis === 'x' ? resetXAxis : resetYAxis}
                            />
                        ))}
                        {/* "Strikes": centered inside the plot, in the strip right above the X axis line, over the
                            strike numbers. */}
                        {chart && layout.strikesCaption && (
                            <span
                                className="pointer-events-none absolute z-10 -translate-x-1/2 whitespace-nowrap text-sm font-medium text-slate-800 dark:text-white"
                                style={{
                                    left: `calc(50% + ${(layout.margin.left + layout.yAxisWidth - rightAxesWidth) / 2}px)`,
                                    bottom: layout.margin.bottom + layout.xAxisHeight + 2,
                                    height: STRIKES_CAPTION_H,
                                    lineHeight: `${STRIKES_CAPTION_H}px`,
                                }}
                            >
                                {tr('gex.axis.strikes')}
                            </span>
                        )}
                        {/* Axis captions: Net GEX ends at the right edge of its labels, AG starts at the left edge of its labels */}
                        {chart && !layout.compact && metrics.includes('netGex') && (
                            <span
                                data-axis-caption="net"
                                className={'pointer-events-none absolute top-0 z-10 whitespace-nowrap text-sm font-semibold ' + (captionX.net === null ? '-translate-x-1/2' : '-translate-x-full')}
                                style={{ left: captionX.net ?? layout.margin.left + layout.yAxisWidth / 2, color: net > 0 ? metricColors.netGexPos : metricColors.netGexNeg }}
                            >
                                {metricLabel('netGex')}
                            </span>
                        )}
                        {chart && !layout.compact && metrics.includes('absoluteGamma') && (
                            <span
                                className={'pointer-events-none absolute top-0 z-10 whitespace-nowrap text-sm font-semibold ' + (captionX.ag !== null ? '' : 'translate-x-1/2')}
                                style={captionX.ag === null
                                    ? { right: layout.margin.right + secondaryWidth + RATIO_AXIS_WIDTH + layout.yAxisWidth / 2, color: metricColors.absoluteGamma }
                                    : { left: captionX.ag, color: metricColors.absoluteGamma }}
                            >
                                {metricLabel('absoluteGamma')}
                            </span>
                        )}
                        {chartMessage || !chart ? (
                            <div className={emptyBox}>{chartMessage}</div>
                        ) : (
                            <ResponsiveContainer width="100%" height="100%">
                                {/* ComposedChart, not BarChart: recharts 3.x's <Area> component
                                    explicitly refuses to render (returns null, see its own
                                    source comment: "nothing stopping us... except for
                                    historical reasons") unless the surrounding container's
                                    chartName is 'AreaChart' or 'ComposedChart' - <Bar>/
                                    <ReferenceLine>/<ReferenceArea> carry no such restriction,
                                    so switching the container is a no-op for everything else
                                    already here. Both wrappers share the exact same
                                    defaultTooltipEventType ('axis'), which is what our custom
                                    <Tooltip content> relies on - verified live (Playwright)
                                    that AG's filled area actually renders once this changed
                                    (it silently mounted zero DOM output under <BarChart>,
                                    despite registering a Legend entry). */}
                                <ComposedChart
                                    data={plotRows}
                                    // bottom: 110 (widened from 8) makes room for the Key Level
                                    // diagonal labels now hanging BELOW the X axis (see
                                    // renderRotatedLevelLabel's doc comment) - the longest chart
                                    // label text ("Net GEX+") at this -45deg rotation and
                                    // 10px font needs roughly BOTTOM_GAP (28px, clears the axis'
                                    // own numeric tick labels) + ~60px of diagonal vertical extent
                                    // + a little slack; verified live (Playwright) that 110px
                                    // keeps every label fully on-screen, not clipped by the
                                    // chart's own bottom edge.
                                    margin={layout.margin}
                                    // No recharts accessibility layer: it makes the svg focusable (tabindex 0), so a click
                                    // on the chart drew the browser's bright focus ring, and it moves the tooltip with the
                                    // arrow keys, which the chart's own keyboard shortcuts already use.
                                    accessibilityLayer={false}
                                    // hands the AG ring holes mask to the AG area layer (index.css .gex-ag-area)
                                    style={agHolesStyle(agIds)}
                                    stackOffset="sign"
                                    // recharts' own bar width is only the fallback until the plot is measured (barShape)
                                    barCategoryGap="15%"
                                    onMouseDown={onChartMouseDown}
                                    onMouseMove={onChartMouseMove}
                                    onClick={onChartClick}
                                    onTouchStart={onChartClick}
                                    onTouchMove={onChartClick}
                                    onMouseLeave={() => { disarmTooltip(); if (pointerTypeRef.current !== 'touch') { cursorStrikeRef.current = null; setCursorStrike(null); } }}
                                    onMouseUp={onChartMouseUp}
                                >
                                    <CartesianGrid stroke="#94a3b8" strokeOpacity={0.15} vertical={false} />
                                    {/* X: explicit `ticks` (xTicks, strikeTicks in zoom-pan.ts), only strikes that exist in
                                        the chain, on a round step, as many as fit the plot width, recomputed for the zoomed
                                        domain. A tickCount here made recharts pick nice numbers off the domain edges
                                        (7,645.4, 7,665.4, ...) that are no strike at all. Y keeps tickCount 8: candidate
                                        counts that recharts thins out (interval="preserveEnd") when labels would collide */}
                                    <XAxis
                                        dataKey="strike"
                                        height={layout.xAxisHeight}
                                        type="number"
                                        domain={xDomain}
                                        allowDataOverflow
                                        ticks={xTicks}
                                        tick={{ fill: '#94a3b8', fontSize: layout.tickFont }}
                                        stroke="#94a3b8"
                                        tickFormatter={(v: number) => fmt(v, v % 1 === 0 ? 0 : Number.isInteger(v * 10) ? 1 : 2)}
                                    />
                                    {/* axisLine/tickLine hidden on both Y axes (left/primary and
                                        right/AG) - visually minimal, floating tick VALUES only,
                                        no axis line or tick marks. Left-axis numbers already
                                        right-align by default (orientation="left" -> recharts'
                                        own getTickTextAnchor gives textAnchor="end"); right-axis
                                        (AG) numbers already left-align by default
                                        (orientation="right" -> textAnchor="start") - both read as
                                        "pointing into" the plot area with no extra tick-anchor
                                        prop needed, verified live. Only rendered while something
                                        actually plots against it (hasNetGex/countMetrics) -
                                        selecting AG alone (no Bar uses the primary axis) hides
                                        this axis instead of showing a meaningless default [0,1]
                                        scale next to real data on the AG axis. */}
                                    <YAxis
                                        domain={yDomain}
                                        allowDataOverflow
                                        tickCount={layout.yTickCount}
                                        axisLine={false}
                                        tickLine={false}
                                        tick={hasNetGex ? coloredTick((v) => netGexAxisColor(v, metricColors), yTickFormatter, undefined, layout.tickFont) : false}
                                        stroke="#94a3b8"
                                        width={layout.yAxisWidth}
                                        tickFormatter={yTickFormatter}
                                    />
                                    {/* AG's own secondary axis (see agBase/agDomain above) - only
                                        rendered while AG is selected, orientation="right" so it
                                        reads as visually distinct from the primary (left) axis
                                        every other metric shares. */}
                                    <YAxis
                                        yAxisId="ag"
                                        orientation="right"
                                        domain={agDomain}
                                        allowDataOverflow
                                        tickCount={6}
                                        axisLine={false}
                                        tickLine={false}
                                        tick={hasAbsoluteGamma ? { fill: metricColors.absoluteGamma, fontSize: layout.tickFont } : false}
                                        stroke={metricColors.absoluteGamma}
                                        width={layout.yAxisWidth}
                                        tickFormatter={agTickFormatter}
                                    />
                                    {/* Counts axis (OI / Volume areas) and ratio axis (P/C lines):
                                        always mounted like the AG axis so toggling a metric never
                                        moves the plot, ticks only while something plots on them. */}
                                    <YAxis
                                        yAxisId="cnt"
                                        orientation="right"
                                        domain={cntDomain}
                                        allowDataOverflow
                                        tickCount={6}
                                        axisLine={false}
                                        tickLine={false}
                                        tick={countMetrics.length > 0 ? coloredTick((v) => countAxisColor(v, countMetrics, metricColors), cntTickFormatter, undefined, layout.tickFont) : false}
                                        stroke="#94a3b8"
                                        width={secondaryWidth}
                                        tickFormatter={cntTickFormatter}
                                    />
                                    <YAxis
                                        yAxisId="ratio"
                                        orientation="right"
                                        domain={ratioDomain}
                                        allowDataOverflow
                                        tickCount={6}
                                        axisLine={false}
                                        tickLine={false}
                                        tick={ratioMetrics.length > 0 ? coloredTick(() => ratioAxisColor(ratioMetrics, metricColors), (v) => fmt(v), { dx: -10, anchor: 'end' }, layout.tickFont) : false}
                                        stroke="#94a3b8"
                                        width={RATIO_AXIS_WIDTH}
                                        tickFormatter={(v: number) => fmt(v)}
                                    />
                                    {/* Hover tooltip: fades in and out like every other tooltip, no gliding. recharts
                                        hides its wrapper instantly (visibility) and slides it between positions (a
                                        transform transition), so the wrapper is forced visible and not animated
                                        (`isAnimationActive` off, `wrapperStyle`) and the CONTENT fades through its own
                                        opacity, keeping the last hovered row on screen while it fades out. */}
                                    <Tooltip
                                        cursor={{ fill: '#94a3b8', fillOpacity: 0.12 }}
                                        isAnimationActive={false}
                                        wrapperStyle={{ visibility: 'visible', pointerEvents: 'none' }}
                                        content={({ active, payload }: { active?: boolean; payload?: ReadonlyArray<{ payload?: Record<string, number | null> }> }) => {
                                            const live = active && payload && payload[0] ? payload[0].payload : null;
                                            if (live) lastTooltipRow.current = live;
                                            const row = lastTooltipRow.current;
                                            if (!row) return null;
                                            return (
                                                <TooltipFade shown={!!live && tooltipArmed}>
                                                    <div className="text-slate-500 dark:text-slate-400">{tr('chain.strike')} {fmt(row.strike as number)}</div>
                                                    {metrics.flatMap((m) => (m === 'netGex' && split
                                                        // split view: the two bars of the strike (call GEX, put GEX), then their net
                                                        ? [['pos', metricColors.netGexPos, `${metricLabel('netGex')} (+)`], ['neg', metricColors.netGexNeg, `${metricLabel('netGex')} (−)`]].map(([key, color, label]) => (
                                                            <div key={key} className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-100">
                                                                <span className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: color }} aria-hidden="true" />
                                                                {label}: {`${fmtSignedCompact(row[key] ?? 0)} ${tr('gex.unit')}`}
                                                            </div>
                                                        )).concat([(
                                                            <div key={m} className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-100">
                                                                <span className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: colorFor('netGex', (row.netGex as number) >= 0 ? 'pos' : 'neg') }} aria-hidden="true" />
                                                                {tr('gex.metric.netGex')}: {fmtMetricValue(m, metricValue(m, row))}
                                                            </div>
                                                        )])
                                                        : [(
                                                        <div key={m} className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-100">
                                                            <span
                                                                className="inline-block h-2 w-2 shrink-0 rounded-full"
                                                                style={{ background: m === 'netGex' ? colorFor('netGex', (row.netGex as number) >= 0 ? 'pos' : 'neg') : colorFor(m) }}
                                                                aria-hidden="true"
                                                            />
                                                            {metricLabelFull(m)}: {fmtMetricValue(m, metricValue(m, row))}
                                                        </div>
                                                    )]))}
                                                </TooltipFade>
                                            );
                                        }}
                                    />
                                    {/* verticalAlign="top": moved off the bottom edge, where it
                                        used to sit right in the middle of the Key Level diagonal
                                        labels now hanging below the X axis (see
                                        renderRotatedLevelLabel's doc comment) - recharts renders
                                        the Legend as an absolutely-positioned overlay, not
                                        something the chart's own `margin` makes room for, so
                                        widening `margin.bottom` alone didn't move it out of the
                                        labels' way; moving the Legend to the top (clear of the
                                        bars, which only draw up to the plot's own top margin) was
                                        simpler than trying to out-position it from the bottom. */}
                                    {/* recharts sorts the legend by its text; legendSortKey fixes the order (−), Absolute Gamma, (+)
                                        in both views, so the Abs GEX switch only changes words */}
                                    {layout.legend && <Legend verticalAlign="top" wrapperStyle={{ fontSize: 11, color: '#94a3b8' }} itemSorter={(item) => legendSortKey(item.dataKey, item.value)} />}
                                    {/* Plain horizontal zero-line label - unlike the Key Levels'
                                        diagonal below-axis labels (renderRotatedLevelLabel), this
                                        one line has nowhere else to collide: it sits on its own
                                        horizontal row at y=0, so a simple inline recharts `label`
                                        reads fine. `insideTopRight` keeps it clear of both the
                                        left-axis tick values (which right-align just outside the
                                        plot area, not inside it) and the Legend (moved to
                                        verticalAlign="top", see above - the label sits well below
                                        that, right at the zero line itself). */}
                                    {hasNetGex && (
                                        <ReferenceLine
                                            y={0}
                                            stroke="#94a3b8"
                                            label={layout.compact ? undefined : { value: tr('gex.chart.zeroLine'), position: 'insideTopRight', fill: '#94a3b8', fontSize: 10 }}
                                        />
                                    )}
                                    {hasNetGex && (
                                        <>
                                            {/* "Net GEX (+)" / "Net GEX (−)", or "Abs GEX (+)" / "Abs GEX (−)" in the split view (metricLabel) */}
                                            <Bar dataKey="pos" stackId="net" name={`${metricLabel('netGex')} (+)`} fill={metricColors.netGexPos} shape={barShape} isAnimationActive={false} />
                                            <Bar dataKey="neg" stackId="net" name={`${metricLabel('netGex')} (−)`} fill={metricColors.netGexNeg} shape={barShape} isAnimationActive={false} />
                                        </>
                                    )}
                                    {/* OI / Volume: translucent areas like AG, each in its own
                                        color, on the shared counts axis, drawn above the Net GEX
                                        bars (zIndex 350, see the AG comment below). */}
                                    {countMetrics.map((m) => (
                                        <Area
                                            key={m}
                                            yAxisId="cnt"
                                            dataKey={barKeyFor(m)}
                                            name={metricLabel(m)}
                                            stroke={metricColors[m]}
                                            fill={metricColors[m]}
                                            fillOpacity={0.18}
                                            strokeWidth={1.5}
                                            zIndex={350}
                                            isAnimationActive={false}
                                        />
                                    ))}
                                    {/* Per-strike put/call ratios: one line each on the ratio
                                        axis, gaps where a strike has no call side. */}
                                    {ratioMetrics.map((m) => (
                                        <Line
                                            key={m}
                                            yAxisId="ratio"
                                            dataKey={`${m}Plot`}
                                            name={metricLabel(m)}
                                            type="linear"
                                            stroke={metricColors[m]}
                                            strokeWidth={1.5}
                                            dot={false}
                                            activeDot={false}
                                            connectNulls={false}
                                            zIndex={350}
                                            isAnimationActive={false}
                                        />
                                    ))}
                                    {/* AG (design decision, see agBase/agDomain above): rendered
                                        as a filled <Area>, not a <Bar> like every other metric -
                                        matches the reference tool's filled look - composed into
                                        this same <ComposedChart> container (see its own doc
                                        comment above for why Area specifically needs that
                                        container, not <BarChart>) and bound to its own
                                        `yAxisId="ag"` secondary axis rather than the shared
                                        primary one. */}
                                    {hasAbsoluteGamma && (
                                        <Area
                                            yAxisId="ag"
                                            className={AG_AREA_CLASS}
                                            dataKey="absGamma"
                                            name={metricLabelFull('absoluteGamma')}
                                            stroke={metricColors.absoluteGamma}
                                            fill={metricColors.absoluteGamma}
                                            fillOpacity={0.18}
                                            strokeWidth={2}
                                            // a hollow ring at every strike makes the line easier to read (owner 2026-10-25, AG dots v3)
                                            dot={agDotRenderer(agIds, metricColors.absoluteGamma)}
                                            activeDot={agActiveDotRenderer(agIds, AG_DOT_HOVER_RING[dark ? 'dark' : 'light'])}
                                            // recharts layers: Area 100 < Bar 300 < Line/ReferenceLine
                                            // 400. 350 draws AG on top of the GEX bars but below the
                                            // level lines.
                                            zIndex={350}
                                            isAnimationActive={false}
                                        />
                                    )}
                                    {dragStart != null && dragEnd != null && dragStart !== dragEnd && (
                                        <ReferenceArea x1={dragStart} x2={dragEnd} strokeOpacity={0.3} fill="#6366f1" fillOpacity={0.15} />
                                    )}
                                    {/* All 7 toggleable Key Level keys (see ALL_LEVEL_KEYS above),
                                        gated independently on their own toggle (selectedLevels) and
                                        drawn in their own configured color (levelColors).
                                        `levels?.[key]` reads the same computed GexLevels field the
                                        sidebar's Key Levels card already shows (src/gex.ts, rule
                                        R1) - this never recomputes anything. Gamma Flip reads the
                                        single collapsed `levels.gammaFlip` field here, same generic
                                        path as every other level - no special-casing needed.

                                        `spot` is included here too (full parity with every other
                                        level, per the user's "add it similarly to other levels"
                                        request) - it used to get its own always-on, un-rotated,
                                        plain-horizontal <ReferenceLine> block (removed). Wherever
                                        this code actually runs, `levels` is guaranteed non-null and
                                        `levels.spot` is exactly `effSpot` (see use-gex-levels.ts:
                                        `chart` is built from `levels.profile` (GEX-M3), so it is
                                        only truthy when `levels` is non-null; a futures-priced symbol with no
                                        real levels is caught by the earlier `isFuturesPriced &&
                                        !levels` early return, before this code is reached at all) -
                                        so no special-casing is needed, `levels?.spot` alone is
                                        correct. Chose full rotated-diagonal parity over keeping spot
                                        upright-and-distinct: now that it's a toggleable/colorable
                                        level like the other 6, treating it identically is the
                                        simpler, more consistent choice, and its color (amber-500,
                                        GEX_LEVEL_COLORS.spot) already reads as visually distinct
                                        from every other level's color regardless of rotation. */}
                                    {(() => {
                                        // Every drawn label shares the exact same baseline y
                                        // (see renderRotatedLevelLabel's doc comment) - only each
                                        // level's own strike (x position) and the -45deg rotation
                                        // keep labels apart, no per-drawn-level vertical offset.
                                        // Levels that share a price (e.g. Net GEX+ and Gamma
                                        // Range High both at 778) are drawn as separate lines but
                                        // get ONE merged label on the first of them, so labels
                                        // never clash and every level stays visible.
                                        // the selected levels, the Sigma strikes (a Sigma strike on Max Net GEX reads "Max Net GEX + 1σ") and the
                                        // custom levels, the same list the Board marks its rows with (level-prefs.ts levelLabelItems)
                                        const drawn: LevelLabelItem[] = levelLabelItems({ levels, selected: selectedLevels, colors: levelColors, showMaxAg: metrics.includes('absoluteGamma'), sigma: sigmaView, label: levelChartLabel, opexText: opexSideLabel(tr, lang), customLevels });
                                        const groups = labelGap > 0 ? groupNearLevelLabels(drawn, labelGap) : groupLevelLabels(drawn);
                                        return drawn.map((item) => {
                                            const group = groups.find((g) => g.items[0].key === item.key);
                                            // Zero GEX as an AREA (the switch in its chip): a band over both bars of the zone
                                            // (half a strike step beyond each of its two strikes), the label stays on a line
                                            // without a stroke at the level's own strike like every other label
                                            const zone = item.key === 'zeroGex' && zeroArea ? levels?.zeroGexZone ?? null : null;
                                            if (zone && chart) {
                                                const half = chart.strikeStep / 2;
                                                return (
                                                    <React.Fragment key={item.key}>
                                                        <ReferenceArea x1={zone.low - half} x2={zone.high + half} fill={item.color} fillOpacity={0.18} stroke={item.color} strokeOpacity={0.5} strokeDasharray="2 4" ifOverflow="hidden" />
                                                        <ReferenceLine x={item.value} stroke="transparent" label={group ? levelLabelRenderer(group, layout) : undefined} />
                                                    </React.Fragment>
                                                );
                                            }
                                            return (
                                                <ReferenceLine
                                                    key={item.key}
                                                    x={item.value}
                                                    stroke={item.color}
                                                    // Sigma levels are dotted (owner), the others dashed
                                                    strokeDasharray={item.key.startsWith('sigma:') ? '1 3' : '2 4'}
                                                    label={group ? levelLabelRenderer(group, layout) : undefined}
                                                />
                                            );
                                        });
                                    })()}
                                </ComposedChart>
                            </ResponsiveContainer>
                        )}
                    </div>
                </section>

                {/* ---- Values: what every level means on its own strike. One table
                    anchored at the bottom whose centered first row "Values" is the
                    toggle: closed, only that row shows; open, the rows slide in below
                    it and the whole table grows upward from the bottom edge. The
                    state is remembered in localStorage. From `lg` up the table is shifted so its header and
                    rows sit at the tops of the sidebar Levels header and rows, and opening it slides the
                    sidebar to its bottom (useLevelsValuesSync): the sidebar is the one vertical scroller, a
                    wheel over Values scrolls it. The box is at most 45% of the window and never so tall that
                    the chart above it loses its level labels (100vh - 36rem); it scrolls sideways only, and when
                    it is lower than the Levels card its header stays on top. On a
                    phone the Levels card stands beside it, row by row. ---- */}
                {valuesShown && (
                    <section data-values-card className="order-4 min-w-0 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/60 max-lg:rounded-l-none lg:order-none">
                        <button
                            type="button"
                            aria-expanded={valuesOpen}
                            onClick={(e) => { toggleValues(); e.currentTarget.blur() }}
                            className={'flex w-full items-center justify-center gap-2 rounded-lg px-3 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 max-lg:pointer-events-none ' + HEADING_CLASS}
                        >
                            <span aria-hidden="true" className="text-xs max-lg:hidden">{valuesOpen ? '▼' : '▲'}</span>
                            {tr('gex.values.title')}
                        </button>
                        <div className={'grid transition-[grid-template-rows] duration-300 ease-out ' + (valuesOpen ? 'grid-rows-[1fr]' : 'grid-rows-[0fr] max-lg:grid-rows-[1fr]')}>
                            <div className="overflow-hidden">
                                <div ref={sync.valuesBox} data-values-box className="themed-scroll overflow-x-auto overflow-y-hidden overscroll-x-contain border-t border-slate-200 dark:border-slate-700 lg:max-h-[min(45vh,calc(100vh-36rem))]">
                                    <table ref={sync.valuesTable} className="w-full border-separate border-spacing-0 whitespace-nowrap text-sm tabular-nums">
                                        <thead>
                                            <tr className={`${LEVEL_ROW_H} text-xs text-slate-500 dark:text-slate-400`}>
                                                {['netGex', 'absoluteGamma', 'callOi', 'putOi', 'callVolume', 'putVolume', 'pcRatioOi', 'pcRatioVolume'].map((m) => (
                                                    <th key={m} className={'border-b border-slate-200 dark:border-slate-700 px-3 text-right font-medium ' + VALUES_HEAD_BG}>{tr('gex.metric.' + m)}</th>
                                                ))}
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {levelRows.map((r) => {
                                                const cell = `${LEVEL_ROW_H} border-b border-slate-100 dark:border-slate-700/50 px-3 text-right group-last:border-0`;
                                                const pt = r.point;
                                                return (
                                                    <tr key={r.rowKey} data-values-row={r.rowKey} className="group text-slate-800 dark:text-slate-100">
                                                        <td data-cell="net" className={cell + (pt && pt.netGex > 0 ? ' text-[var(--gex-pos)]' : pt && pt.netGex < 0 ? ' text-[var(--gex-neg)]' : '')}>
                                                            {pt && !r.exact
                                                                ? <Tip text={`${tr('gex.values.nearest')}: ${fmt(pt.strike)}`} wrapperClassName="inline-flex">{`≈ ${fmtSignedCompact(pt.netGex)}`}</Tip>
                                                                : pt ? fmtSignedCompact(pt.netGex) : na}
                                                        </td>
                                                        <td className={cell}>{pt ? fmtCompact(pt.absGamma) : na}</td>
                                                        <td className={cell}>{pt ? fmtInt(pt.callOi) : na}</td>
                                                        <td className={cell}>{pt ? fmtInt(pt.putOi) : na}</td>
                                                        <td className={cell}>{pt ? fmtInt(pt.callVolume) : na}</td>
                                                        <td className={cell}>{pt ? fmtInt(pt.putVolume) : na}</td>
                                                        <td className={cell}>{r.pc && r.pc.byOi != null ? fmt(r.pc.byOi) : na}</td>
                                                        <td className={cell}>{r.pc && r.pc.byVolume != null ? fmt(r.pc.byVolume) : na}</td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                        </div>
                    </section>
                )}
                </div>
            </div>
        </main>
    );
};
