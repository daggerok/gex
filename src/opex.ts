/// <reference lib="esnext" />
import { zonedTimeToMs } from './backtest/snapshot';
import { futuresRoot } from './gex';
import { AM_SETTLED_ROOTS, isFuturesPricedSymbol } from './greeks';
import { US_MARKET_HOLIDAYS } from './market-holidays';
import type { NextOpex, OhlcBar, OpexDay, OpexHit, OpexInfo, OpexRate, OpexStats, OpexSwing } from './types';

// ============================================================================
// OPEX - the monthly options expiration days of the loaded daily candles (owner 2026-12-07). A candle and calendar module:
// it reads days, lows, highs and closes of the candles, nothing of the options chain (so it sits outside the R1 modules
// gex.ts / greeks.ts / vix-pricing.ts, which hold the chain math).
//
// Source of the level: an OPEX study of QQQ daily candles the owner showed ("45 straight OPEX lows swept"): 45 of 45 monthly
// OPEX lows were traded below later. An expert check of QQQ and SPY daily candles 2005-2026 found the same share for any day:
// an OPEX-day low is traded below the next session 43.5% of the time against 42.8% for any day (QQQ since 2023), within 5
// sessions 67.4% against 67.5%. So the app shows the facts of the loaded candles side by side: the OPEX counts and the
// same counts over every other day (the base). The ±5-session swing mark is this app's own heuristic.
//
// Monthly OPEX day: the 3rd Friday of the month, or the Thursday before it when that Friday is a market holiday (the rule of
// scripts/options-data.ts monthlyExpiration). Past days are read from the candles (the bar of the 3rd Friday, else the bar
// of the Thursday before it once a later bar shows the Friday is over), the next one from the holiday table.
// ============================================================================

const DAY = 86_400;
/** Sessions before and after an OPEX day its swing mark looks at (this app's own heuristic). */
export const SWING_SESSIONS = 5;

/** `YYYY-MM-DD` of a bar time (UTC midnight of the exchange day, providers/chart.ts parseYahooChart). */
export const dayOf = (time: number): string => new Date(time * 1000).toISOString().slice(0, 10);
/** Time (seconds, UTC midnight) of a `YYYY-MM-DD` day. */
const timeOf = (day: string): number => Date.parse(`${day}T00:00:00Z`) / 1000;
const shiftDay = (day: string, days: number): string => dayOf(timeOf(day) + days * DAY);

/** The 3rd Friday of a month (`month` 1-12) as `YYYY-MM-DD`. */
export function thirdFriday(year: number, month: number): string {
    const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay(); // 0 = Sunday
    const firstFriday = 1 + ((5 - first + 7) % 7);
    return `${year}-${String(month).padStart(2, '0')}-${String(firstFriday + 14).padStart(2, '0')}`;
}

/** The monthly OPEX day of a month by the calendar: the 3rd Friday, or the Thursday before it on a market holiday. */
export function monthlyOpexDay(year: number, month: number): string {
    const friday = thirdFriday(year, month);
    return US_MARKET_HOLIDAYS.has(friday) ? shiftDay(friday, -1) : friday;
}

/** OPEX in March, June, September or December (the quarterly expiration, "3W" on the chips and the Chart). */
export const isQuarterlyMonth = (day: string): boolean => Number(day.slice(5, 7)) % 3 === 0;

/** A trading session: a weekday that is not a known market holiday. */
const isSession = (day: string): boolean => {
    const wd = new Date(timeOf(day) * 1000).getUTCDay();
    return wd !== 0 && wd !== 6 && !US_MARKET_HOLIDAYS.has(day);
};

/** Trading sessions after `from` up to and including `to` (both `YYYY-MM-DD`; 0 when `to` is not after `from`). */
export function sessionsBetween(from: string, to: string): number {
    let n = 0;
    for (let d = shiftDay(from, 1); d <= to; d = shiftDay(d, 1)) if (isSession(d)) n += 1;
    return n;
}

/**
 * True when the OPEX level applies to `symbol`: not for the futures-priced VIX and VXN (their monthlies expire on a
 * Wednesday) and not for futures (/ES and the like: their daily candles include the night session).
 */
export function opexSupported(symbol: string | null | undefined): boolean {
    return !!String(symbol ?? '').trim() && !isFuturesPricedSymbol(symbol) && !futuresRoot(symbol);
}

