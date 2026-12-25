/// <reference types="bun" />
/// <reference types="node" />
import { describe, expect, test } from 'bun:test';
import {
    bulkKey,
    cacheStats,
    cacheGet,
    cacheSet,
    cacheTotalBytes,
    CACHE_MAX_BYTES,
    clearAll,
    clearCacheData,
    DEFAULT_SETTINGS,
    fmtBytes,
    hasPersistedSettings,
    loadSettings,
    saveSettingsPatch,
    SETTINGS_KEY,
    pickEvictionKeys,
    sanitizeActiveTab,
    sanitizeGexMetrics,
    sanitizeSelectedExps,
    type CacheIndex,
} from './settings-store';

// ----------------------------------------------------------------------------
// NOTE ON TEST-ENVIRONMENT COVERAGE
//
// Bun's test runner (`bun test`, no browser/DOM shim configured in this repo)
// does not provide a global `indexedDB`, `localStorage`, or `window` — all
// three are `undefined` under `bun test` (verified directly: `typeof
// indexedDB === 'undefined'`). That means a real IndexedDB round trip (open a
// database, put a record, read it back, evict, hit a quota error, …) cannot
// be exercised here; there is no polyfill like `fake-indexeddb` installed
// (and this task deliberately avoids adding new npm dependencies for the
// cache itself — adding one just for tests felt like it'd be working against
// that same spirit, so this suite instead covers everything that CAN be unit
// tested without a real IndexedDB, and the real round trip was verified live
// against an actual browser instead — see the PR description).
//
// What IS tested here:
//  - The pure LRU eviction-ordering math (`pickEvictionKeys`), which is the
//    crux of the cache's correctness and is fully deterministic/synchronous.
//  - `fmtBytes` / `cacheTotalBytes` / `bulkKey` — pure helpers.
//  - That `cacheGet`/`cacheSet`/`cacheStats`/`clearCacheData` resolve safely
//    (never throw, never hang) when IndexedDB is unavailable, which is
//    exactly the "fail safely" contract this module promises for a browser
//    that can't open the database for any reason.
// ----------------------------------------------------------------------------

describe('pickEvictionKeys (pure LRU eviction ordering)', () => {
    test('evicts nothing when the incoming entry already fits', () => {
        const ix: CacheIndex = { a: { ts: 1, size: 100 }, b: { ts: 2, size: 100 } };
        expect(pickEvictionKeys(ix, 50, 1000)).toEqual([]);
    });

    test('evicts oldest-first until the incoming entry fits', () => {
        const ix: CacheIndex = {
            oldest: { ts: 1, size: 400 },
            middle: { ts: 2, size: 400 },
            newest: { ts: 3, size: 400 },
        };
        // total = 1200, cap = 1000, incoming = 300 → need total <= 700:
        // evict oldest (400) -> total 800 (still > 700), evict middle (400) -> total 400 (fits)
        const evicted = pickEvictionKeys(ix, 300, 1000);
        expect(evicted).toEqual(['oldest', 'middle']);
    });

    test('evicts multiple oldest entries if one is not enough', () => {
        const ix: CacheIndex = {
            a: { ts: 1, size: 500 },
            b: { ts: 2, size: 500 },
            c: { ts: 3, size: 500 },
        };
        // total = 1500, cap = 1000, incoming = 600 → need total <= 400:
        // evict a (500) -> 1000, evict b (500) -> 500, evict c (500) -> 0 (fits)
        const evicted = pickEvictionKeys(ix, 600, 1000);
        expect(evicted).toEqual(['a', 'b', 'c']);
    });

    test('a single entry larger than the cap evicts nothing (caller handles via quota retry)', () => {
        const ix: CacheIndex = { a: { ts: 1, size: 10 } };
        expect(pickEvictionKeys(ix, 2000, 1000)).toEqual([]);
    });

    test('empty index evicts nothing', () => {
        expect(pickEvictionKeys({}, 50, 1000)).toEqual([]);
    });

    test('defaults to CACHE_MAX_BYTES when no cap is given', () => {
        const ix: CacheIndex = { a: { ts: 1, size: CACHE_MAX_BYTES } };
        // incoming on top of an already-full cache must evict the one entry
        expect(pickEvictionKeys(ix, 1)).toEqual(['a']);
    });
});

describe('cacheTotalBytes', () => {
    test('sums sizes across all keys', () => {
        const ix: CacheIndex = { a: { ts: 1, size: 10 }, b: { ts: 2, size: 20 } };
        expect(cacheTotalBytes(ix)).toBe(30);
    });
    test('is 0 for an empty index', () => {
        expect(cacheTotalBytes({})).toBe(0);
    });
});

