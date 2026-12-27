#!/usr/bin/env bun
/**
 * =============================================================================
 * GEX — LOCAL DEV data proxy (Bun): Yahoo + NASDAQ + CBOE + search
 * -----------------------------------------------------------------------------
 * INFRASTRUCTURE (not part of the app source).
 *
 * WHY:
 *   - Yahoo's options endpoint requires a rotating "crumb" token tied to cookies
 *     and sends no CORS header.
 *   - NASDAQ/CBOE endpoints used here send no browser-usable CORS headers.
 *   - Provider-native suggestion endpoints are also relayed so the app can
 *     search symbols without exposing users to upstream CORS differences.
 *   This tiny Bun server relays those requests for the local app and for the
 *   published site (after its "Use my local proxy" opt-in), with CORS only for
 *   those origins (scripts/proxy-cors.ts), which also get the private network
 *   preflight answer (Access-Control-Allow-Private-Network).
 *
 * RUN:  bun run proxy                                  (defaults to 127.0.0.1:8787, fails fast when the port is taken)
 *       PORT=9000 bun run proxy
 *       HOST=0.0.0.0 bun run proxy                     (reachable from the LAN, on purpose only)
 *       bun run all                                    (the app and this proxy together; bun run start = the same under pm2)
 *
 * LISTENS ON LOOPBACK ONLY by default (review GEX-M4, 2026-10-25): it relays the user's own Yahoo session and IP, so a
 * LAN host must not be able to use it. Any further local endpoint (e.g. a future TradingView provider) goes through this
 * same server and inherits the loopback default; HOST opts out for everything at once.
 *
 * USE FROM THE APP: no setup. The app probes GET {base}/health (base
 * http://localhost:8787 unless changed in Settings -> Advanced) and, when it
 * answers, loads each ticker from CBOE, else YAHOO, else NASDAQ, else its cache
 * (src/proxy-discovery.ts):
 *   - GET {base}/health  ({ ok: true, ... })
 *   - Provider "YAHOO" calls:
 *       GET {base}/api/options?symbol=AAPL[&date=YYYY-MM-DD]   (Yahoo optionChain)
 *   - Provider "CBOE" calls:
 *       GET {base}/api/cboe?symbol=AAPL     (equities)   returns CBOE JSON as-is
 *       GET {base}/api/cboe?symbol=_SPX     (cash indices use the "_" prefix)
 *   - OHLC price history (src/providers/chart.ts, not a chain provider) calls:
 *       GET {base}/api/chart?symbol=SPY&range=6mo&interval=1d   (Yahoo v8 chart, no crumb)
 *       GET {base}/api/chart?symbol=^SPX&range=6mo&interval=1d  (indices use the "^" prefix)
 *   - TradingView live mode (scripts/tv/live.ts, README "Local proxy and TradingView live mode"): the proxy runs
 *     the futures engine in this process (GEX_TV=0 turns it off): session from ~/.config/gex/tradingview.env or
 *     imported from Chrome, one websocket to TradingView, the files api/futures/<ROOT>.json rewritten on change, and
 *       GET {base}/api/futures/status       engine state (live, expired, rate-limited...) and the ready roots
 *       GET {base}/api/futures/live?root=ES server-sent events: status, snapshot, then batched deltas
 *       GET {base}/api/futures/focus?root=ES&exps=2026-10-27,...  subscribe this root and these expirations first
 *       GET {base}/api/futures/ES.json      the file
 *       GET {base}/api/futures/cme-oi       CME's preliminary open interest per option product and side (free FTP file)
 *     and the TradingView hybrid for stock and index options (scripts/tv/hybrid.ts, on demand, never written to a file):
 *       GET {base}/api/tv/live?symbol=SPY   the same events for a stock or index chain (OPRA 15 min delayed)
 *       GET {base}/api/tv/status            the running hybrid feeds
 *       GET {base}/api/tv/chart?symbol=SPY&range=1y   daily candles from TradingView (futures: ES=F), scripts/tv/chart.ts
 *   - Ticker suggestions for providers that expose a searchable universe call:
 *       GET {base}/api/search?provider=yahoo&q=apple
 *       GET {base}/api/search?provider=nasdaq&q=tesla
 *       GET {base}/api/search?provider=cboe&q=spx
 *
 * DEPLOY (optional): the same logic works on any Node/Bun host.
 * =============================================================================
 */

