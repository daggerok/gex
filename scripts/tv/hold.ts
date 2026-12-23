/// <reference types="node" />
/**
 * `api/tradingview.json`: which tickers the owner's machine published from its TradingView session, and when each was last
 * checked (`data:run partial --tradingview --publish`, owner 2026-12-23). While a stamp is younger than HOLD_MS GitHub's own
 * refreshes of the option chains (the schedules, the refresh inside a Pages deploy) leave that ticker alone
 * (scripts/options-data.ts), so the site keeps the published chain. A Cboe run started on the owner's machine is not held. The owner publishes only now and then: an hour after
 * the last round the stamps are old and the next refresh takes the tickers back, nothing has to be switched off by hand.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const HOLD_FILE = 'tradingview.json';
export const HOLD_MS = 60 * 60_000;
/** A clock a little ahead on the other machine is fine, a stamp far in the future is not a hold. */
const CLOCK_SKEW_MS = 5 * 60_000;

/** Ticker -> ISO time of the last round that checked it. Anything unreadable is an empty list: the refresh then runs as usual. */
export function readStamps(apiDir: string): Record<string, string> {
    try {
        const tickers = (JSON.parse(readFileSync(join(apiDir, HOLD_FILE), 'utf8')) as { tickers?: unknown }).tickers;
        if (!tickers || typeof tickers !== 'object' || Array.isArray(tickers)) return {};
        return Object.fromEntries(Object.entries(tickers).filter((e): e is [string, string] => typeof e[1] === 'string'));
    } catch {
        return {};
    }
}

export function isHeld(stamp: string | undefined, now: Date): boolean {
    const age = now.getTime() - Date.parse(stamp ?? '');
    return age >= -CLOCK_SKEW_MS && age < HOLD_MS;
}

export function heldTickers(apiDir: string, now: Date = new Date()): Set<string> {
    return new Set(Object.entries(readStamps(apiDir)).filter(([, stamp]) => isHeld(stamp, now)).map(([ticker]) => ticker));
}