/** SPX, NDX, RUT: their monthly options settle at the open of the OPEX day. */
export function isAmSettledIndex(symbol: string | null | undefined): boolean {
    return AM_SETTLED_ROOTS.has(String(symbol ?? '').trim().toUpperCase().replace(/^[_^.$]/, ''));
}

/**
 * The last bar is complete once its day's 16:00 New York close has passed at `nowMs` (a bar of an earlier day always is).
 * A backtest passes the archived moment as `nowMs`.
 */
export function lastBarComplete(bars: readonly OhlcBar[], nowMs: number): boolean {
    if (!bars.length) return false;
    const [y, m, d] = dayOf(bars[bars.length - 1].time).split('-').map(Number);
    return nowMs >= zonedTimeToMs(y, m, d, 16, 0);
}

/**
 * Indexes of every monthly OPEX trading day in ascending daily `bars`: the bar of the 3rd Friday; when there is none and a
 * later bar shows the Friday is over, the bar of the Thursday right before it (a holiday Friday). A Tuesday to Thursday of
 * the current OPEX week is never taken for the OPEX day. `complete` = how many leading bars are complete (the last bar of a
 * day still trading is not an OPEX day yet).
 */
export function opexDays(bars: readonly OhlcBar[], complete: number = bars.length): number[] {
    if (!complete) return [];
    const index = new Map<string, number>();
    for (let i = 0; i < complete; i++) index.set(dayOf(bars[i].time), i);
    const lastDay = dayOf(bars[complete - 1].time);
    let [year, month] = dayOf(bars[0].time).split('-').map(Number);
    const [endYear, endMonth] = lastDay.split('-').map(Number);
    const out: number[] = [];
    while (year < endYear || (year === endYear && month <= endMonth)) {
        const friday = thirdFriday(year, month);
        const hit = index.get(friday);
        if (hit !== undefined) out.push(hit);
        else if (lastDay > friday) {
            const thursday = index.get(shiftDay(friday, -1));
            if (thursday !== undefined) out.push(thursday);
        }
        month += 1;
        if (month === 13) { month = 1; year += 1; }
    }
    return out;
}

/** The first bar after `i` (up to `end`, exclusive) whose low is below `bars[i].low` (`side` 'low') or high above its high. */
function firstBeyond(bars: readonly OhlcBar[], i: number, side: 'low' | 'high', end: number = bars.length): OpexHit | null {
    const level = side === 'low' ? bars[i].low : bars[i].high;
    for (let j = i + 1; j < end; j++) {
        if (side === 'low' ? bars[j].low < level : bars[j].high > level) return { day: dayOf(bars[j].time), sessions: j - i };
    }
    return null;
}

/**
 * The swing mark of bar `i` (this app's heuristic): its low is the lowest low ('L') and / or its high the highest high
 * ('H') of the SWING_SESSIONS sessions before and after it, '·' neither, '?' fewer than SWING_SESSIONS complete sessions after
 * it so far. At the start of the candles the window takes the sessions there are.
 */
export function swingMark(bars: readonly OhlcBar[], i: number, complete: number = bars.length): OpexSwing {
    if (i + SWING_SESSIONS >= complete) return '?';
    let low = true;
    let high = true;
    for (let j = Math.max(0, i - SWING_SESSIONS); j <= i + SWING_SESSIONS; j++) {
        if (j === i) continue;
        if (bars[j].low < bars[i].low) low = false;
        if (bars[j].high > bars[i].high) high = false;
    }
    return low && high ? 'LH' : low ? 'L' : high ? 'H' : '·';
}

const isRed = (bars: readonly OhlcBar[], i: number): boolean => i > 0 && bars[i].close < bars[i - 1].close;

/** The facts of OPEX bar `i`. */
export function opexDay(bars: readonly OhlcBar[], i: number, complete: number = bars.length): OpexDay {
    const bar = bars[i];
    const prev = i > 0 ? bars[i - 1].close : null;
    return {
        day: dayOf(bar.time),
        index: i,
        low: bar.low,
        high: bar.high,
        changePct: prev ? ((bar.close - prev) / prev) * 100 : null,
        red: isRed(bars, i),
        sweptLow: firstBeyond(bars, i, 'low'),
        takenHigh: firstBeyond(bars, i, 'high'),
        swing: swingMark(bars, i, complete),
        sessionsSince: bars.length - 1 - i,
    };
}

