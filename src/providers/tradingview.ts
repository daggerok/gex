/// <reference lib="esnext" />
import type { ChainResult, DataProvider } from '../types';
import { normalizeProxyBase } from '../proxy-discovery';
import { UiError } from '../utils';
import { chainFromCacheFile, staticTickerSuggestions } from './cache';
import { TV_PROVIDER_ID } from './memory-only';

/** The proxy subscribes the whole window before the first chain: about half a minute for SPY, a minute for SPX. */
export const TV_FIRST_CHAIN_MS = 150_000;

/** The TradingView stream of a stock or index ticker on the proxy (scripts/tv/hybrid.ts). */
export function hybridLiveUrl(base: string, symbol: string): string {
    return `${normalizeProxyBase(base)}/api/tv/live?symbol=${encodeURIComponent(symbol)}`;
}

/** Engine states that bring no chain by waiting. */
const NO_CHAIN: readonly string[] = ['no-session', 'expired', 'rate-limited', 'error'];

function firstChain(symbol: string, base: string, signal: AbortSignal | undefined): Promise<ChainResult> {
    return new Promise((resolve, reject) => {
        const es = new EventSource(hybridLiveUrl(base, symbol));
        const end = (finish: () => void) => {
            clearTimeout(timer);
            signal?.removeEventListener('abort', onAbort);
            es.close();
            finish();
        };
        const fail = (detail: string) => end(() => reject(new UiError('error.tv.noChain', { symbol, detail })));
        const onAbort = () => end(() => reject(new DOMException('aborted', 'AbortError')));
        const timer = setTimeout(() => fail(`no data within ${TV_FIRST_CHAIN_MS / 1000} s`), TV_FIRST_CHAIN_MS);
        signal?.addEventListener('abort', onAbort);
        const read = (ev: Event): any => {
            try { return JSON.parse(String((ev as MessageEvent).data)); } catch { return null; }
        };
        es.addEventListener('status', (ev) => {
            const s = read(ev);
            if (s && NO_CHAIN.includes(s.state)) fail(String(s.message ?? s.state));
        });
        es.addEventListener('snapshot', (ev) => {
            const d = read(ev);
            if (!d || !Array.isArray(d.payload?.quotes)) return;
            end(() => {
                try { resolve(chainFromCacheFile(symbol, d.payload, 'TradingView')); } catch (e) { reject(e); }
            });
        });
        // a refused request (400, 404, 429) closes the EventSource; a dropped one reconnects by itself
        es.onerror = () => { if (es.readyState === EventSource.CLOSED) fail('the local proxy refused the stream'); };
        if (signal?.aborted) onAbort();
    });
}

/**
 * TRADINGVIEW through the local proxy, for a stock or index ticker without a published file (Auto only, after CACHE:
 * proxy-discovery.ts sourceChain). A ticker with a file opens from the file and the stream goes over it (live-merge.ts).
 * Its chain stays in memory, OPRA data is never stored.
 */
export const tradingviewProvider: DataProvider = {
    id: TV_PROVIDER_ID,
    label: 'TRADINGVIEW',
    description: 'TradingView through the local proxy (/api/tv/live), 15 minutes delayed',
    mode: 'bulk',
    setup: 'proxy',
    supportsToken: false,
    needsProxyBase: true,
    needsKeyFor() { return false; },
    suggestTickers(query, ctx) { return staticTickerSuggestions(query, ctx); },
    fetchAll(symbol, ctx) {
        if (!normalizeProxyBase(ctx.proxyBase)) return Promise.reject(new UiError('error.proxy.baseMissing'));
        return firstChain(symbol.toUpperCase().replace(/^[_^.]/, ''), ctx.proxyBase, ctx.signal);
    },
};
