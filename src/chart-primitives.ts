/// <reference lib="esnext" />
import type { IPrimitivePaneRenderer, IPrimitivePaneView, Logical, ISeriesApi, ISeriesPrimitive, SeriesAttachedParameter, SeriesType, Time } from 'lightweight-charts';

// ============================================================================
// Drawings on the Chart tab that a price line cannot do, as lightweight-charts series primitives (drawn on the candle
// series' pane, in price coordinates of that series). Display only: the prices come from GexLevels (src/gex.ts, src/opex.ts).
//  - PriceBand: a translucent horizontal band between two prices across the whole pane (the Zero GEX zone as an area)
//  - RightSegments: dotted lines from the slot after the last candle to the right edge (the Sigma levels)
//  - DayMarks: thin vertical dashed lines at chosen bars with a short label on top (the OPEX days, src/opex.ts)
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

export interface RightSegmentsSpec {
    prices: readonly number[];
    color: string;
    /** line width in px */
    width: number;
    /** logical index where the segments start (the bar slot right after the last candle = the number of bars) */
    fromLogical: number;
}

/**
 * Horizontal dotted segments at `prices` from the slot after the last candle (the next day) to the right edge of the pane:
 * the Sigma levels (owner 2026-10-25: "not across the whole chart width but only from the next day to the right edge").
 * Their labels are price lines without a line of their own (ChartView), so they stack with the other level labels.
 */
export class RightSegments implements ISeriesPrimitive<Time> {
    private series: ISeriesApi<SeriesType> | null = null;
    private chart: SeriesAttachedParameter<Time>['chart'] | null = null;
    private requestUpdate: (() => void) | null = null;
    private spec: RightSegmentsSpec | null = null;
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

    /** null hides the segments */
    set(spec: RightSegmentsSpec | null): void {
        this.spec = spec;
        this.requestUpdate?.();
    }

    private drawSegments(target: DrawTarget): void {
        const spec = this.spec;
        const series = this.series;
        const chart = this.chart;
        if (!spec || !series || !chart || spec.prices.length === 0) return;
        const x0 = chart.timeScale().logicalToCoordinate(spec.fromLogical as Logical);
        if (x0 == null) return;
        target.useMediaCoordinateSpace(({ context, mediaSize }) => {
            const from = Math.max(0, x0);
            if (from >= mediaSize.width) return;
            context.strokeStyle = spec.color;
            context.lineWidth = spec.width;
            context.setLineDash([spec.width, spec.width * 1.5]);
            context.beginPath();
            for (const price of spec.prices) {
                const y = series.priceToCoordinate(price);
                if (y == null) continue;
                const yy = Math.round(y) + (spec.width % 2 ? 0.5 : 0);
                context.moveTo(from, yy);
                context.lineTo(mediaSize.width, yy);
            }
            context.stroke();
            context.setLineDash([]);
        });
    }
}

export interface DayMark {
    /** logical index of the bar (a future one past the last candle for the next OPEX) */
    logical: number;
    /** text at the top of the line */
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
 * Thin vertical dashed lines at chosen bars, each with a short label at the bottom of the pane: the monthly OPEX days of the
 * candles with their ±5-session mark (L / H / LH / · / ?) and the next OPEX day past the last candle (src/opex.ts). The lines
 * are drawn under the candles, the labels above them.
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
        target.useMediaCoordinateSpace(({ context, mediaSize }) => {
            for (const { mark, x } of xs) {
                if (x < 0 || x > mediaSize.width) continue;
                const xx = Math.round(x) + 0.5;
                context.strokeStyle = withAlpha(spec.color, mark.next ? 0.9 : 0.55);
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
        target.useMediaCoordinateSpace(({ context, mediaSize }) => {
            // at the bottom of the pane (the top is under the symbol and range panel on a phone), each label on a small pill in
            // the level colour with dark text, like the price-axis labels, so it reads on both themes
            context.textBaseline = 'middle';
            const h = 14;
            const top = mediaSize.height - h - 2;
            for (const { mark, x } of xs) {
                if (x < 0 || x > mediaSize.width) continue;
                context.font = '600 10px ui-sans-serif, system-ui, sans-serif';
                const w = Math.max(context.measureText(mark.label).width + 8, h);
                // centred on the line, kept inside the pane
                const left = Math.min(Math.max(x - w / 2, 1), mediaSize.width - w - 1);
                context.globalAlpha = mark.next ? 1 : 0.85;
                context.fillStyle = spec.color;
                context.fillRect(left, top, w, h);
                context.globalAlpha = 1;
                context.fillStyle = spec.textColor;
                context.fillText(mark.label, left + (w - context.measureText(mark.label).width) / 2, top + h / 2 + 0.5);
            }
        });
    }
}