/// <reference types="bun" />
/// <reference types="node" />

import { proxyPort } from "./check-ports";
import { ALLOWED_LOCAL_HOSTS, asksPrivateNetwork, corsFor, isAllowedHost, isForeignPageRequest } from "./proxy-cors";
import { engineDecision, futuresFileResponse, TvLiveEngine } from "./tv/live";
import { TvCharts } from "./tv/chart";
import { HybridEngine } from "./tv/hybrid";
import { CmeOiService } from "./tv/cme-oi";

/** PORT, else 8787; `bun run proxy` / `all` / `start` check it is free before starting (scripts/check-ports.ts). */
const PORT = proxyPort(process.env);
/** Interface the proxy listens on: loopback unless HOST says otherwise (GEX-M4). */
const DEFAULT_PROXY_HOST = "127.0.0.1";
const HOST = (process.env.HOST ?? "").trim() || DEFAULT_PROXY_HOST;

// ─── Yahoo session state (crumb + cookies), refreshed periodically ───────────
interface YahooSession {
    crumb: string;
    cookies: string;
    fetchedAt: number;
}
let session: YahooSession | null = null;
const SESSION_TTL_MS = 50 * 60 * 1000; // crumb lasts ~1h; refresh at 50m

const UA =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
    "(KHTML, like Gecko) Chrome/124.0 Safari/537.36";

/**
 * Column-aligned proxy logger. Prints one line per relayed request:
 *   "$proxy | $localPathOrUrl -> $remoteUrl"
 * The "$proxy | " column is PADDED to a fixed width so the log lines form neat
 * columns regardless of which upstream (CBOE / YAHOO / NASDAQ) handled it.
 */
const PROXY_LABEL_WIDTH = 6; // fits "YAHOO", "NASDAQ", "CBOE" left-padded
function logProxy(proxy: string, localPathOrUrl: string, remoteUrl: string): void {
    const col = proxy.padEnd(PROXY_LABEL_WIDTH);
    console.log(`${col} | ${localPathOrUrl} -> ${remoteUrl}`);
}

/** Extract Set-Cookie values into a single Cookie header string. */
function collectCookies(res: Response): string {
    // Bun exposes multiple Set-Cookie via getSetCookie(); fall back to single.
    const anyHeaders = res.headers as unknown as { getSetCookie?: () => string[] };
    const list = anyHeaders.getSetCookie?.() ?? [];
    const single = res.headers.get("set-cookie");
    const all = list.length ? list : single ? [single] : [];
    return all.map((c) => c.split(";")[0]).join("; ");
}

/** Establish (or reuse) a Yahoo session: cookies then crumb. */
async function getSession(): Promise<YahooSession> {
    if (session && Date.now() - session.fetchedAt < SESSION_TTL_MS) return session;

    // Step 1: hit finance.yahoo.com to receive session cookies.
    const seed = await fetch("https://fc.yahoo.com/", {
        headers: { "User-Agent": UA, Accept: "text/html" },
    }).catch(() => null);
    let cookies = seed ? collectCookies(seed) : "";

    if (!cookies) {
        const seed2 = await fetch("https://finance.yahoo.com/", {
            headers: { "User-Agent": UA, Accept: "text/html" },
        });
        cookies = collectCookies(seed2);
    }

    // Step 2: use cookies to fetch the crumb token.
    const crumbRes = await fetch("https://query1.finance.yahoo.com/v1/test/getcrumb", {
        headers: { "User-Agent": UA, Cookie: cookies, Accept: "text/plain" },
    });
    const crumb = (await crumbRes.text()).trim();
    if (!crumb || crumb.includes("<")) throw new Error("Failed to obtain Yahoo crumb");

    session = { crumb, cookies, fetchedAt: Date.now() };
    console.log("↻ Yahoo session refreshed (crumb len:", crumb.length, ")");
    return session;
}

function json(data: unknown, status = 200): Response {
    return new Response(JSON.stringify(data), {
        status,
        headers: { "Content-Type": "application/json" },
    });
}

/**
 * GET /api/cboe?symbol=AAPL  (or _SPX for indices)
 * Relays CBOE's Global Delayed Quotes JSON, which has NO CORS header of its own.
 * The app's CBOE provider already picks the right symbol (index -> "_SPX" etc.),
 * so here we just pass `symbol` straight through to the CDN path.
 */
