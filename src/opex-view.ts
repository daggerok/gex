/// <reference lib="esnext" />
import type { DayMark } from './chart-primitives';
import type { OpexDay, OpexInfo, OpexRate } from './types';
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

/** The names of the OPEX lines, "OPEX low" and "OPEX high" (level-prefs.ts levelLabelItems `opexText`). */
export const opexSideLabel = (tr: Tr) => (side: 'low' | 'high'): string => tr(side === 'low' ? 'gex.chart.opexLow' : 'gex.chart.opexHigh');

/** "OPEX Dec 18 · 3W": the label of the next OPEX day (3W = the quarterly one, March, June, September, December). */
export function nextOpexLabel(info: OpexInfo, tr: Tr, lang: string): string {
    return `${tr('gex.chart.opex')} ${opexDate(info.next.day, lang)}${info.next.quarterly ? ' · 3W' : ''}`;
}

/**
 * The vertical marks of the Chart: every past OPEX day at its bar with its ±5-session mark, and the next OPEX day past the last
 * candle (`lastIndex` + sessions to it; on the last candle itself while that day still trades).
 */
export function opexChartMarks(info: OpexInfo, lastIndex: number, nextLabel: string): DayMark[] {
    return [
        ...info.days.map((d): DayMark => ({ logical: d.index, label: d.swing })),
        { logical: lastIndex + info.next.sessions, label: nextLabel, next: true },
    ];
}

/** One OPEX line of the Chart. */
export interface OpexLine {
    key: string;
    /** the level it belongs to (its colour): OPEX Low or OPEX High */
    side: 'low' | 'high';
    price: number;
    title: string;
    /** an older low: thinner and dashed */
    older: boolean;
}

/** The OPEX lines of the Chart: the low of the last OPEX day and every older low not traded below yet (while OPEX Low is on),
 *  the high of the last OPEX day (while OPEX High is on). */
export function opexChartLines(info: OpexInfo, tr: Tr, lang: string, sides: { low: boolean; high: boolean } = { low: true, high: true }): OpexLine[] {
    const older = (d: OpexDay): OpexLine => ({ key: `opex:low:${d.day}`, side: 'low', price: d.low, title: `${tr('gex.chart.opexLow')} ${opexDate(d.day, lang)}`, older: true });
    return [
        ...(sides.low ? [{ key: 'opex:low', side: 'low' as const, price: info.last.low, title: tr('gex.chart.opexLow'), older: false }] : []),
        ...(sides.high ? [{ key: 'opex:high', side: 'high' as const, price: info.last.high, title: tr('gex.chart.opexHigh'), older: false }] : []),
        ...(sides.low ? info.olderUnswept.map(older) : []),
    ];
}
