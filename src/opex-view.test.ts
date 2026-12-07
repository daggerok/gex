/// <reference types="bun" />
/// <reference types="node" />
import { describe, expect, test } from 'bun:test';
import { translate } from './i18n';
import { nextOpexLabel, opexChartLines, opexChartMarks, opexDate, opexTooltip, pluralForm } from './opex-view';
import type { OpexDay, OpexInfo } from './types';

const en = (key: string, params?: Record<string, string | number>) => translate(key, 'en', params);
const ru = (key: string, params?: Record<string, string | number>) => translate(key, 'ru', params);

const day = (over: Partial<OpexDay>): OpexDay => ({
    day: '2026-11-20', index: 241, low: 606.23, high: 643.28, changePct: -5.6725, red: true, sweptLow: null,
    takenHigh: { day: '2026-11-23', sessions: 1 }, swing: 'L', sessionsSince: 9, ...over,
});
const info = (over: Partial<OpexInfo> = {}): OpexInfo => ({
    last: day({}),
    days: [day({ day: '2026-10-16', index: 220, low: 590, swing: '·', sweptLow: { day: '2026-10-21', sessions: 3 } }), day({})],
    olderUnswept: [day({ day: '2026-09-18', index: 200, low: 570, swing: 'H' })],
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
            "OPEX low 606.23 (Nov 20, -5.67%). Not swept, 9 sessions. In the loaded 251 candles: OPEX lows of red days swept the next day 2 of 6, within 5 sessions 5 of 6; any red day's low: 55.8% and 78.6%.",
            'Next OPEX Dec 18 (quarterly, 3W), in 10 sessions.',
        ]);
        expect(opexTooltip(info(), 'high', 'QQQ', en, 'en').split('\n\n')).toEqual([
            "OPEX high 643.28 (Nov 20, -5.67%). Taken Nov 23, after 1 session. In the loaded 251 candles: OPEX highs of red days taken the next day 3 of 6, within 5 sessions 6 of 6; any red day's high: 40.7% and 66.1%.",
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
    test('a vertical at every past OPEX bar with its mark, and the next one past the last candle', () => {
        const label = nextOpexLabel(info(), en, 'en');
        expect(label).toBe('OPEX Dec 18 · 3W');
        expect(opexChartMarks(info(), 250, label)).toEqual([
            { logical: 220, label: '·' },
            { logical: 241, label: 'L' },
            { logical: 260, label: 'OPEX Dec 18 · 3W', next: true },
        ]);
        expect(nextOpexLabel(info({ next: { day: '2027-01-15', sessions: 3, quarterly: false } }), en, 'en')).toBe('OPEX Jan 15');
    });

    test('the low and the high of the last OPEX, then the older lows not traded below yet; each side only while it is on', () => {
        expect(opexChartLines(info(), en, 'en')).toEqual([
            { key: 'opex:low', side: 'low', price: 606.23, title: 'OPEX low', older: false },
            { key: 'opex:high', side: 'high', price: 643.28, title: 'OPEX high', older: false },
            { key: 'opex:low:2026-09-18', side: 'low', price: 570, title: 'OPEX low Sep 18', older: true },
        ]);
        expect(opexChartLines(info(), en, 'en', { low: false, high: true }).map((l) => l.key)).toEqual(['opex:high']);
        expect(opexChartLines(info(), en, 'en', { low: true, high: false }).map((l) => l.key)).toEqual(['opex:low', 'opex:low:2026-09-18']);
        expect(opexChartLines(info(), en, 'en', { low: false, high: false })).toEqual([]);
    });
});
