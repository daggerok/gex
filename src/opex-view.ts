/// <reference lib="esnext" />
import type { DayMark } from './chart-primitives';
import type { OpexHit, OpexInfo, OpexRate } from './types';
import { fmt } from './utils';

// ============================================================================
// OPEX on screen: the texts and the Chart marks built from GexLevels.opex (src/opex.ts), shared by the Levels chip, the
// Chart tab and the GEX tab's Levels table. Pure (the translate function comes in), unit-tested in opex-view.test.ts.
// Facts only (owner 2026-12-07): days, prices, changes, swept or not and the counts of the loaded candles next to the base.
// ============================================================================

type Tr = (key: string, params?: Record<string, string | number>) => string;

/** `Nov 20` (en) or `20 нояб.` (ru) of a `YYYY-MM-DD` day. */
export function opexDate(day: string, lang: string): string {
    return new Date(`${day}T00:00:00Z`).toLocaleDateString(lang === 'ru' ? 'ru-RU' : 'en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/** Russian plural form of `n`: 'one' (1, 21), 'few' (2-4, 22-24), 'many' (the rest); English has 'one' and 'many'. */
export function pluralForm(n: number, lang: string): 'one' | 'few' | 'many' {
    const n10 = n % 10;
    const n100 = n % 100;
    if (lang !== 'ru') return n === 1 ? 'one' : 'many';
    if (n10 === 1 && n100 !== 11) return 'one';
    if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return 'few';
    return 'many';
}

/** "9 sessions" / "9 сессий". */
export const sessionsText = (n: number, tr: Tr, lang: string): string => tr(`opex.sessions.${pluralForm(n, lang)}`, { n });

const pct = (v: number | null): string => (v == null ? '-' : v.toFixed(1));
const signed = (v: number | null): string => (v == null ? '-' : `${v > 0 ? '+' : ''}${v.toFixed(2)}`);

/** One side of the tooltip: the level of the last OPEX day, swept or not, and the counts next to the base. */
export function opexSideText(info: OpexInfo, side: 'low' | 'high', tr: Tr, lang: string): string {
    const day = info.last;
    const hit = side === 'low' ? day.sweptLow : day.takenHigh;
    const rate: OpexRate = side === 'low' ? info.stats.low : info.stats.high;
    const red = info.stats.redOnly ? 'Red' : '';
    const state = hit
        ? tr(`opex.tip.${side}.hit`, { day: opexDate(hit.day, lang), sessions: sessionsText(hit.sessions, tr, lang) })
        : tr(`opex.tip.${side}.open`, { sessions: sessionsText(day.sessionsSince, tr, lang) });
    return tr(`opex.tip.${side}`, {
        price: fmt(side === 'low' ? day.low : day.high),
        day: opexDate(day.day, lang),
        chg: signed(day.changePct),
        state,
        bars: info.stats.bars,
        which: tr(`opex.tip.${side}.which${red}`),
        base: tr(`opex.tip.${side}.base${red}`),
        a1: rate.a1, k1: rate.k1, a5: rate.a5, k5: rate.k5,
        p1: pct(rate.p1), p5: pct(rate.p5),
    });
}

/**
 * The tooltip of the OPEX Low or OPEX High chip: its own side (the level, swept or not, the counts next to the base), the next
 * OPEX day and, for SPX, NDX and RUT, the AM settlement note; one paragraph each (a blank line between). Without candles the
 * plain text of that level.
 */
export function opexTooltip(info: OpexInfo | null | undefined, side: 'low' | 'high', symbol: string, tr: Tr, lang: string): string {
    if (!info) return tr(side === 'low' ? 'gex.level.tooltip.opexLow' : 'gex.level.tooltip.opexHigh');
    const next = info.next.sessions === 0
        ? tr('opex.tip.nextToday', { day: opexDate(info.next.day, lang), q: info.next.quarterly ? tr('opex.tip.quarterly') : '' })
        : tr('opex.tip.next', { day: opexDate(info.next.day, lang), q: info.next.quarterly ? tr('opex.tip.quarterly') : '', sessions: sessionsText(info.next.sessions, tr, lang) });
    const lines = [opexSideText(info, side, tr, lang), next];
    if (info.amSettled) lines.push(tr('opex.tip.amSettled', { symbol: symbol.toUpperCase().replace(/^[_^.$]/, '') }));
    return lines.join('\n\n');
}

/** The name of an OPEX side with its day, the same title the Chart gives it: "OPEX Low Nov 20" (owner 2026-12-07: on the Board and
 *  the GEX chart too, not just "OPEX low"; "OPEX Low", capital L). */
export const opexSideLabel = (tr: Tr, lang: string) => (side: 'low' | 'high', day: string): string =>
    `${tr(side === 'low' ? 'gex.chart.opexLow' : 'gex.chart.opexHigh')} ${opexDate(day, lang)}`;

/** "OPEX Dec 18 · 3W": the label of the next OPEX day (3W = the quarterly one, March, June, September, December). */
export function nextOpexLabel(info: OpexInfo, tr: Tr, lang: string): string {
    return `${tr('gex.chart.opex')} ${opexDate(info.next.day, lang)}${info.next.quarterly ? ' · 3W' : ''}`;
}

/**
 * The vertical marks of the Chart: every past OPEX day at its bar with its date ("Mar 20"; DayMarks shows the pill only while
 * the verticals are far enough apart), and the next OPEX day past the last candle (`lastIndex` + sessions to it; on the last
 * candle itself while that day still trades).
 */
export function opexChartMarks(info: OpexInfo, lastIndex: number, nextLabel: string, lang: string): DayMark[] {
    return [
        ...info.days.map((d): DayMark => ({ logical: d.index, label: opexDate(d.day, lang) })),
        { logical: lastIndex + info.next.sessions, label: nextLabel, next: true },
    ];
}

/** At most this many OPEX lows (and as many highs) not taken yet carry an axis label: the ones nearest to the last close. */
export const OPEX_AXIS_LABELS_PER_SIDE = 3;

/** One OPEX low or high on the Chart: a segment from its OPEX candle to the candle that took it, or to the right edge. */
export interface OpexSegment {
    /** `opex:low:2026-03-20` */
    id: string;
    side: 'low' | 'high';
    /** the OPEX day, `YYYY-MM-DD` */
    day: string;
    price: number;
    /** logical index of the OPEX candle */
    from: number;
    /** logical index of the first later candle that traded beyond it; null = not taken yet (to the right edge) */
    to: number | null;
    /** that candle's day and the sessions after the OPEX day; null = not taken yet */
    hit: OpexHit | null;
    /** sessions after the OPEX day up to the last candle */
    sessionsSince: number;
    /** "OPEX Low Mar 20" */
    title: string;
    /** carries an axis label: not taken and among the OPEX_AXIS_LABELS_PER_SIDE nearest to the last close of its side */
    label: boolean;
}

/**
 * The OPEX low and high segments of the Chart (owner 2026-12-07: "lines on chart start from actual low/high but only for Opex
 * Lows/Highs ... just to have an idea which one we are about to take out"): for every OPEX day of the candles and each side
 * that is on, from the OPEX candle at its low or high to the candle that took it (OpexDay.sweptLow / takenHigh), or to the
 * right edge when no later candle did. The last OPEX day follows the same rule. Oldest first per side.
 */
export function opexChartSegments(info: OpexInfo, sides: { low: boolean; high: boolean }, lastClose: number | null, tr: Tr, lang: string): OpexSegment[] {
    const out: OpexSegment[] = [];
    for (const side of ['low', 'high'] as const) {
        if (!sides[side]) continue;
        const name = tr(side === 'low' ? 'gex.chart.opexLow' : 'gex.chart.opexHigh');
        const segs = info.days.map((d): OpexSegment => {
            const hit = side === 'low' ? d.sweptLow : d.takenHigh;
            return {
                id: `opex:${side}:${d.day}`, side, day: d.day, price: side === 'low' ? d.low : d.high, from: d.index,
                to: hit ? d.index + hit.sessions : null, hit, sessionsSince: d.sessionsSince, title: `${name} ${opexDate(d.day, lang)}`, label: false,
            };
        });
        const open = segs.filter((g) => !g.hit);
        const near = lastClose == null ? open.slice(-OPEX_AXIS_LABELS_PER_SIDE) : open.slice().sort((a, b) => Math.abs(a.price - lastClose) - Math.abs(b.price - lastClose)).slice(0, OPEX_AXIS_LABELS_PER_SIDE);
        for (const g of near) g.label = true;
        out.push(...segs);
    }
    return out;
}

/**
 * The hover text of an OPEX segment, one fact per line (owner 2026-12-07):
 *   OPEX Low Apr 17 / price: 644.07 / sessions: 1 / taken: Apr 20 (sessions above taken, owner)
 * Not taken: "taken: no" and the sessions since the OPEX day.
 */
export function opexSegmentText(seg: OpexSegment, tr: Tr, lang: string): string {
    return [
        seg.title,
        `${tr('opex.seg.price')}: ${fmt(seg.price)}`,
        `${tr('opex.seg.sessions')}: ${seg.hit ? seg.hit.sessions : seg.sessionsSince}`,
        `${tr('opex.seg.taken')}: ${seg.hit ? opexDate(seg.hit.day, lang) : tr('opex.seg.no')}`,
    ].join('\n');
}