async function handleCboe(url: URL): Promise<Response> {
    const symbol = (url.searchParams.get("symbol") || "").toUpperCase().trim();
    if (!symbol) return json({ error: "missing symbol" }, 400);
    const target = `https://cdn.cboe.com/api/global/delayed_quotes/options/${encodeURIComponent(symbol)}.json`;
    logProxy("CBOE", `${url.pathname}?symbol=${symbol}`, target);
    const res = await fetch(target, { headers: { "User-Agent": UA, Accept: "application/json" } });
    return new Response(await res.text(), {
        status: res.status,
        headers: { "Content-Type": "application/json" },
    });
}

/**
 * GET /api/chart?symbol=SPY[&range=6mo][&interval=1d]   (indices: symbol=^SPX)
 * Relays Yahoo's v8 chart (OHLC history) JSON. Unlike /api/options this needs
 * NO crumb/cookie session - a plain GET with a browser User-Agent works (without
 * a UA Yahoo answers 429 "Edge: Too Many Requests"). The app's chart client
 * already picks the right symbol (index -> "^SPX"), so `symbol` passes through.
 * `range` is allow-listed because Yahoo silently returns a single bar (HTTP 200)
 * for an unknown range; `interval` is passed through since Yahoo itself answers
 * 400 with a JSON error for an unknown interval.
 */
const CHART_RANGES = new Set(["1d", "5d", "1mo", "3mo", "6mo", "1y", "2y", "5y", "10y", "ytd", "max"]);
async function handleChart(url: URL): Promise<Response> {
    const symbol = (url.searchParams.get("symbol") || "").toUpperCase().trim();
    if (!symbol) return json({ error: "missing symbol" }, 400);
    const range = (url.searchParams.get("range") || "6mo").toLowerCase().trim();
    if (!CHART_RANGES.has(range)) return json({ error: `unsupported range: ${range}` }, 400);
    const interval = (url.searchParams.get("interval") || "1d").toLowerCase().trim();
    const target = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}` +
        `?interval=${encodeURIComponent(interval)}&range=${encodeURIComponent(range)}`;
    logProxy("YAHOO", `${url.pathname}?symbol=${symbol}&range=${range}&interval=${interval}`, target);
    const res = await fetch(target, { headers: { "User-Agent": UA, Accept: "application/json" } });
    return new Response(await res.text(), {
        status: res.status,
        headers: { "Content-Type": res.headers.get("content-type") || "application/json" },
    });
}

/**
 * GET /api/nasdaq?symbol=AAPL[&assetclass=stocks|etf|index]
 * Relays NASDAQ's option-chain JSON (no CORS of its own). Returns the FULL chain
 * (all expirations) in one call; the app parses expiry/side/strike from each
 * row's drillDownURL (OCC symbol) and reads spot from data.lastTrade.
 */
async function handleNasdaq(url: URL): Promise<Response> {
    const symbol = (url.searchParams.get("symbol") || "").toUpperCase().trim();
    if (!symbol) return json({ error: "missing symbol" }, 400);
    const assetclass = (url.searchParams.get("assetclass") || "stocks").toLowerCase();
    const target = `https://api.nasdaq.com/api/quote/${encodeURIComponent(symbol)}` +
        `/option-chain?assetclass=${encodeURIComponent(assetclass)}&limit=10000&fromdate=all`;
    logProxy("NASDAQ", `${url.pathname}?symbol=${symbol}`, target);
    const res = await fetch(target, {
        headers: { "User-Agent": UA, Accept: "application/json", "Accept-Language": "en-US,en;q=0.9" },
    });
    return new Response(await res.text(), {
        status: res.status,
        headers: { "Content-Type": "application/json" },
    });
}

interface TickerSuggestion {
    symbol: string;
    name?: string;
    exchange?: string;
    source: string;
    hasOptions: boolean;
}

const SEARCH_LIMIT = 24;
const CBOE_SYMBOL_BOOK_URL = "https://cdn.cboe.com/api/global/delayed_quotes/symbol_book/symbol-book.json";
const CBOE_SYMBOL_BOOK_TTL_MS = 6 * 60 * 60 * 1000;
let cboeSymbolBook: { fetchedAt: number; rows: Array<{ name?: string; company_name?: string }> } | null = null;