describe('fmtBytes', () => {
    test('formats bytes, KB, and MB', () => {
        expect(fmtBytes(500)).toBe('500 B');
        expect(fmtBytes(2048)).toBe('2.0 KB');
        expect(fmtBytes(5_242_880)).toBe('5.00 MB');
    });
});

describe('bulkKey', () => {
    test('uppercases the symbol and namespaces by provider', () => {
        expect(bulkKey('cache', 'spy')).toBe('cache:SPY');
        expect(bulkKey('cboe', 'SPX')).toBe('cboe:SPX');
    });
});

describe('cache functions fail safely when IndexedDB is unavailable', () => {
    // In this test environment `indexedDB` is undefined, so every function
    // below exercises the "IndexedDB unavailable" fallback path rather than a
    // real round trip — see the note at the top of this file.
    test('cacheGet resolves to null instead of throwing', async () => {
        await expect(cacheGet('some-key')).resolves.toBeNull();
    });

    test('cacheSet resolves (does not throw / hang) even though nothing can persist', async () => {
        await expect(cacheSet('some-key', { a: 1 })).resolves.toBeUndefined();
    });

    test('cacheStats resolves to an empty-cache snapshot', async () => {
        const stats = await cacheStats();
        expect(stats.entries).toBe(0);
        expect(stats.bytes).toBe(0);
        expect(stats.maxBytes).toBe(CACHE_MAX_BYTES);
        expect(stats.oldest).toBeNull();
        expect(stats.newest).toBeNull();
    });

    test('clearCacheData resolves without throwing', async () => {
        await expect(clearCacheData()).resolves.toBeUndefined();
    });
});

// ----------------------------------------------------------------------------
// PERSISTED UI-STATE (activeTab / selectedExps / gexMetrics) — defaults and
// the defensive sanitizers loadSettings() runs a parsed blob's fields
// through. These are pure functions (no localStorage/IndexedDB involved) so,
// unlike the cache round trip above, they're fully testable in this
// DOM-less environment.
// ----------------------------------------------------------------------------

describe('DEFAULT_SETTINGS persisted UI-state fields', () => {
    test('match the pre-persistence hardcoded defaults byte-for-byte', () => {
        // These three values are exactly what main.tsx hardcoded before this
        // feature existed ('desk' tab, no expirations selected, Net GEX
        // only) — a brand-new user (nothing in localStorage) must see the
        // identical first load.
        expect(DEFAULT_SETTINGS.activeTab).toBe('desk');
        expect(DEFAULT_SETTINGS.selectedExps).toEqual([]);
        expect(DEFAULT_SETTINGS.gexMetrics).toEqual(['netGex', 'absoluteGamma']);
    });
});

describe('sanitizeActiveTab', () => {
    test('passes through each known tab', () => {
        expect(sanitizeActiveTab('desk')).toBe('desk');
        expect(sanitizeActiveTab('board')).toBe('board');
        expect(sanitizeActiveTab('gex')).toBe('gex');
        expect(sanitizeActiveTab('chart')).toBe('chart');
    });

    test('falls back to the default for garbage, missing, or wrong-type values', () => {
        expect(sanitizeActiveTab(undefined)).toBe('desk');
        expect(sanitizeActiveTab(null)).toBe('desk');
        expect(sanitizeActiveTab('not-a-tab')).toBe('desk');
        expect(sanitizeActiveTab(42)).toBe('desk');
        expect(sanitizeActiveTab({ tab: 'gex' })).toBe('desk');
    });
});

describe('sanitizeSelectedExps', () => {
    test('passes through a well-typed string array unchanged', () => {
        expect(sanitizeSelectedExps(['2026-01-16', '2026-02-20'])).toEqual(['2026-01-16', '2026-02-20']);
    });

    test('drops non-string entries but keeps the rest (tolerant of partial garbage)', () => {
        expect(sanitizeSelectedExps(['2026-01-16', 42, null, '2026-02-20'])).toEqual(['2026-01-16', '2026-02-20']);
    });

    test('falls back to an empty array for non-array input (never crashes)', () => {
        expect(sanitizeSelectedExps(undefined)).toEqual([]);
        expect(sanitizeSelectedExps('2026-01-16')).toEqual([]);
        expect(sanitizeSelectedExps({ exp: '2026-01-16' })).toEqual([]);
    });

    test('an empty array stays empty (deselecting everything via "None" is legitimate)', () => {
        expect(sanitizeSelectedExps([])).toEqual([]);
    });
});

