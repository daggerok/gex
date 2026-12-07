/// <reference types="bun" />
/// <reference types="node" />
import { describe, expect, test } from 'bun:test';
import { zonedTimeToMs } from './backtest/snapshot';
import { dayOf, isAmSettledIndex, isMonthlyOpex, isQuarterlyMonth, lastBarComplete, monthlyOpexDay, nextOpex, opexDays, opexInfo, opexStats, opexSupported, sessionsBetween, swingMark, thirdFriday } from './opex';
import { US_MARKET_HOLIDAYS } from './market-holidays';
import type { OhlcBar } from './types';

const DAY = 86_400;
const timeOf = (day: string) => Date.parse(`${day}T00:00:00Z`) / 1000;

/** Daily bars on every session (weekday, not a known holiday) from `from` to `to`, flat at 100 unless `shape` says otherwise. */
function sessions(from: string, to: string, shape: (day: string, i: number) => Partial<OhlcBar> = () => ({})): OhlcBar[] {
    const out: OhlcBar[] = [];
    for (let t = timeOf(from); t <= timeOf(to); t += DAY) {
        const day = dayOf(t);
        const wd = new Date(t * 1000).getUTCDay();
        if (wd === 0 || wd === 6 || US_MARKET_HOLIDAYS.has(day)) continue;
        out.push({ time: t, open: 100, high: 101, low: 99, close: 100, volume: null, ...shape(day, out.length) });
    }
    return out;
}
const days = (bars: readonly OhlcBar[], idx: readonly number[]) => idx.map((i) => dayOf(bars[i].time));
/** a moment long after every bar of the tests: every bar is complete */
const LATER = Date.parse('2030-01-01T00:00:00Z');

describe('the OPEX calendar', () => {
    test('3rd Friday, the holiday Thursday and the quarterly months', () => {
        expect(thirdFriday(2026, 12)).toBe('2026-12-18');
        expect(thirdFriday(2026, 11)).toBe('2026-11-20');
        expect(thirdFriday(2027, 1)).toBe('2027-01-15');
        expect(monthlyOpexDay(2026, 6)).toBe('2026-06-18'); // Friday 06-19 is Juneteenth
        expect(monthlyOpexDay(2027, 6)).toBe('2027-06-17'); // Friday 06-18 is Juneteenth (observed)
        expect(monthlyOpexDay(2026, 12)).toBe('2026-12-18');
        expect(isQuarterlyMonth('2026-12-18')).toBe(true);
        expect(isQuarterlyMonth('2026-11-20')).toBe(false);
    });

    test('sessions count weekdays without the holidays', () => {
        expect(sessionsBetween('2026-12-04', '2026-12-18')).toBe(10);
        expect(sessionsBetween('2026-11-20', '2026-11-27')).toBe(4); // Thanksgiving 11-26 is closed
        expect(sessionsBetween('2026-12-18', '2026-12-18')).toBe(0);
    });

    test('the next OPEX after the last candle, and today while it is still trading', () => {
        expect(nextOpex('2026-12-04', true)).toEqual({ day: '2026-12-18', sessions: 10, quarterly: true });
        expect(nextOpex('2026-12-18', true)).toEqual({ day: '2027-01-15', sessions: 18, quarterly: false });
        expect(nextOpex('2026-12-18', false)).toEqual({ day: '2026-12-18', sessions: 0, quarterly: true });
        expect(nextOpex('2026-12-21', true).day).toBe('2027-01-15');
        expect(nextOpex('2026-06-15', true).day).toBe('2026-06-18'); // the holiday Thursday
    });

    test('a listed expiration is the monthly OPEX on the 3rd Friday, or its Thursday when the Friday is not listed', () => {
        expect(isMonthlyOpex('2026-12-18', ['2026-12-17', '2026-12-18'])).toBe(true);
        expect(isMonthlyOpex('2026-12-17', ['2026-12-17', '2026-12-18'])).toBe(false); // SPY's Thursday daily
        expect(isMonthlyOpex('2026-06-18', ['2026-06-17', '2026-06-18', '2026-06-22'])).toBe(true); // Juneteenth Friday
        expect(isMonthlyOpex('2026-12-11', ['2026-12-11'])).toBe(false);
        expect(isMonthlyOpex('nope', [])).toBe(false);
    });

    test('symbols: no OPEX for VIX, VXN and futures; SPX, NDX, RUT settle at the open', () => {
        expect(opexSupported('QQQ')).toBe(true);
        expect(opexSupported('^SPX')).toBe(true);
        expect(opexSupported('VIX')).toBe(false);
        expect(opexSupported('_VXN')).toBe(false);
        expect(opexSupported('/ES')).toBe(false);
        expect(opexSupported('NQ1!')).toBe(false);
        expect(opexSupported('')).toBe(false);
        expect(isAmSettledIndex('SPX')).toBe(true);
        expect(isAmSettledIndex('^NDX')).toBe(true);
        expect(isAmSettledIndex('_RUT')).toBe(true);
        expect(isAmSettledIndex('SPY')).toBe(false);
    });
});

