/// <reference types="bun" />
/// <reference types="node" />
import { describe, expect, test } from 'bun:test';
import { translate } from './i18n';
import { nextOpexLabel, OPEX_AXIS_LABELS_PER_SIDE, opexChartMarks, opexChartSegments, opexDate, opexSegmentText, opexSideLabel, opexTooltip, pluralForm } from './opex-view';
import type { OpexDay, OpexInfo } from './types';

const en = (key: string, params?: Record<string, string | number>) => translate(key, 'en', params);
const ru = (key: string, params?: Record<string, string | number>) => translate(key, 'ru', params);

const day = (over: Partial<OpexDay>): OpexDay => ({
    day: '2026-11-20', index: 241, low: 606.23, high: 643.28, changePct: -5.6725, red: true, sweptLow: null,
    takenHigh: { day: '2026-11-23', sessions: 1 }, sessionsSince: 9, ...over,
});
const info = (over: Partial<OpexInfo> = {}): OpexInfo => ({
    last: day({}),
    days: [
        day({ day: '2026-09-18', index: 200, low: 570, high: 600, sweptLow: null, takenHigh: { day: '2026-09-19', sessions: 1 }, sessionsSince: 50 }),
        day({ day: '2026-10-16', index: 220, low: 590, sweptLow: { day: '2026-10-21', sessions: 3 }, sessionsSince: 30 }),
        day({}),
    ],
    next: { day: '2026-12-18', sessions: 10, quarterly: true },
    stats: { bars: 251, redOnly: true, low: { a1: 2, k1: 6, a5: 5, k5: 6, p1: 55.75, p5: 78.57 }, high: { a1: 3, k1: 6, a5: 6, k5: 6, p1: 40.7, p5: 66.07 } },
    amSettled: false,
    ...over,
});

describe('OPEX texts', () => {
    test('dates and plurals', () => {
        expect(opexDate('2026-12-18', 'en')).toBe('Dec 18');
        expect(opexDate('2026-12-18', 'ru')).toContain('18');
        expect([1, 2, 5, 11, 21, 22].map((n) => pluralForm(n, 'ru'))).toEqual(['one', 'few', 'many', 'many', 'one', 'few']);
        expect([1, 2].map((n) => pluralForm(n, 'en'))).toEqual(['one', 'many']);
    });

    test('each chip shows its own side, then the next OPEX; the counts next to the base, red days only', () => {
        expect(opexTooltip(info(), 'low', 'QQQ', en, 'en').split('\n\n')).toEqual([
            "OPEX Low 606.23 (Nov 20, -5.67%). Not swept, 9 sessions. In the loaded 251 candles: OPEX lows of red days swept the next day 2 of 6, within 5 sessions 5 of 6; any red day's low: 55.8% and 78.6%.",
            'Next OPEX Dec 18 (quarterly, 3W), in 10 sessions.',
        ]);
        expect(opexTooltip(info(), 'high', 'QQQ', en, 'en').split('\n\n')).toEqual([
            "OPEX High 643.28 (Nov 20, -5.67%). Taken Nov 23, after 1 session. In the loaded 251 candles: OPEX highs of red days taken the next day 3 of 6, within 5 sessions 6 of 6; any red day's high: 40.7% and 66.1%.",
            'Next OPEX Dec 18 (quarterly, 3W), in 10 sessions.',
        ]);
        const all = opexTooltip(info({ stats: { ...info().stats, redOnly: false } }), 'low', 'QQQ', en, 'en');
        expect(all).toContain("OPEX lows swept the next day 2 of 6");
        expect(all).toContain("any day's low: 55.8%");
        expect(opexTooltip(info(), 'low', 'QQQ', ru, 'ru')).toContain('OPEX low красных дней пробит на следующий день 2 из 6, за 5 сессий 5 из 6');
        expect(opexTooltip(info(), 'high', 'QQQ', ru, 'ru')).toContain('OPEX high красных дней');
    });

    test('today is the OPEX day, AM settlement, and the plain text without candles', () => {
        const t = opexTooltip(info({ next: { day: '2026-12-18', sessions: 0, quarterly: true }, amSettled: true }), 'high', '^SPX', en, 'en');
        expect(t).toContain('Next OPEX today, Dec 18 (quarterly, 3W).');
        expect(t).toContain('SPX: the monthly options settle at the open of the OPEX day (AM settlement).');
        expect(opexTooltip(null, 'low', 'QQQ', en, 'en')).toBe(en('gex.level.tooltip.opexLow'));
        expect(opexTooltip(null, 'high', 'QQQ', ru, 'ru')).toBe(ru('gex.level.tooltip.opexHigh'));
    });

    test('facts only: no forecast words in any OPEX text', () => {
        const texts = [
            ...['gex.level.tooltip.opexLow', 'gex.level.tooltip.opexHigh'].flatMap((k) => [en(k), ru(k)]),
            opexTooltip(info(), 'low', 'QQQ', en, 'en'), opexTooltip(info(), 'high', 'QQQ', en, 'en'),
        ].join(' ').toLowerCase();
        for (const word of ['magnet', 'target', 'likely', 'tends', 'signal', 'turning']) expect(texts).not.toContain(word);
    });
});