const CBOE_INDEX_SUGGESTIONS: TickerSuggestion[] = [
    { symbol: "SPX", name: "S&P 500 Index options (CBOE _SPX)", exchange: "CBOE", source: "CBOE", hasOptions: true },
    { symbol: "XSP", name: "Mini-SPX Index options (CBOE _XSP)", exchange: "CBOE", source: "CBOE", hasOptions: true },
    { symbol: "VIX", name: "Cboe Volatility Index options (CBOE _VIX)", exchange: "CBOE", source: "CBOE", hasOptions: true },
    { symbol: "NDX", name: "Nasdaq-100 Index options (CBOE _NDX)", exchange: "CBOE", source: "CBOE", hasOptions: true },
    { symbol: "RUT", name: "Russell 2000 Index options (CBOE _RUT)", exchange: "CBOE", source: "CBOE", hasOptions: true },
    { symbol: "DJX", name: "Dow Jones Industrial Average Index options (CBOE _DJX)", exchange: "CBOE", source: "CBOE", hasOptions: true },
    { symbol: "OEX", name: "S&P 100 Index options (CBOE _OEX)", exchange: "CBOE", source: "CBOE", hasOptions: true },
    { symbol: "VXN", name: "Nasdaq-100 Volatility Index options (CBOE _VXN)", exchange: "CBOE", source: "CBOE", hasOptions: true },
];

function normalizeSuggestionSymbol(v: unknown): string {
    return String(v ?? "").trim().toUpperCase();
}
function isTickerLike(symbol: string): boolean {
    return /^\^?[A-Z][A-Z0-9.\-]{0,15}$/.test(symbol);
}
// Index symbols the app supports end-to-end (mirror of INDEX_SYMBOLS in
// src/greeks.ts; do NOT add VIX - futures-based pricing). Yahoo returns these
// caret-prefixed (^SPX); we surface them in the app's canonical bare form (SPX)
// and drop every other caret-prefixed index (^GSPC has no options, ^OEX has a
// near-empty chain, ^VIX/... are not verified/supported yet).
const SUPPORTED_INDEX_SYMBOLS = new Set(["SPX", "XSP", "NDX", "DJX", "RUT"]);
function canonicalYahooSuggestionSymbol(symbol: string): string {
    if (!symbol.startsWith("^")) return symbol;
    const bare = symbol.slice(1);
    return SUPPORTED_INDEX_SYMBOLS.has(bare) ? bare : "";
}
function rankSuggestion(query: string, symbol: string, name = ""): number | null {
    const q = query.toUpperCase().trim();
    const s = symbol.toUpperCase();
    const n = name.toUpperCase();
    if (!q) return 50;
    if (s === q) return 0;
    if (s.startsWith(q)) return 10 + Math.min(s.length, 20);
    if (n.startsWith(q)) return 35 + Math.min(s.length, 20);
    const si = s.indexOf(q);
    if (si >= 0) return 60 + si + Math.min(s.length, 20);
    const ni = n.indexOf(q);
    if (ni >= 0) return 90 + ni + Math.min(s.length, 20);
    return null;
}
function dedupeSuggestions(items: TickerSuggestion[]): TickerSuggestion[] {
    const seen = new Set<string>();
    const out: TickerSuggestion[] = [];
    for (const item of items) {
        const symbol = normalizeSuggestionSymbol(item.symbol);
        if (!symbol || seen.has(symbol) || !isTickerLike(symbol)) continue;
        seen.add(symbol);
        out.push({ ...item, symbol, hasOptions: item.hasOptions !== false });
        if (out.length >= SEARCH_LIMIT) break;
    }
    return out;
}

async function handleYahooSearch(q: string): Promise<TickerSuggestion[]> {
    const target = new URL("https://query1.finance.yahoo.com/v1/finance/search");
    target.searchParams.set("q", q);
    target.searchParams.set("quotesCount", String(SEARCH_LIMIT));
    target.searchParams.set("newsCount", "0");
    target.searchParams.set("enableFuzzyQuery", "true");
    logProxy("YAHOO", `/api/search?provider=yahoo&q=${q}`, target.toString());
    const res = await fetch(target.toString(), { headers: { "User-Agent": UA, Accept: "application/json" } });
    const data: any = await res.json();
    const rows: any[] = Array.isArray(data?.quotes) ? data.quotes : [];
    return dedupeSuggestions(rows
        .filter((r) => /^(EQUITY|ETF|INDEX)$/i.test(String(r.quoteType || r.typeDisp || "")))
        .map((r) => ({
            symbol: canonicalYahooSuggestionSymbol(normalizeSuggestionSymbol(r.symbol)),
            name: String(r.longname || r.shortname || r.name || ""),
            exchange: String(r.exchDisp || r.exchange || ""),
            source: "Yahoo",
            hasOptions: true,
        })));
}

