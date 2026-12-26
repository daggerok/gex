/// <reference lib="esnext" />
// ============================================================================
// SNAPSHOT FORMAT - the parts of a backtest zip that the CI jobs (scripts/) and the
// app must produce identically, in one place. A snapshot zip holds
// `<id>/<SYM>.json` for each ticker and `<id>/manifest.json`, sorted by entry name.
// Pure, no Node and no browser APIs. See agentic-workspace docs/repos/gex/spec-backtest.md.
// ============================================================================

import { futuresRoot } from '../gex';
import { marketCloseHour } from '../market-holidays';

export const MARKET_TZ = 'America/New_York';

const TICKER_NAME = /^[A-Z0-9][A-Z0-9._-]{0,15}$/;
const ID_RE = /^\d{4}-\d{2}-\d{2}(-\d{2}-\d{2})?$/;

/** A ticker name that is safe to use as a file name inside an archive. */
export const isTickerName = (s: string): boolean => TICKER_NAME.test(s);

/** `/ES` for any spelling of a known future (`/es`, `ES1!`), null for everything else. */
export const futuresSymbol = (s: string): string | null => {
    const root = futuresRoot(s);
    return root ? `/${root}` : null;
};

/** What a backup can hold: a ticker name, or a future as `/ES`. */
export const isBackupSymbol = (s: string): boolean => isTickerName(s) || futuresSymbol(s) === s;

/**
 * A future's file is `FUTURES-ES.json`: `/` cannot be in a file name, and `ES` is a stock (Eversource). No ticker is
 * named like that.
 */
const FUTURES_FILE = 'FUTURES-';
const fileNameOfSymbol = (symbol: string): string => (futuresSymbol(symbol) === symbol ? FUTURES_FILE + symbol.slice(1) : symbol);

/** The symbol behind the file name of an entry (without `.json`), null when it is not one a backup can hold. */
export function symbolOfFileName(name: string): string | null {
    if (name.startsWith(FUTURES_FILE)) {
        const future = `/${name.slice(FUTURES_FILE.length)}`;
        if (futuresSymbol(future) === future) return future;
    }
    return isTickerName(name) ? name : null;
}

/** `YYYY-MM-DD` (automatic end-of-day archive) or `YYYY-MM-DD-HH-mm` (a backup made on demand). */
export const isSnapshotId = (id: string): boolean => ID_RE.test(id);

/** The calendar date (`YYYY-MM-DD`) of a snapshot id: the day the app cuts the chart at. */
export const snapshotDate = (id: string): string => id.slice(0, 10);

/**
 * The moment (ms since the epoch) the greeks of a snapshot are valued at (GEX-M1): a backup `YYYY-MM-DD-HH-mm` at its own
 * minute in market time, a day archive `YYYY-MM-DD` at the close of that day (marketCloseHour: 16:00, 13:00 on an
 * early-close day), the archive holds the last state of the day. Null for anything that is not an id.
 */
export function snapshotValuationTime(id: string, tz: string = MARKET_TZ): number | null {
    if (!isSnapshotId(id)) return null;
    const [y, m, d] = id.slice(0, 10).split('-').map(Number);
    const hour = id.length > 10 ? Number(id.slice(11, 13)) : marketCloseHour(id);
    const minute = id.length > 10 ? Number(id.slice(14, 16)) : 0;
    return zonedTimeToMs(y, m, d, hour, minute, tz);
}

/** `2026-10-09` stays, `2026-10-09-15-42` becomes `2026-10-09 15:42` (market time). */
export function snapshotLabel(id: string): string {
    return id.length > 10 ? `${id.slice(0, 10)} ${id.slice(11, 13)}:${id.slice(14, 16)}` : id;
}

/** `<id>/<SYM>.json`, `<id>/FUTURES-ES.json` for `/ES` */
export const tickerEntryName = (id: string, symbol: string): string => `${id}/${fileNameOfSymbol(symbol)}.json`;

/** `<id>/manifest.json` */
export const manifestEntryName = (id: string): string => `${id}/manifest.json`;

/** `<id>/custom-levels.json`: the user's custom chart levels, only in backups made in the app (a CI backup cannot know them). */
export const customLevelsEntryName = (id: string): string => `${id}/custom-levels.json`;

/** Text of `<id>/manifest.json`: the same for every kind of snapshot, whoever writes it. */
export function manifestText(id: string, tickers: readonly string[]): string {
    return JSON.stringify({ version: 1, id, date: snapshotDate(id), tickers: [...tickers].sort() }) + '\n';
}

/** `YYYY-MM-DD-HH-mm` of a moment in market time. */
export function backupStamp(now: Date, tz: string = MARKET_TZ): string {
    const p: Record<string, string> = {};
    const fmt = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
    for (const part of fmt.formatToParts(now)) if (part.type !== 'literal') p[part.type] = part.value;
    return `${p.year}-${p.month}-${p.day}-${p.hour}-${p.minute}`;
}

/** The id of a new backup: the current minute, moved forward while a snapshot with that id already exists (never overwrites). */
export function nextBackupId(now: Date, taken: ReadonlySet<string>, tz: string = MARKET_TZ): string {
    let t = Math.floor(now.getTime() / 60_000) * 60_000;
    for (let i = 0; i < 100_000; i++, t += 60_000) {
        const id = backupStamp(new Date(t), tz);
        if (!taken.has(id)) return id;
    }
    throw new Error('could not find a free backup id');
}