describe('OPEX on the Chart', () => {
    test('a vertical at every past OPEX bar with its date, and the next one past the last candle', () => {
        const label = nextOpexLabel(info(), en, 'en');
        expect(label).toBe('OPEX Dec 18 · 3W');
        expect(opexChartMarks(info(), 250, label, 'en')).toEqual([
            { logical: 200, label: 'Sep 18' },
            { logical: 220, label: 'Oct 16' },
            { logical: 241, label: 'Nov 20' },
            { logical: 260, label: 'OPEX Dec 18 · 3W', next: true },
        ]);
        expect(nextOpexLabel(info({ next: { day: '2027-01-15', sessions: 3, quarterly: false } }), en, 'en')).toBe('OPEX Jan 15');
    });

    test('a segment per OPEX day and side: from its candle to the candle that took it, or to the right edge (null)', () => {
        const segs = opexChartSegments(info(), { low: true, high: true }, 620, en, 'en');
        expect(segs.map((g) => [g.id, g.price, g.from, g.to])).toEqual([
            ['opex:low:2026-09-18', 570, 200, null],
            ['opex:low:2026-10-16', 590, 220, 223], // swept 3 sessions after
            ['opex:low:2026-11-20', 606.23, 241, null], // the last OPEX follows the same rule
            ['opex:high:2026-09-18', 600, 200, 201],
            ['opex:high:2026-10-16', 643.28, 220, 221],
            ['opex:high:2026-11-20', 643.28, 241, 242],
        ]);
        expect(segs[0].title).toBe('OPEX Low Sep 18');
        expect(segs[3].title).toBe('OPEX High Sep 18');
        expect(opexChartSegments(info(), { low: false, high: true }, 620, en, 'en').every((g) => g.side === 'high')).toBe(true);
        expect(opexChartSegments(info(), { low: false, high: false }, 620, en, 'en')).toEqual([]);
    });

    test('axis labels only on segments not taken, the 3 nearest to the last close per side', () => {
        const days = [500, 560, 600, 610, 640].map((low, k) => ({ day: `2026-0${k + 1}-16`, index: k * 20, low, high: low + 100, sweptLow: null, takenHigh: null, sessionsSince: 100 - k * 20 }));
        const many = info({ days: days.map((d) => ({ ...info().last, ...d })) });
        const segs = opexChartSegments(many, { low: true, high: true }, 605, en, 'en');
        expect(OPEX_AXIS_LABELS_PER_SIDE).toBe(3);
        expect(segs.filter((g) => g.side === 'low' && g.label).map((g) => g.price).sort()).toEqual([600, 610, 640]);
        expect(segs.filter((g) => g.side === 'high' && g.label).map((g) => g.price).sort()).toEqual([600, 660, 700]);
        // a taken segment never carries one
        expect(opexChartSegments(info(), { low: true, high: true }, 620, en, 'en').filter((g) => g.label).every((g) => g.hit === null)).toBe(true);
    });

    test('the OPEX name with its day for the Board and the GEX chart, as the Chart titles it: "OPEX Low Nov 20"', () => {
        expect(opexSideLabel(en, 'en')('low', '2026-11-20')).toBe('OPEX Low Nov 20');
        expect(opexSideLabel(en, 'en')('high', '2026-11-20')).toBe('OPEX High Nov 20');
    });

    test('the hover text: one fact per line (day, price, sessions, taken), en and ru', () => {
        const segs = opexChartSegments(info(), { low: true, high: true }, 620, en, 'en');
        expect(opexSegmentText(segs[1], en, 'en')).toBe('OPEX Low Oct 16\nprice: 590.00\nsessions: 3\ntaken: Oct 21');
        expect(opexSegmentText(segs[0], en, 'en')).toBe('OPEX Low Sep 18\nprice: 570.00\nsessions: 50\ntaken: no');
        expect(opexSegmentText(segs[3], en, 'en')).toBe('OPEX High Sep 18\nprice: 600.00\nsessions: 1\ntaken: Sep 19');
        const ruSegs = opexChartSegments(info(), { low: true, high: false }, 620, ru, 'ru');
        expect(opexSegmentText(ruSegs[1], ru, 'ru').split('\n').slice(1)).toEqual(['цена: 590.00', 'сессий: 3', expect.stringMatching(/^пробит: /)]);
        expect(opexSegmentText(ruSegs[0], ru, 'ru').split('\n').slice(2)).toEqual(['сессий: 50', 'пробит: нет']);
        for (const t of [opexSegmentText(segs[0], en, 'en'), opexSegmentText(ruSegs[0], ru, 'ru')]) {
            for (const word of ['magnet', 'target', 'likely', 'tends']) expect(t.toLowerCase()).not.toContain(word);
        }
    });
});