describe('OPEX days of the candles', () => {
    test('every 3rd Friday of the candles, the holiday Thursday once the Friday is over', () => {
        const bars = sessions('2026-05-01', '2026-07-31');
        expect(days(bars, opexDays(bars))).toEqual(['2026-05-15', '2026-06-18', '2026-07-17']);
    });

    test('the Tuesday to Thursday of the current OPEX week is never the OPEX day (last bar Wed 2026-12-16)', () => {
        const bars = sessions('2026-11-02', '2026-12-16');
        expect(days(bars, opexDays(bars))).toEqual(['2026-11-20']);
        const thursday = sessions('2026-11-02', '2026-12-17');
        expect(days(thursday, opexDays(thursday))).toEqual(['2026-11-20']);
    });

    test('a holiday Thursday as the last bar is not taken before the Friday is over', () => {
        const bars = sessions('2026-06-01', '2026-06-18');
        expect(days(bars, opexDays(bars))).toEqual([]);
        // the next bar (Monday 06-22) shows the Friday was closed: the Thursday is the OPEX day
        const after = sessions('2026-06-01', '2026-06-22');
        expect(days(after, opexDays(after))).toEqual(['2026-06-18']);
    });

    test('the last bar is complete only after the 16:00 New York close of its day', () => {
        const bars = sessions('2026-12-14', '2026-12-18');
        expect(lastBarComplete(bars, zonedTimeToMs(2026, 12, 18, 15, 59))).toBe(false);
        expect(lastBarComplete(bars, zonedTimeToMs(2026, 12, 18, 16, 0))).toBe(true);
        expect(lastBarComplete([], LATER)).toBe(false);
    });
});

describe('OPEX facts', () => {
    // QQQ-like: the Nov 20 OPEX is a red day with the lowest low around it, never traded below after; Oct 16 is traded below
    // 3 sessions later and its high is taken the next session
    const shape = (day: string): Partial<OhlcBar> => {
        if (day === '2026-10-16') return { open: 100, high: 104, low: 95, close: 102 };
        if (day === '2026-10-19') return { high: 105, low: 96, close: 101 };
        if (day === '2026-10-21') return { low: 94, close: 99 };
        if (day === '2026-11-19') return { close: 100 };
        if (day === '2026-11-20') return { open: 99, high: 100, low: 90, close: 94.33 };
        if (day > '2026-11-20') return { open: 95, high: 99, low: 91, close: 96 };
        return {};
    };
    const bars = sessions('2026-10-01', '2026-12-04', shape);

    test('low, high, change, swept and taken, swing mark', () => {
        const info = opexInfo(bars, 'QQQ', LATER)!;
        expect(info.days.map((d) => d.day)).toEqual(['2026-10-16', '2026-11-20']);
        const oct = info.days[0];
        expect(oct.sweptLow).toEqual({ day: '2026-10-21', sessions: 3 });
        expect(oct.takenHigh).toEqual({ day: '2026-10-19', sessions: 1 });
        expect(oct.changePct).toBeCloseTo(2, 6);
        expect(oct.red).toBe(false);
        const nov = info.last;
        expect(nov.day).toBe('2026-11-20');
        expect(nov.low).toBe(90);
        expect(nov.high).toBe(100);
        expect(nov.changePct).toBeCloseTo(-5.67, 6);
        expect(nov.red).toBe(true);
        expect(nov.sweptLow).toBeNull();
        expect(nov.takenHigh).toBeNull();
        expect(nov.swing).toBe('L');
        expect(nov.sessionsSince).toBe(9); // Thanksgiving 11-26 is closed
        expect(info.olderUnswept).toEqual([]);
        expect(info.next).toEqual({ day: '2026-12-18', sessions: 10, quarterly: true });
        expect(info.stats.redOnly).toBe(true);
        expect(info.amSettled).toBe(false);
    });

    test('older OPEX lows that are not traded below yet, newest first', () => {
        const flat = sessions('2026-08-03', '2026-10-30', (day) => (day === '2026-08-21' ? { low: 80 } : day === '2026-09-18' ? { low: 85 } : {}));
        const info = opexInfo(flat, 'SPY', LATER)!;
        expect(info.last.day).toBe('2026-10-16');
        expect(info.olderUnswept.map((d) => d.day)).toEqual(['2026-09-18', '2026-08-21']);
    });

    test('while today is the OPEX day before the close, the levels stay on the previous OPEX and today is the next one', () => {
        const live = sessions('2026-11-02', '2026-12-18');
        const before = opexInfo(live, 'QQQ', zonedTimeToMs(2026, 12, 18, 11, 0))!;
        expect(before.last.day).toBe('2026-11-20');
        expect(before.next).toEqual({ day: '2026-12-18', sessions: 0, quarterly: true });
        expect(before.stats.bars).toBe(live.length - 1);
        const after = opexInfo(live, 'QQQ', zonedTimeToMs(2026, 12, 18, 16, 30))!;
        expect(after.last.day).toBe('2026-12-18');
        expect(after.next.day).toBe('2027-01-15');
    });

    test('nothing for an unsupported symbol or candles without a complete OPEX day', () => {
        expect(opexInfo(bars, 'VIX', LATER)).toBeNull();
        expect(opexInfo(bars, '/ES', LATER)).toBeNull();
        expect(opexInfo(sessions('2026-12-01', '2026-12-16'), 'QQQ', LATER)).toBeNull();
        expect(opexInfo([], 'QQQ', LATER)).toBeNull();
        expect(opexInfo(bars, 'SPX', LATER)!.amSettled).toBe(true);
    });
});