async function handleNasdaqSearch(q: string): Promise<TickerSuggestion[]> {
    const target = `https://api.nasdaq.com/api/autocomplete/slookup/${SEARCH_LIMIT}?search=${encodeURIComponent(q)}`;
    logProxy("NASDAQ", `/api/search?provider=nasdaq&q=${q}`, target);
    const res = await fetch(target, {
        headers: { "User-Agent": UA, Accept: "application/json", "Accept-Language": "en-US,en;q=0.9" },
    });
    const data: any = await res.json();
    const rows: any[] = Array.isArray(data?.data) ? data.data : [];
    return dedupeSuggestions(rows
        .filter((r) => /^(STOCKS|ETF|INDEX)$/i.test(String(r.asset || "")))
        .map((r) => ({
            symbol: normalizeSuggestionSymbol(r.symbol),
            name: String(r.name || ""),
            exchange: String(r.exchange || ""),
            source: "NASDAQ",
            hasOptions: true,
        })));
}

async function loadCboeSymbolBook(): Promise<Array<{ name?: string; company_name?: string }>> {
    if (cboeSymbolBook && Date.now() - cboeSymbolBook.fetchedAt < CBOE_SYMBOL_BOOK_TTL_MS) {
        return cboeSymbolBook.rows;
    }
    logProxy("CBOE", "/api/search?provider=cboe", CBOE_SYMBOL_BOOK_URL);
    const res = await fetch(CBOE_SYMBOL_BOOK_URL, { headers: { "User-Agent": UA, Accept: "application/json" } });
    const data: any = await res.json();
    const rows = Array.isArray(data?.data) ? data.data : [];
    cboeSymbolBook = { fetchedAt: Date.now(), rows };
    return rows;
}
async function handleCboeSearch(q: string): Promise<TickerSuggestion[]> {
    const qNorm = q.toUpperCase().trim();
    const builtIns = CBOE_INDEX_SUGGESTIONS
        .map((s) => ({ s, rank: rankSuggestion(qNorm, s.symbol, s.name || "") }))
        .filter((x): x is { s: TickerSuggestion; rank: number } => x.rank != null);
    const rows = await loadCboeSymbolBook();
    const book = rows
        .map((r) => {
            const symbol = normalizeSuggestionSymbol(r.name);
            const name = String(r.company_name || "");
            const rank = rankSuggestion(qNorm, symbol, name);
            return { s: { symbol, name, exchange: "CBOE", source: "CBOE", hasOptions: true } as TickerSuggestion, rank };
        })
        .filter((x): x is { s: TickerSuggestion; rank: number } => x.rank != null && !x.s.symbol.startsWith("^") && isTickerLike(x.s.symbol));
    return dedupeSuggestions([...builtIns, ...book]
        .sort((a, b) => a.rank - b.rank || a.s.symbol.localeCompare(b.s.symbol))
        .map((x) => x.s));
}

async function handleSearch(url: URL): Promise<Response> {
    const provider = (url.searchParams.get("provider") || "").toLowerCase();
    const q = (url.searchParams.get("q") || "").trim();
    if (!q) return json({ suggestions: [] });
    if (provider === "yahoo") return json({ suggestions: await handleYahooSearch(q) });
    if (provider === "nasdaq") return json({ suggestions: await handleNasdaqSearch(q) });
    if (provider === "cboe") return json({ suggestions: await handleCboeSearch(q) });
    return json({ error: "unsupported search provider" }, 400);
}

