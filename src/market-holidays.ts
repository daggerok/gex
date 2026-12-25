/// <reference lib="esnext" />
// ============================================================================
// US MARKET HOLIDAYS - the full-day NYSE / Nasdaq closures and the 13:00 early closes, shared by the fetcher (scripts/options-data.ts: trading days,
// the monthly expiration, the default expirations) and the app (src/opex.ts: the next OPEX day and the sessions until it).
// Moved here from scripts/options-data.ts on 2026-12-07 so both read one table. Extend it once a year.
// ============================================================================

/** `YYYY-MM-DD` of every full-day US market holiday the app and the fetcher know (2025-2028). */
export const US_MARKET_HOLIDAYS: ReadonlySet<string> = new Set([
    "2025-01-01", "2025-01-20", "2025-02-17", "2025-04-18", "2025-05-26",
    "2025-06-19", "2025-07-04", "2025-09-01", "2025-11-27", "2025-12-25",
    "2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25",
    "2026-06-19", "2026-07-03", "2026-09-07", "2026-11-26", "2026-12-25",
    "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31",
    "2027-06-18", "2027-07-05", "2027-09-06", "2027-11-25", "2027-12-24",
    // 2028 (added 2026-10-25 for the 1-year expiration horizon): MLK, Presidents, Good Friday, Memorial, Juneteenth,
    // Independence, Labor, Thanksgiving, Christmas (New Year's Day falls on a Saturday and is not observed)
    "2028-01-17", "2028-02-21", "2028-04-14", "2028-05-29", "2028-06-19",
    "2028-07-04", "2028-09-04", "2028-11-23", "2028-12-25",
]);

/**
 * `YYYY-MM-DD` of every day the US market closes early, at 13:00 New York (https://www.nyse.com/markets/hours-calendars,
 * read 2026-12-24; it covers 2026-2028). Extend it together with the holidays.
 */
export const US_MARKET_EARLY_CLOSES: ReadonlySet<string> = new Set([
    "2026-11-27", "2026-12-24",
    "2027-11-26",
    "2028-07-03", "2028-11-24",
]);

/** Hour (New York) the market closes on a `YYYY-MM-DD` day: 13 on an early-close day, else 16. */
export const marketCloseHour = (day: string): number => (US_MARKET_EARLY_CLOSES.has(day) ? 13 : 16);