describe('swing marks over ±5 sessions', () => {
    const at = (lows: number[], highs: number[], i: number, complete = lows.length) =>
        swingMark(lows.map((low, k) => ({ time: k * DAY, open: 0, high: highs[k], low, close: 0, volume: null })), i, complete);
    // ties count as the extreme (an equal low is still the lowest low), so the flat rows get one bar above / below them
    const lows = [5, 5, 5, 5, 4, 5, 5, 5, 5, 5, 5, 5];
    const highs = [9, 9, 9, 9, 9, 9, 9, 10, 9, 9, 9, 9];
    const set = (row: number[], k: number, v: number) => row.map((x, j) => (j === k ? v : x));
    test('L, H, LH, · and ?', () => {
        expect(at(set(lows, 5, 1), highs, 5)).toBe('L');
        expect(at(lows, set(highs, 5, 20), 5)).toBe('H');
        expect(at(set(lows, 5, 1), set(highs, 5, 20), 5)).toBe('LH');
        expect(at(lows, highs, 5)).toBe('·');
        expect(at([5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5], [9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9], 5)).toBe('LH'); // a flat row: both
        expect(at(lows, highs, 7)).toBe('?'); // only 4 sessions after it
        expect(at(lows, highs, 5, 10)).toBe('?'); // the 11th bar is not complete
    });
});

describe('OPEX counts next to the base', () => {
    // three months of flat sessions; each OPEX low is traded below the next session, other days never are
    const bars = sessions('2026-07-01', '2026-09-30', (day) => {
        if (day === '2026-07-17' || day === '2026-08-21' || day === '2026-09-18') return { low: 95, close: 98 };
        const prevOpex = ['2026-07-20', '2026-08-24', '2026-09-21'];
        if (prevOpex.includes(day)) return { low: 94 };
        return {};
    });

    test('a of k within 1 and 5 sessions, and the base of all other days', () => {
        const s = opexStats(bars, false);
        expect(s.bars).toBe(bars.length);
        expect(s.redOnly).toBe(false);
        expect([s.low.a1, s.low.k1, s.low.a5, s.low.k5]).toEqual([3, 3, 3, 3]);
        // the base: only the day right before each OPEX day sees a lower low the next session (3 days), within 5 sessions
        // the 5 days before each OPEX day (15 days)
        const k1 = bars.length - 3 - 1;
        const k5 = bars.length - 3 - 5;
        expect(s.low.p1).toBeCloseTo((3 / k1) * 100, 6);
        expect(s.low.p5).toBeCloseTo((15 / k5) * 100, 6);
        expect([s.high.a1, s.high.k1]).toEqual([0, 3]);
        expect(s.high.p1).toBe(0);
    });

    test('red days only, on both sides', () => {
        const s = opexStats(bars, true);
        expect(s.redOnly).toBe(true);
        // every OPEX day closes at 98 after a 100: red; no other day is red, so the base has no days
        expect([s.low.a1, s.low.k1]).toEqual([3, 3]);
        expect(s.low.p1).toBeNull();
    });
});
