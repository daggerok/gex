/// <reference lib="esnext" />
import { opexDensity, SESSIONS_PER_MONTH, type OpexDensity } from './chart-layout';
import type { IPrimitivePaneRenderer, IPrimitivePaneView, Logical, ISeriesApi, ISeriesPrimitive, SeriesAttachedParameter, SeriesType, Time } from 'lightweight-charts';

// ============================================================================
// Drawings on the Chart tab that a price line cannot do, as lightweight-charts series primitives (drawn on the candle
// series' pane, in price coordinates of that series). Display only: the prices come from GexLevels (src/gex.ts, src/opex.ts).
//  - PriceBand: a translucent horizontal band between two prices across the whole pane (the Zero GEX zone as an area)
//  - PriceSegments: horizontal segments from one bar to another or to the right edge (the Sigma levels from the next day,
//    the OPEX lows and highs from their OPEX candle)
//  - DayMarks: thin vertical dashed lines at chosen bars with a date pill at the bottom (the OPEX days, src/opex.ts)
// ============================================================================

type DrawTarget = Parameters<IPrimitivePaneRenderer['draw']>[0];

/** `#rrggbb` -> `rgba(r, g, b, alpha)`; any other colour string is returned unchanged. */
export function withAlpha(hex: string, alpha: number): string {
    const m = /^#([0-9a-f]{6})$/i.exec(hex);
    if (!m) return hex;
    const n = parseInt(m[1], 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

export interface PriceBandSpec {
    low: number;
    high: number;
    color: string;
}

/** A horizontal band from `low` to `high` across the whole pane, drawn under the candles, with a thin edge line on both sides. */
export class PriceBand implements ISeriesPrimitive<Time> {
    private series: ISeriesApi<SeriesType> | null = null;
    private requestUpdate: (() => void) | null = null;
    private spec: PriceBandSpec | null = null;
    private readonly view: IPrimitivePaneView;

    constructor() {
        const renderer: IPrimitivePaneRenderer = {
            draw: () => { /* drawn in the background, below the candles */ },
            drawBackground: (target: DrawTarget) => this.drawBand(target),
        };
        this.view = { renderer: () => renderer, zOrder: () => 'bottom' };
    }

    attached(param: SeriesAttachedParameter<Time>): void {
        this.series = param.series;
        this.requestUpdate = param.requestUpdate;
    }

    detached(): void {
        this.series = null;
        this.requestUpdate = null;
    }

    paneViews(): readonly IPrimitivePaneView[] {
        return [this.view];
    }

    /** null hides the band */
    set(spec: PriceBandSpec | null): void {
        this.spec = spec;
        this.requestUpdate?.();
    }

    private drawBand(target: DrawTarget): void {
        const spec = this.spec;
        const series = this.series;
        if (!spec || !series) return;
        const y1 = series.priceToCoordinate(spec.high);
        const y2 = series.priceToCoordinate(spec.low);
        if (y1 == null || y2 == null) return;
        target.useMediaCoordinateSpace(({ context, mediaSize }) => {
            const top = Math.min(y1, y2);
            const height = Math.max(1, Math.abs(y2 - y1));
            context.fillStyle = withAlpha(spec.color, 0.18);
            context.fillRect(0, top, mediaSize.width, height);
            context.strokeStyle = withAlpha(spec.color, 0.6);
            context.lineWidth = 1;
            context.setLineDash([2, 4]);
            context.beginPath();
            context.moveTo(0, top + 0.5);
            context.lineTo(mediaSize.width, top + 0.5);
            context.moveTo(0, top + height - 0.5);
            context.lineTo(mediaSize.width, top + height - 0.5);
            context.stroke();
            context.setLineDash([]);
        });
    }
}

/** One horizontal segment of PriceSegments, in the candle series' price and the chart's logical (bar index) coordinates. */
export interface PriceSegment {
    id: string;
    price: number;
    /** logical index where it starts */
    from: number;
    /** logical index where it ends; null = the right edge of the pane */
    to: number | null;
    color: string;
    /** line width in px */
    width: number;
    /** opacity, 1 by default */
    alpha?: number;
    /** canvas line dash; solid by default */
    dash?: readonly number[];
    /** a small vertical tick at its end (a taken OPEX low or high: where it was taken) */
    endTick?: boolean;
    /** not drawn (nor hoverable) when its full length on screen is shorter than this many px */
    minPx?: number;
}

/** A segment as drawn: its x from, x to and y in media px. */
export interface SegmentSpan {
    id: string;
    x0: number;
    x1: number;
    y: number;
}

/**
 * The visible x range of a segment from `x0` to `x1` (null = the right edge) in a pane `paneWidth` px wide: clipped to the pane,
 * null when it is off the pane or its full length is under `minPx`. Pure.
 */
export function segmentSpan(x0: number, x1: number | null, paneWidth: number, minPx: number = 0): { from: number; to: number } | null {
    const end = x1 ?? paneWidth;
    if (end - x0 < minPx) return null;
    const from = Math.max(0, x0);
    const to = Math.min(paneWidth, end);
    return to > from ? { from, to } : null;
}

/** The segment under the point (`x`, `y`): within `tolerance` px above or below it and inside its x range; the nearest wins. Pure. */
export function segmentAt(spans: readonly SegmentSpan[], x: number, y: number, tolerance: number = 5): SegmentSpan | null {
    let best: SegmentSpan | null = null;
    for (const s of spans) {
        if (x < s.x0 - 1 || x > s.x1 + 1) continue;
        const d = Math.abs(s.y - y);
        if (d <= tolerance && (!best || d < Math.abs(best.y - y))) best = s;
    }
    return best;
}

/**
 * Horizontal segments at chosen prices from one bar to another (or to the right edge of the pane), drawn above the candles:
 * the Sigma levels from the slot after the last candle (owner 2026-10-25: "not across the whole chart width but only from the
 * next day to the right edge") and the OPEX lows and highs from their OPEX candle (owner 2026-12-07: "lines on chart start
 * from actual low/high but only for Opex Lows/Highs"). Their axis labels are price lines without a line of their own
 * (ChartView), so they stack with the other level labels. `spans()` gives what is drawn, for the hover text.
 */
export class PriceSegments implements ISeriesPrimitive<Time> {
    private series: ISeriesApi<SeriesType> | null = null;
    private chart: SeriesAttachedParameter<Time>['chart'] | null = null;
    private requestUpdate: (() => void) | null = null;
    private items: readonly PriceSegment[] = [];
    private readonly view: IPrimitivePaneView;

    constructor() {
        const renderer: IPrimitivePaneRenderer = { draw: (target: DrawTarget) => this.drawSegments(target) };
        this.view = { renderer: () => renderer, zOrder: () => 'top' };
    }

    attached(param: SeriesAttachedParameter<Time>): void {
        this.series = param.series;
        this.chart = param.chart;
        this.requestUpdate = param.requestUpdate;
    }

    detached(): void {
        this.series = null;
        this.chart = null;
        this.requestUpdate = null;
    }

    paneViews(): readonly IPrimitivePaneView[] {
        return [this.view];
    }

    /** the segments to draw; null or [] hides them */
    set(items: readonly PriceSegment[] | null): void {
        this.items = items ?? [];
        this.requestUpdate?.();
    }

    /** What is on screen now (x clipped to the pane, the segments too short or off the pane left out), for the hover. */
    spans(paneWidth: number = this.chart?.timeScale().width() ?? 0): SegmentSpan[] {
        const series = this.series;
        const chart = this.chart;
        if (!series || !chart) return [];
        const out: SegmentSpan[] = [];
        for (const it of this.items) {
            const y = series.priceToCoordinate(it.price);
            const x0 = chart.timeScale().logicalToCoordinate(it.from as Logical);
            const x1 = it.to == null ? null : chart.timeScale().logicalToCoordinate(it.to as Logical);
            if (y == null || x0 == null || (it.to != null && x1 == null)) continue;
            const span = segmentSpan(x0, x1, paneWidth, it.minPx);
            if (span) out.push({ id: it.id, x0: span.from, x1: span.to, y });
        }
        return out;
    }

    private drawSegments(target: DrawTarget): void {
        if (!this.items.length) return;
        target.useMediaCoordinateSpace(({ context, mediaSize }) => {
            const byId = new Map(this.items.map((it) => [it.id, it]));
            for (const span of this.spans(mediaSize.width)) {
                const it = byId.get(span.id);
                if (!it) continue;
                const yy = Math.round(span.y) + (it.width % 2 ? 0.5 : 0);
                context.strokeStyle = it.alpha == null || it.alpha >= 1 ? it.color : withAlpha(it.color, it.alpha);
                context.lineWidth = it.width;
                context.setLineDash(it.dash ? [...it.dash] : []);
                context.beginPath();
                context.moveTo(span.x0, yy);
                context.lineTo(span.x1, yy);
                context.stroke();
                if (it.endTick && it.to != null && span.x1 < mediaSize.width) {
                    const xx = Math.round(span.x1) + 0.5;
                    context.setLineDash([]);
                    context.lineWidth = 1;
                    context.beginPath();
                    context.moveTo(xx, yy - 3);
                    context.lineTo(xx, yy + 3);
                    context.stroke();
                }
            }
            context.setLineDash([]);
        });
    }
}

/** Px of one bar on screen: the pane width over the visible logical range (6, the library's default spacing, without one). */
export function pxPerBar(chart: SeriesAttachedParameter<Time>['chart'] | null): number {
    const range = chart?.timeScale().getVisibleLogicalRange();
    const width = chart?.timeScale().width() ?? 0;
    return range && range.to > range.from && width > 0 ? width / (range.to - range.from) : 6;
}

export interface PillInput {
    /** x of its line */
    x: number;
    /** its width */
    w: number;
    /** the next OPEX: placed first, always shown */
    next: boolean;
}

/**
 * The left edge of each pill at the bottom of the pane (centred on its line, kept inside the pane), or null for a pill that
 * would overlap one already placed: the next OPEX first, then the past days from the newest back (2 px apart), so on a narrow
 * pane the dates never print over each other or over the next OPEX.
 */
export function placePills(pills: readonly PillInput[], paneWidth: number, gap = 2): Array<number | null> {
    const out: Array<number | null> = pills.map(() => null);
    const taken: Array<[number, number]> = [];
    const order = pills.map((_, i) => i).sort((a, b) => Number(pills[b].next) - Number(pills[a].next) || pills[b].x - pills[a].x);
    for (const i of order) {
        const { x, w, next } = pills[i];
        const left = Math.min(Math.max(x - w / 2, 1), paneWidth - w - 1);
        if (!next && taken.some(([l, r]) => left < r + gap && left + w + gap > l)) continue;
        taken.push([left, left + w]);
        out[i] = left;
    }
    return out;
}

export interface DayMark {
    /** logical index of the bar (a future one past the last candle for the next OPEX) */
    logical: number;
    /** text of the pill at the bottom of the line: a past OPEX day's date (shown only while the verticals are far enough apart,
     *  opexDensity), the next OPEX day's label (always) */
    label: string;
    /** the next OPEX: a stronger line and an opaque label */
    next?: boolean;
}

export interface DayMarksSpec {
    marks: readonly DayMark[];
    color: string;
    /** label text colour, drawn on a pill of `color` */
    textColor: string;
}

/**
 * Thin vertical dashed lines at chosen bars, each with a pill at the bottom of the pane: the monthly OPEX days of the candles
 * with their date and the next OPEX day past the last candle (src/opex.ts). The lines are drawn under the candles, the pills
 * above them. As the candles get dense (opexDensity of the bar spacing) the past lines fade and lose their date pills.
 */
export class DayMarks implements ISeriesPrimitive<Time> {
    private chart: SeriesAttachedParameter<Time>['chart'] | null = null;
    private requestUpdate: (() => void) | null = null;
    private spec: DayMarksSpec | null = null;
    private readonly views: IPrimitivePaneView[];

    constructor() {
        const lines: IPrimitivePaneRenderer = { draw: () => { /* background only */ }, drawBackground: (target: DrawTarget) => this.drawLines(target) };
        const labels: IPrimitivePaneRenderer = { draw: (target: DrawTarget) => this.drawLabels(target) };
        this.views = [{ renderer: () => lines, zOrder: () => 'bottom' }, { renderer: () => labels, zOrder: () => 'top' }];
    }

    attached(param: SeriesAttachedParameter<Time>): void {
        this.chart = param.chart;
        this.requestUpdate = param.requestUpdate;
    }

    detached(): void {
        this.chart = null;
        this.requestUpdate = null;
    }

    paneViews(): readonly IPrimitivePaneView[] {
        return this.views;
    }

    /** null hides the marks */
    set(spec: DayMarksSpec | null): void {
        this.spec = spec;
        this.requestUpdate?.();
    }

    /** How dense the OPEX days are on screen now: the px of one bar (pane width over the visible bars) times the sessions of a month. */
    private density(): OpexDensity {
        return opexDensity(pxPerBar(this.chart) * SESSIONS_PER_MONTH);
    }

    /** The x of each mark on screen (null = off the pane). */
    private xs(): Array<{ mark: DayMark; x: number }> {
        const chart = this.chart;
        const spec = this.spec;
        if (!chart || !spec) return [];
        const out: Array<{ mark: DayMark; x: number }> = [];
        for (const mark of spec.marks) {
            const x = chart.timeScale().logicalToCoordinate(mark.logical as Logical);
            if (x != null) out.push({ mark, x });
        }
        return out;
    }

    private drawLines(target: DrawTarget): void {
        const spec = this.spec;
        if (!spec) return;
        const xs = this.xs();
        const faint = this.density().verticalAlpha;
        target.useMediaCoordinateSpace(({ context, mediaSize }) => {
            for (const { mark, x } of xs) {
                if (x < 0 || x > mediaSize.width) continue;
                const xx = Math.round(x) + 0.5;
                context.strokeStyle = withAlpha(spec.color, mark.next ? 0.9 : faint);
                context.lineWidth = 1;
                context.setLineDash(mark.next ? [4, 3] : [2, 4]);
                context.beginPath();
                context.moveTo(xx, 0);
                context.lineTo(xx, mediaSize.height);
                context.stroke();
            }
            context.setLineDash([]);
        });
    }

    private drawLabels(target: DrawTarget): void {
        const spec = this.spec;
        if (!spec) return;
        const xs = this.xs();
        const dates = this.density().datePills;
        target.useMediaCoordinateSpace(({ context, mediaSize }) => {
            // at the bottom of the pane (the top is under the symbol and range panel on a phone), each label on a small pill in
            // the mark colour with light text, like the price-axis labels, so it reads on both themes
            context.textBaseline = 'middle';
            const h = 14;
            const top = mediaSize.height - h - 2;
            context.font = '600 10px ui-sans-serif, system-ui, sans-serif';
            const shown = xs.filter(({ mark, x }) => x >= 0 && x <= mediaSize.width && !!mark.label && (mark.next || dates));
            const lefts = placePills(shown.map(({ mark, x }) => ({ x, w: Math.max(context.measureText(mark.label).width + 8, h), next: !!mark.next })), mediaSize.width);
            shown.forEach(({ mark }, i) => {
                const left = lefts[i];
                if (left == null) return;
                const w = Math.max(context.measureText(mark.label).width + 8, h);
                context.globalAlpha = mark.next ? 1 : 0.85;
                context.fillStyle = spec.color;
                context.fillRect(left, top, w, h);
                context.globalAlpha = 1;
                context.fillStyle = spec.textColor;
                context.fillText(mark.label, left + (w - context.measureText(mark.label).width) / 2, top + h / 2 + 0.5);
            });
        });
    }
}