/** Counts of `days` traded beyond within 1 and 5 sessions, and the same shares over `base` days, of the first `n` bars. */
function rate(bars: readonly OhlcBar[], n: number, side: 'low' | 'high', days: readonly number[], base: readonly number[]): OpexRate {
    const count = (list: readonly number[]) => {
        let a1 = 0, k1 = 0, a5 = 0, k5 = 0;
        for (const i of list) {
            const hit = firstBeyond(bars, i, side, Math.min(n, i + 6));
            if (i + 1 < n) { k1 += 1; if (hit && hit.sessions === 1) a1 += 1; }
            if (i + 5 < n) { k5 += 1; if (hit && hit.sessions <= 5) a5 += 1; }
        }
        return { a1, k1, a5, k5 };
    };
    const o = count(days);
    const b = count(base);
    return { ...o, p1: b.k1 ? (b.a1 / b.k1) * 100 : null, p5: b.k5 ? (b.a5 / b.k5) * 100 : null };
}

/**
 * OPEX lows traded below (highs traded above) within 1 and 5 sessions, as "a of k" over the OPEX days of the first `complete`
 * bars, next to the same share over every other day of those bars (the base). `redOnly` counts only red days on both
 * sides (close below the previous close).
 */
export function opexStats(bars: readonly OhlcBar[], redOnly: boolean, complete: number = bars.length): OpexStats {
    const n = Math.min(complete, bars.length);
    const opex = opexDays(bars, n);
    const isOpex = new Set(opex);
    const keep = (i: number) => !redOnly || isRed(bars, i);
    const days = opex.filter(keep);
    const base: number[] = [];
    for (let i = 0; i < n; i++) if (!isOpex.has(i) && keep(i)) base.push(i);
    return { bars: n, redOnly, low: rate(bars, n, 'low', days, base), high: rate(bars, n, 'high', days, base) };
}

/**
 * The next monthly OPEX after the last complete bar: when the last bar is that day still trading, that day (0 sessions);
 * else the first OPEX day after the last bar's day. The sessions count weekdays without the known holidays.
 */
export function nextOpex(lastDay: string, lastComplete: boolean): NextOpex {
    let [year, month] = lastDay.split('-').map(Number);
    let day = monthlyOpexDay(year, month);
    if (day < lastDay || (day === lastDay && lastComplete)) {
        month += 1;
        if (month === 13) { month = 1; year += 1; }
        day = monthlyOpexDay(year, month);
    }
    return { day, sessions: sessionsBetween(lastDay, day), quarterly: isQuarterlyMonth(day) };
}

/**
 * Everything the app shows about OPEX for `symbol` from its ascending daily `bars`, as of `nowMs` (a backtest passes the
 * archived moment): null for an unsupported symbol (opexSupported) and when the candles hold no complete OPEX day.
 */
export function opexInfo(bars: readonly OhlcBar[], symbol: string | null | undefined, nowMs: number = Date.now()): OpexInfo | null {
    if (!bars.length || !opexSupported(symbol)) return null;
    const lastComplete = lastBarComplete(bars, nowMs);
    const complete = lastComplete ? bars.length : bars.length - 1;
    const indexes = opexDays(bars, complete);
    if (!indexes.length) return null;
    const days = indexes.map((i) => opexDay(bars, i, complete));
    const last = days[days.length - 1];
    return {
        last,
        days,
        olderUnswept: days.slice(0, -1).filter((d) => !d.sweptLow).reverse(),
        next: nextOpex(dayOf(bars[bars.length - 1].time), lastComplete),
        stats: opexStats(bars, last.red, complete),
        amSettled: isAmSettledIndex(symbol),
    };
}

/**
 * True when a listed expiration (`YYYY-MM-DD`) is the monthly OPEX: its month's 3rd Friday, or the Thursday right before it
 * when the chain lists no expiration on that Friday (a holiday Friday; SPX and SPY list a Thursday daily in a normal week
 * too, so a Thursday counts only without its Friday).
 */
export function isMonthlyOpex(day: string, expirations: readonly string[]): boolean {
    const [y, m] = day.split('-').map(Number);
    if (!y || !m) return false;
    const friday = thirdFriday(y, m);
    if (day === friday) return true;
    return day === shiftDay(friday, -1) && !expirations.includes(friday);
}
