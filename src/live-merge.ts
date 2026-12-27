/// <reference lib="esnext" />
import { sessionOnOrBefore } from './opex';
import type { ChainResult, OptionQuote } from './types';

// ============================================================================
// TRADINGVIEW CHAIN OVER THE PUBLISHED FILE (owner 2026-12-26: the published site takes stocks and indices from TradingView
// through the local proxy, not from Yahoo or Cboe)
// ============================================================================
//
// The proxy streams a window of a stock or index chain (scripts/tv/hybrid.ts: expirations within 42 days, strikes around the
// price). The published file has every expiration and strike. The app shows both: a contract of the stream replaces the one of
// the file, everything outside the window stays as the file has it, and the source tooltip names the time of the file.

/** One option contract however its symbol is spelled: SPXW261228C07000000 (OCC) and SPXW261228C7000.0 (TradingView). */
export function contractKey(q: Pick<OptionQuote, 'symbol' | 'expiration' | 'side' | 'strike'>): string {
    const root = /^(.+?)\d{6}[CP]/.exec(q.symbol)?.[1] ?? '';
    return `${root}|${q.expiration}|${q.side}|${q.strike}`;
}

/**
 * The streamed contract with the open interest to show. TradingView stamps each value with its day; one from before the
 * trading day of the file is older than the file's value, so the file's is used then, and also when TradingView has none.
 * `fileDay` is a trading day (mergeLiveOverFile): a file written on a holiday carries the holiday (2026-12-25).
 */
export function withNewerOi(live: OptionQuote, file: OptionQuote, fileDay: string | null | undefined): OptionQuote {
    const current = live.openInterest != null && (!live.oiDate || !fileDay || live.oiDate >= fileDay);
    if (current || file.openInterest == null) return live;
    const out: OptionQuote = { ...live, openInterest: file.openInterest };
    delete out.oiDate;
    delete out.oiStale;
    if (file.oiDate) out.oiDate = file.oiDate;
    return out;
}

/**
 * `live` over `file`: spot, time and trading day of the stream, all expirations of both. `parts` keeps the two chains, so the
 * next update replaces only the stream and a newer file only the file (futures-live.ts).
 */
export function mergeLiveOverFile(file: ChainResult, live: ChainResult): ChainResult {
    const rest = new Map<string, OptionQuote>();
    file.quotes.forEach((q) => rest.set(contractKey(q), q));
    const fileDay = file.dataDate ? sessionOnOrBefore(file.dataDate) : null;
    const quotes = live.quotes.map((q) => {
        const key = contractKey(q);
        const old = rest.get(key);
        if (!old) return q;
        rest.delete(key);
        return withNewerOi(q, old, fileDay);
    });
    rest.forEach((q) => quotes.push(q));
    quotes.sort((a, b) => (a.expiration < b.expiration ? -1 : a.expiration > b.expiration ? 1 : a.strike - b.strike || (a.side === b.side ? 0 : a.side === 'call' ? -1 : 1)));
    return {
        symbol: file.symbol,
        underlyingPrice: live.underlyingPrice ?? file.underlyingPrice,
        expirations: Array.from(new Set(file.expirations.concat(live.expirations))).sort(),
        quotes,
        updated: live.updated ?? null,
        dataDate: live.dataDate ?? null,
        fileUpdated: file.updated ?? null,
        parts: { file, live },
    };
}