/**
 * The part of a market day in which the same options are alive: they expire right AFTER 9:30 (AM-settled) and right AFTER
 * the close (greeks.ts yearsToExpiration), so 16:00 and 16:01 are different parts.
 */
function dayPart(id: string): string {
    const minute = Number(id.slice(11, 13)) * 60 + Number(id.slice(14, 16));
    return `${snapshotDate(id)} ${minute > 9 * 60 + 30} ${minute > marketCloseHour(snapshotDate(id)) * 60}`;
}

/**
 * The id of a backup made FROM a snapshot (review G-13): the minute the snapshot is valued at, so the backup opens with the
 * same expirations and levels, not the minute of the click. When that minute is taken: the next free one, but never past a
 * settlement (dayPart), where the options of that day would be gone; there the closest free minute before it.
 */
export function backupIdOfSnapshot(sourceId: string, taken: ReadonlySet<string>, tz: string = MARKET_TZ): string {
    const at = snapshotValuationTime(sourceId, tz);
    if (at === null) throw new Error(`bad snapshot id: ${sourceId}`);
    const idAt = (steps: number) => backupStamp(new Date(at + steps * 60_000), tz);
    const part = dayPart(idAt(0));
    for (const step of [1, -1]) {
        for (let i = 0; dayPart(idAt(i)) === part; i += step) if (!taken.has(idAt(i))) return idAt(i);
    }
    return nextBackupId(new Date(at), taken, tz);
}

/** Entries of a snapshot in the order they are written: by name, so the manifest comes after the tickers. */
export function sortEntries<T extends { name: string }>(entries: readonly T[]): T[] {
    return [...entries].sort((a, b) => (a.name < b.name ? -1 : 1));
}

const wallFormats = new Map<string, Intl.DateTimeFormat>();

/** Year, month, day, hour, minute, second of a moment on the wall clock of a time zone (one cached formatter per zone). */
function wall(now: Date, tz: string) {
    let fmt = wallFormats.get(tz);
    if (!fmt) {
        fmt = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
        wallFormats.set(tz, fmt);
    }
    const p: Record<string, number> = {};
    for (const part of fmt.formatToParts(now)) if (part.type !== 'literal') p[part.type] = Number(part.value);
    return { year: p.year, month: p.month, day: p.day, hour: p.hour, minute: p.minute, second: p.second };
}

/** The calendar date (`YYYY-MM-DD`) of a moment on the wall clock of the market (not the trading day, see marketDay). */
export function marketDate(now: Date = new Date(), tz: string = MARKET_TZ): string {
    const w = wall(now, tz);
    return new Date(Date.UTC(w.year, w.month - 1, w.day)).toISOString().slice(0, 10);
}

/** Ms since the epoch of a wall-clock time in a time zone, e.g. 16:00 New York on a day (daylight saving time included). */
export function zonedTimeToMs(year: number, month: number, day: number, hour: number, minute: number, tz: string = MARKET_TZ): number {
    const target = Date.UTC(year, month - 1, day, hour, minute);
    let t = target;
    // the wall clock at t differs from the target by the zone offset; two corrections settle it, also next to a DST switch
    for (let i = 0; i < 2; i++) {
        const w = wall(new Date(t), tz);
        t += target - Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
    }
    return t;
}

/**
 * The trading day (ISO date, market time) data fetched at `now` belongs to: a weekday from 9:30 on is that day, before 9:30
 * and on a weekend it is still the previous weekday's close. Holidays are not known, a holiday keeps the weekday label.
 * The fetcher writes this as `date` in every cache file and the app writes the same for a backup it makes.
 */
export function marketDay(now: Date = new Date(), tz: string = MARKET_TZ): string {
    const w = wall(now, tz);
    const DAY = 86_400_000;
    const weekday = (t: number) => (new Date(t).getUTCDay() + 6) % 7; // Monday = 0 ... Sunday = 6
    let t = Date.UTC(w.year, w.month - 1, w.day);
    if (weekday(t) <= 4 && w.hour * 60 + w.minute < 9 * 60 + 30) t -= DAY;
    while (weekday(t) > 4) t -= DAY;
    return new Date(t).toISOString().slice(0, 10);
}

/** `2026-10-11T20:51:20.414000-04:00`: the time stamp format of `updated` in a cache file (market time with its UTC offset). */
export function isoMarketTime(now: Date = new Date(), tz: string = MARKET_TZ): string {
    const w = wall(now, tz);
    const ms = ((now.getTime() % 1000) + 1000) % 1000;
    const wallAsUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
    const offMin = Math.round((wallAsUtc - Math.floor(now.getTime() / 1000) * 1000) / 60000);
    const pad = (n: number, len = 2) => String(n).padStart(len, '0');
    const sign = offMin < 0 ? '-' : '+';
    const a = Math.abs(offMin);
    const frac = ms ? `.${pad(ms, 3)}000` : '';
    return `${pad(w.year, 4)}-${pad(w.month)}-${pad(w.day)}T${pad(w.hour)}:${pad(w.minute)}:${pad(w.second)}${frac}${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
}