describe('sanitizeGexMetrics', () => {
    test('passes through a well-typed metrics array unchanged', () => {
        expect(sanitizeGexMetrics(['callVolume', 'putVolume'])).toEqual(['callVolume', 'putVolume']);
    });

    test('accepts the per-strike put/call ratio metrics', () => {
        expect(sanitizeGexMetrics(['netGex', 'pcRatioOi', 'pcRatioVolume'])).toEqual(['netGex', 'pcRatioOi', 'pcRatioVolume']);
    });

    test('drops entries naming a metric outside GEX_METRICS (e.g. a removed/renamed one)', () => {
        expect(sanitizeGexMetrics(['callVolume', 'totallyMadeUpMetric', 'putOi'])).toEqual(['callVolume', 'putOi']);
    });

    test('falls back to the default when every entry is invalid (filtered-to-empty is evidence of corruption, not a legitimate state — GexView never allows deselecting the last metric)', () => {
        expect(sanitizeGexMetrics(['bogus1', 'bogus2'])).toEqual(['netGex', 'absoluteGamma']);
        expect(sanitizeGexMetrics([])).toEqual(['netGex', 'absoluteGamma']);
    });

    test('falls back to the default for non-array input (never crashes)', () => {
        expect(sanitizeGexMetrics(undefined)).toEqual(['netGex', 'absoluteGamma']);
        expect(sanitizeGexMetrics('netGex')).toEqual(['netGex', 'absoluteGamma']);
        expect(sanitizeGexMetrics(null)).toEqual(['netGex', 'absoluteGamma']);
    });
});

describe('hasPersistedSettings', () => {
    test('resolves safely (false) when localStorage is unavailable, same fail-safe contract as the cache functions above', () => {
        expect(hasPersistedSettings()).toBe(false);
    });
});

describe('loadSettings: the removed shared CORS proxy template and Cloudflare Worker', () => {
    test('a saved proxyTemplate or workerUrl is ignored and dropped, the rest of the blob still loads', () => {
        const g = globalThis as unknown as { localStorage?: Pick<Storage, 'getItem'> };
        const saved = g.localStorage;
        let blob = '';
        g.localStorage = { getItem: (k) => (k === SETTINGS_KEY ? blob : null) };
        try {
            blob = JSON.stringify({ proxyTemplate: '{worker}/raw?url={url}', workerUrl: 'https://x.workers.dev', lastTicker: 'SPY' });
            const s = loadSettings();
            expect('proxyTemplate' in s).toBe(false);
            expect('workerUrl' in s).toBe(false);
            expect(s.lastTicker).toBe('SPY');
            blob = JSON.stringify({ proxyTemplate: 'https://corsproxy.io/?url={url}', proxyBase: 'http://localhost:9999' });
            const t = loadSettings();
            expect('proxyTemplate' in t).toBe(false);
            expect(t.proxyBase).toBe('http://localhost:9999');
        } finally {
            g.localStorage = saved;
        }
    });
});

describe('loadSettings: the provider menu became the auto source (owner 2026-10-25)', () => {
    test('an old saved providerId is dropped and the source is Auto; a saved override and the polling switch are kept', () => {
        const g = globalThis as unknown as { localStorage?: Pick<Storage, 'getItem'> };
        const saved = g.localStorage;
        let blob = '';
        g.localStorage = { getItem: (k) => (k === SETTINGS_KEY ? blob : null) };
        try {
            expect(DEFAULT_SETTINGS.source).toBe('auto');
            expect(DEFAULT_SETTINGS.proxyAutoPoll).toBe(false);
            expect(DEFAULT_SETTINGS.proxyBase).toBe('http://localhost:8787');
            for (const providerId of ['cboe', 'static', 'yahoo', 'marketdata']) {
                blob = JSON.stringify({ providerId, lastTicker: 'SPY' });
                const s = loadSettings();
                expect('providerId' in s).toBe(false);
                expect(s.source).toBe('auto');
                expect(s.proxyAutoPoll).toBe(false);
                expect(s.lastTicker).toBe('SPY');
            }
            blob = JSON.stringify({ source: 'static', proxyAutoPoll: true, proxyBase: 'http://127.0.0.1:9000' });
            const s = loadSettings();
            expect(s.source).toBe('static');
            expect(s.proxyAutoPoll).toBe(true);
            expect(s.proxyBase).toBe('http://127.0.0.1:9000');
            blob = JSON.stringify({ source: 'dolthub', proxyAutoPoll: 'yes', proxyBase: 5, localProxyOptIn: 1 });
            const bad = loadSettings();
            expect(bad.source).toBe('auto');
            expect(bad.proxyAutoPoll).toBe(false);
            expect('localProxyOptIn' in bad).toBe(false);
            expect(bad.proxyBase).toBe('http://localhost:8787');
        } finally {
            g.localStorage = saved;
        }
    });
});