/** GET /api/options?symbol=AAPL[&date=YYYY-MM-DD] -> Yahoo optionChain JSON. */
async function handleOptions(url: URL): Promise<Response> {
    const symbol = (url.searchParams.get("symbol") || "").toUpperCase().trim();
    if (!symbol) return json({ error: "missing symbol" }, 400);

    const s = await getSession();
    const y = new URL(`https://query1.finance.yahoo.com/v7/finance/options/${encodeURIComponent(symbol)}`);
    y.searchParams.set("crumb", s.crumb);
    const date = url.searchParams.get("date"); // optional: unix seconds OR YYYY-MM-DD
    if (date) {
        const ts = /^\d+$/.test(date) ? date : String(Math.floor(new Date(date + "T00:00:00Z").getTime() / 1000));
        y.searchParams.set("date", ts);
    }

    logProxy("YAHOO", `${url.pathname}?symbol=${symbol}${date ? `&date=${date}` : ""}`, y.toString());
    const res = await fetch(y.toString(), {
        headers: { "User-Agent": UA, Cookie: s.cookies, Accept: "application/json" },
    });
    // If the crumb expired mid-flight, refresh once and retry.
    if (res.status === 401) {
        session = null;
        const s2 = await getSession();
        y.searchParams.set("crumb", s2.crumb);
        const retry = await fetch(y.toString(), {
            headers: { "User-Agent": UA, Cookie: s2.cookies, Accept: "application/json" },
        });
        return new Response(await retry.text(), { status: retry.status, headers: { "Content-Type": "application/json" } });
    }
    return new Response(await res.text(), { status: res.status, headers: { "Content-Type": "application/json" } });
}