describe('loadSettings: Auto is the one proxy control (owner 2026-10-26)', () => {
    const g = globalThis as unknown as { localStorage?: Pick<Storage, 'getItem'>; location?: { hostname: string } };
    const withPage = (hostname: string | null, blob: string | null, fn: () => void) => {
        const savedLs = g.localStorage;
        const savedLoc = g.location;
        g.localStorage = { getItem: (k) => (k === SETTINGS_KEY ? blob : null) };
        if (hostname === null) delete g.location; else g.location = { hostname };
        try { fn(); } finally {
            g.localStorage = savedLs;
            if (savedLoc === undefined) delete g.location; else g.location = savedLoc;
        }
    };
    test('a saved "Use my local proxy" (localProxyOptIn true) starts Auto ON and the old key is dropped', () => {
        withPage('daggerok.github.io', JSON.stringify({ proxyAutoPoll: false, localProxyOptIn: true }), () => {
            const s = loadSettings();
            expect(s.proxyAutoPoll).toBe(true);
            expect('localProxyOptIn' in s).toBe(false);
        });
        withPage('daggerok.github.io', JSON.stringify({ proxyAutoPoll: false, localProxyOptIn: false }), () => {
            expect(loadSettings().proxyAutoPoll).toBe(false);
        });
    });
    test('nothing saved: Auto ON on a page served from this machine, OFF on the published site', () => {
        withPage('localhost', null, () => expect(loadSettings().proxyAutoPoll).toBe(true));
        withPage('127.0.0.1', JSON.stringify({ lastTicker: 'SPY' }), () => expect(loadSettings().proxyAutoPoll).toBe(true));
        withPage('daggerok.github.io', null, () => expect(loadSettings().proxyAutoPoll).toBe(false));
        withPage(null, null, () => expect(loadSettings().proxyAutoPoll).toBe(false));
    });
    test('a saved Auto OFF stays OFF, also on a page served from this machine', () => {
        withPage('localhost', JSON.stringify({ proxyAutoPoll: false }), () => expect(loadSettings().proxyAutoPoll).toBe(false));
        expect('localProxyOptIn' in DEFAULT_SETTINGS).toBe(false);
    });
});

describe('clearAll', () => {
    test('removes the app keys but keeps the own custom levels and foreign keys', async () => {
        const map = new Map([[SETTINGS_KEY, '{}'], ['gex.levelPrefs', '1'], ['gex.customLevels.v1.SPY', '[]'], ['stocks.x', '1']]);
        const holder = globalThis as unknown as { localStorage?: unknown };
        const before = holder.localStorage;
        holder.localStorage = {
            get length() { return map.size; },
            key: (i: number) => Array.from(map.keys())[i] ?? null,
            getItem: (k: string) => map.get(k) ?? null,
            setItem: (k: string, v: string) => { map.set(k, v); },
            removeItem: (k: string) => { map.delete(k); },
        };
        try {
            await clearAll();
            expect(Array.from(map.keys()).sort()).toEqual(['gex.customLevels.v1.SPY', 'stocks.x']);
        } finally {
            holder.localStorage = before;
        }
    });
});

describe('saveSettingsPatch: two open tabs (review G-17)', () => {
    test('a tab writes only what it changed, the ticker another tab saved stays', () => {
        const g = globalThis as unknown as { localStorage?: Pick<Storage, 'getItem' | 'setItem'> };
        const saved = g.localStorage;
        let blob: string | null = null;
        g.localStorage = { getItem: (k) => (k === SETTINGS_KEY ? blob : null), setItem: (k, v) => { if (k === SETTINGS_KEY) blob = v; } };
        try {
            saveSettingsPatch({ lastTicker: 'AAPL', selectedExps: ['2026-12-24'], tokens: { cboe: 'a' } }); // both tabs start here
            saveSettingsPatch({ lastTicker: 'MSFT', selectedExps: ['2026-12-31'], tokens: { yahoo: 'b' } }); // tab 1
            saveSettingsPatch({ activeTab: 'board' }); // tab 2, still showing AAPL
            const s = loadSettings();
            expect([s.lastTicker, s.selectedExps, s.activeTab]).toEqual(['MSFT', ['2026-12-31'], 'board']);
            expect(s.tokens).toMatchObject({ cboe: 'a', yahoo: 'b' });
        } finally {
            g.localStorage = saved;
        }
    });
});