// ─── TradingView live mode (scripts/tv/live.ts) ──────────────────────────────────────────────────────────────────────
const tvDecision = engineDecision(process.env);
// started only once the server listens (below): a taken port must not leave a websocket behind
const tvEngine = tvDecision.start ? new TvLiveEngine() : null;
const hybrid = tvDecision.start ? new HybridEngine() : null;
const tvCharts = tvDecision.start ? new TvCharts({ known: (t) => hybrid?.underlyingOf(t) ?? null }) : null;
// CME's free daily open interest per option product (scripts/tv/cme-oi.ts), the cross-check of the futures chains
const cmeOi = tvDecision.start ? new CmeOiService() : null;
const shutdown = () => {
    tvEngine?.stop();
    hybrid?.stop();
    tvCharts?.stop();
    process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

// ─── Server ──────────────────────────────────────────────────────────────────
const server = Bun.serve({
    port: PORT,
    hostname: HOST,
    async fetch(req, srv) {
        // a live stream stays open: no idle timeout for it (keepalive comments every 15 s)
        const live = new URL(req.url).pathname;
        if (live === "/api/futures/live" || live === "/api/tv/live") srv.timeout(req, 0);
        if (!isAllowedHost(req.headers.get("host"), !ALLOWED_LOCAL_HOSTS.includes(HOST)) || isForeignPageRequest(req.headers)) {
            return new Response(JSON.stringify({ error: "host or site not allowed" }), { status: 403, headers: { "Content-Type": "application/json" } });
        }
        // CORS allowlist (scripts/proxy-cors.ts): the local app and the published site only, any other page gets 403; an
        // allowed page asking for private network access (Chrome's preflight from the published site) gets it
        const cors = corsFor(req.headers.get("origin"), asksPrivateNetwork(req.headers));
        if (!cors.allow) return new Response(JSON.stringify({ error: "origin not allowed" }), { status: 403, headers: { "Content-Type": "application/json" } });
        const res = await route(req);
        for (const [k, v] of Object.entries(cors.headers)) res.headers.set(k, v);
        return res;
    },
});

/** The proxy's endpoints (CORS headers are added by the server's fetch above). */
async function route(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (req.method === "OPTIONS") return new Response(null, { status: 204 });
    if (url.pathname === "/api/options") {
        try { return await handleOptions(url); }
        catch (e) { return json({ error: String(e) }, 502); }
    }
    if (url.pathname === "/api/cboe") {
        try { return await handleCboe(url); }
        catch (e) { return json({ error: String(e) }, 502); }
    }
    if (url.pathname === "/api/chart") {
        try { return await handleChart(url); }
        catch (e) { return json({ error: String(e) }, 502); }
    }
    if (url.pathname === "/api/nasdaq") {
        try { return await handleNasdaq(url); }
        catch (e) { return json({ error: String(e) }, 502); }
    }
    if (url.pathname === "/api/futures/status") return json(tvEngine ? tvEngine.statusJson() : { engine: false, state: "off", message: "TradingView live mode off (GEX_TV=0)" });
    if (url.pathname === "/api/futures/cme-oi") return json(cmeOi?.get() ?? { day: null, file: null, products: {} });
    if (url.pathname === "/api/futures/focus") {
        // the page shows this root with these expirations: they join the TradingView websocket first (scripts/tv/live.ts)
        if (!tvEngine) return json({ error: "TradingView live mode off (GEX_TV=0)" }, 404);
        const exps = (url.searchParams.get("exps") || "").split(",").filter((e) => /^\d{4}-\d{2}-\d{2}$/.test(e)).slice(0, 100);
        const ok = tvEngine.focus(url.searchParams.get("root") || "", url.searchParams.has("exps") ? exps : undefined);
        return json({ ok }, ok ? 200 : 404);
    }
    if (url.pathname === "/api/futures/live") {
        cmeOi?.get(); // a futures ticker is open: fetch the newest CME file if it is missing
        if (!tvEngine) return json({ error: "TradingView live mode off (GEX_TV=0)" }, 404);
        return tvEngine.response(url.searchParams.get("root") || "");
    }
    if (url.pathname.startsWith("/api/futures/")) return futuresFileResponse(url.pathname);
    if (url.pathname === "/api/tv/status") return json(hybrid ? hybrid.statusJson() : { hybrid: false });
    if (url.pathname === "/api/tv/live") {
        if (!hybrid) return json({ error: "TradingView live mode off (GEX_TV=0)" }, 404);
        return hybrid.response(url.searchParams.get("symbol") || "");
    }
    if (url.pathname === "/api/tv/chart") {
        if (!tvCharts) return json({ error: "TradingView live mode off (GEX_TV=0)" }, 404);
        const symbol = url.searchParams.get("symbol") || "";
        try {
            return json(await tvCharts.file(symbol, url.searchParams.get("range") || "1y"));
        } catch (e) {
            return json({ error: (e as Error).message }, 503);
        }
    }
    if (url.pathname === "/api/search") {
        try { return await handleSearch(url); }
        catch (e) { return json({ error: String(e) }, 502); }
    }
    if (url.pathname === "/" || url.pathname === "/health") {
        return json({ ok: true, service: "gex-proxy", endpoints: ["/api/options?symbol=AAPL", "/api/cboe?symbol=AAPL", "/api/chart?symbol=SPY&range=6mo&interval=1d", "/api/nasdaq?symbol=AAPL", "/api/search?provider=yahoo&q=apple", "/api/search?provider=nasdaq&q=tesla", "/api/search?provider=cboe&q=spx", "/api/futures/status", "/api/futures/live?root=ES", "/api/futures/focus?root=ES&exps=2026-10-27", "/api/futures/ES.json", "/api/tv/live?symbol=SPY", "/api/tv/status", "/api/tv/chart?symbol=SPY&range=1y", "/api/futures/cme-oi"], tradingviewLive: tvDecision.start });
    }
    return json({ error: "not found" }, 404);
}

console.log(`\n🚀 GEX proxy running at http://localhost:${PORT} (listening on ${server.hostname}:${server.port}${HOST === DEFAULT_PROXY_HOST ? ", loopback only" : ""})`);
console.log(`   Yahoo  | http://localhost:${PORT}/api/options?symbol=AAPL`);
console.log(`   CBOE   | http://localhost:${PORT}/api/cboe?symbol=AAPL   (indices: _SPX, _VIX)`);
console.log(`   CHART  | http://localhost:${PORT}/api/chart?symbol=SPY&range=6mo&interval=1d   (indices: ^SPX)`);
console.log(`   NASDAQ | http://localhost:${PORT}/api/nasdaq?symbol=AAPL`);
console.log(`   SEARCH | http://localhost:${PORT}/api/search?provider=yahoo&q=apple`);
console.log(`   LIVE TV| http://localhost:${PORT}/api/futures/live?root=ES   (status: /api/futures/status)`);
console.log(tvDecision.start ? "   TV     | TradingView live mode starting (ES NQ YM RTY, output below)" : `   ${tvDecision.note}`);
console.log(`   (relay logs below: "$proxy | $localPath -> $remoteUrl")\n`);
tvEngine?.start();
void cmeOi?.refresh();
