/// <reference lib="esnext" />
import type { Language } from './i18n';
import type { SourceOverride } from './proxy-discovery';

// ============================================================================
// DOMAIN TYPES
// ============================================================================

/** Source of greeks stored on a quote. `black-scholes` is a model estimate.
 *  `black-76` is the futures-priced model estimate for VIX/VXN (Phase 2 of
 *  agentic-workspace docs/repos/gex/spec-vix-futures.md, opt-in via
 *  settings.vixFuturesPricing). Legacy static files may still carry
 *  `marketdata` / `dolthub` tags. */
export type GreeksSource = 'cboe' | 'black-scholes' | 'black-76' | 'marketdata' | 'dolthub' | 'tradingview' | null;

/** Top-level greeks enrichment summary written by scripts/options-data.ts. */
export interface GreeksSummary {
    enabled?: boolean;
    primarySource?: string | null;
    fallbackSource?: string | null;
    riskFreeRate?: number | null;
    dividendYield?: number | null;
    total?: number;
    cboeMatched?: number;
    computed?: number;
    missing?: number;
    cboeContracts?: number;
}

/** A single normalized option contract quote (provider-agnostic shape). */
/** How repairImpliedVols (src/gex.ts) replaced a failed-solve IV, see OptionQuote.ivRepair. */
export type IvRepair = 'smile' | 'otherSide' | 'gamma';

export interface OptionQuote {
    /** OCC-style option symbol, e.g. "AAPL260717C00110000". */
    symbol: string;
    /** ISO expiration date "YYYY-MM-DD". */
    expiration: string;
    /** Contract side. */
    side: 'call' | 'put';
    /** Strike price in dollars. */
    strike: number;
    bid: number | null;
    ask: number | null;
    /** Convenience mid = (bid+ask)/2 when both present. */
    mid: number | null;
    last: number | null;
    volume: number | null;
    openInterest: number | null;
    /**
     * TradingView futures files and live mode only: the day ("YYYY-MM-DD") of the open interest value. TradingView keeps
     * each contract's OI of the last day it changed; an older day than the newest of the chain sets `oiStale`
     * (src/oi-dates.ts), which only means "unchanged since": those values equal the CME Daily Bulletin (G10, checked
     * 2026-10-26), the Desk shows the day in the tooltip of the OI cell.
     */
    oiDate?: string | null;
    /** `oiDate` is older than the newest OI day of the loaded chain (markStaleOi): unchanged since then, not wrong. */
    oiStale?: boolean;
    /** Implied volatility as a decimal (0.25 = 25%), when provided. */
    iv: number | null;
    /**
     * Set only on the copies src/gex.ts repairImpliedVols makes for the levels (never on loaded data): how a failed-solve
     * provider IV (below 5%) was replaced - `smile` interpolated between valid IVs of the same side, `otherSide` the valid
     * IV of the other side at the same strike, `gamma` the IV whose Black-Scholes gamma equals the provider gamma.
     */
    ivRepair?: IvRepair;
    delta: number | null;
    gamma: number | null;
    theta: number | null;
    vega: number | null;
    /** Rho: sensitivity to interest rates (per 1pp rate change). */
    rho?: number | null;
    /** Lambda (Ω): leverage = delta * spot / option price. */
    lambda?: number | null;
    /** 2nd-order: dDelta/dVol (or dVega/dSpot). */
    vanna?: number | null;
    /** 2nd-order: dVega/dVol (volga). */
    vomma?: number | null;
    /** 2nd-order: dDelta/dTime (delta decay). */
    charm?: number | null;
    /** 3rd-order: dGamma/dSpot. */
    speed?: number | null;
    /** 3rd-order: dGamma/dVol. */
    zomma?: number | null;
    /** 3rd-order: dGamma/dTime. */
    color?: number | null;
    /** Where greeks came from, if known (cboe / black-scholes / …). */
    greeksSource?: GreeksSource;
    /** Why greeks are still missing after enrichment, if known. */
    greeksMissingReason?: string | null;
    /**
     * Per-expiration futures/forward price used to price this quote under
     * Black-76 (VIX/VXN only, when settings.vixFuturesPricing is on). Client
     * computed, never written by scripts/options-data.ts or persisted to
     * api/options/*.json. Null/absent for every non-futures-priced quote.
     */
    forward?: number | null;
}

/** Lightweight chain metadata (expirations + spot) — the cheap first fetch. */
export interface ChainMeta {
    symbol: string;
    /** Spot price of the underlying, when the provider supplies it (else null). */
    underlyingPrice: number | null;
    /** Sorted unique list of ISO expirations available. */
    expirations: string[];
    /** Optional greeks enrichment summary for static-cache files. */
    greeks?: GreeksSummary;
    /** When a cache file was written (its `updated`, ISO with the market offset); absent for live providers (GEX-H4). */
    updated?: string | null;
    /** Trading day the cached data belongs to (the file's `date`, market time); absent for live providers. */
    dataDate?: string | null;
    /** How many expirations of the source were already expired and left out of `expirations` (loadMeta, GEX-H4). */
    expiredDropped?: number;
    /** Lazy providers: when loadMeta fetched this meta (ms since the epoch); cached expirations of another fetch are stale (GEX-H6). */
    fetchedAt?: number;
    /** TradingView over the published file (live-merge.ts): when the file was written; `updated` is the stream's time then. */
    fileUpdated?: string | null;
}

/** Full chain result for a symbol (used internally by BULK providers). */
export interface ChainResult extends ChainMeta {
    /** All contracts across all expirations. */
    quotes: OptionQuote[];
    /** The two chains a merged one was made of (live-merge.ts); such a chain is never stored. */
    parts?: { file: ChainResult; live: ChainResult };
}

/** Runtime context handed to a provider so it can honor user settings. */
export interface ProviderContext {
    /** Base URL of a request-handling proxy (Yahoo/worker), e.g. localhost:8787. */
    proxyBase: string;
    /** Optional/required API token or key (provider-specific). */
    token: string;
    /** Optional/required API secret, for providers needing a KEY + SECRET pair
     *  (e.g. Alpaca: APCA-API-KEY-ID + APCA-API-SECRET-KEY). Stored locally. */
    secret: string;
    /** Abort signal so any in-flight request can be cancelled by the user. */
    signal?: AbortSignal;
}

/** How much setup a provider needs before it can serve the requested symbol. */
export type SetupKind = 'none' | 'key' | 'proxy';

/**
 * How a provider delivers data:
 *  - 'bulk': one request returns the entire chain (cached; per-expiration views
 *            are filtered from cache -> no extra requests).
 *  - 'lazy': list expirations first, then fetch each expiration on demand
 *            (required by APIs whose chain endpoint needs an expiration param).
 */
export type ProviderMode = 'bulk' | 'lazy';

/** Pluggable data source contract. Add new sources by implementing this. */
export interface DataProvider {
    id: string;
    /** Short label shown in the top-bar dropdown. */
    label: string;
    /** One-line human description shown in Settings / onboarding. */
    description: string;
    /** Delivery strategy (see ProviderMode). */
    mode: ProviderMode;
    /** Setup requirement classification (drives badges & onboarding). */
    setup: SetupKind;
    /** Whether this provider accepts an API key/token. */
    supportsToken: boolean;
    /**
     * Whether this provider ALSO needs a secret (KEY + SECRET pair), e.g. Alpaca
     * (APCA-API-KEY-ID + APCA-API-SECRET-KEY). Both are stored in localStorage,
     * exactly like the single token — no server needed for a personal static app.
     */
    supportsSecret?: boolean;
    /** Placeholder label for the key field (defaults to "key"). */
    keyLabel?: string;
    /** Placeholder label for the secret field (when supportsSecret). */
    secretLabel?: string;
    /** Whether this provider needs a request-handling proxy base URL (Yahoo). */
    needsProxyBase?: boolean;
    /** URL where the user can obtain a free key (for the onboarding link). */
    keyUrl?: string;
    /** Symbol that works with NO key (demo), if any (e.g. AAPL / IBM). */
    demoSymbol?: string;
    /** Extra human hint for the onboarding card (e.g. "no funded account"). */
    keyHint?: string;
    /** True if, given settings, this provider needs a key to serve `symbol`. */
    needsKeyFor: (symbol: string, ctx: ProviderContext) => boolean;

    // -- BULK providers implement this (returns the whole chain in one shot) --
    fetchAll?: (symbol: string, ctx: ProviderContext) => Promise<ChainResult>;

    // -- LAZY providers implement these two --------------------------------
    fetchMeta?: (symbol: string, ctx: ProviderContext) => Promise<ChainMeta>;
    fetchExpiration?: (symbol: string, expiration: string, ctx: ProviderContext) => Promise<OptionQuote[]>;

    /** Optional: list of tickers this provider can serve (Static cache uses it). */
    listTickers?: (ctx: ProviderContext) => Promise<string[]>;

    /**
     * Optional provider-native ticker suggestions / symbol search.
     * Providers that expose their own search endpoint (Yahoo/NASDAQ/CBOE proxy,
     * DoltHub SQL) implement this. Providers without one fall back to the local
     * api/options/index.json manifest, including tickers known to have no options.
     */
    suggestTickers?: (query: string, ctx: ProviderContext) => Promise<TickerSuggestion[]>;
}

/** A normalized ticker search suggestion shown under the ticker input. */
export interface TickerSuggestion {
    /** Display/submission symbol. For CBOE indices the user-facing symbol is SPX; the provider maps it to _SPX internally. */
    symbol: string;
    /** Optional company / index / instrument name for full-text search context. */
    name?: string;
    /** Optional exchange label (NASDAQ, NYSE, CBOE, etc.). */
    exchange?: string;
    /** Human label for the source of this suggestion (Provider / Local index). */
    source: string;
    /** False only when api/options/index.json explicitly says the ticker exists but has no listed options. */
    hasOptions: boolean;
}

// ============================================================================
// SETTINGS TYPES (store + defaults live in settings-store.ts)
// ============================================================================

export type ThemeMode = 'light' | 'dark' | 'system';

/**
 * Shared color palettes across daggerok apps (fundamentals + gex).
 * Each product keeps its native default; the other palette is selectable so a
 * future merge ships with both UIs already consistent.
 *  - gex          → Indigo Desk    (indigo accents, slate-900 dark surface)  [default here]
 *  - fundamentals → Emerald Ledger (emerald accents, slate-950 dark surface)
 */
export type ColorThemeId = 'fundamentals' | 'gex';

export interface SideColumnSettings {
    openInterest: boolean;
    volume: boolean;
    iv: boolean;
    delta: boolean;
    gamma: boolean;
    theta: boolean;
    vega: boolean;
    rho: boolean;
    // higher-order greeks
    lambda: boolean;
    vanna: boolean;
    vomma: boolean;
    charm: boolean;
    speed: boolean;
    zomma: boolean;
    color: boolean;
}

export interface DeskColumnSettings {
    calls: SideColumnSettings;
    puts: SideColumnSettings;
}

export interface Settings {
    /**
     * Data source (owner, 2026-10-25): 'auto' (default) finds the local proxy by itself (src/proxy-discovery.ts);
     * 'static' = always the cache, or one fixed live provider. Set only in the advanced settings. Replaces the old
     * `providerId` menu; a saved `providerId` is dropped on load.
     */
    source: SourceOverride;
    /**
     * "Auto" (Proxy auto-discovery), the one proxy control (owner 2026-10-26): ON looks for the local proxy at once, every
     * 30 s and on tab focus and uses it while it answers; OFF never contacts it (the cache only). On the published site ON
     * is also the consent to contact this computer. Default when nothing is saved: ON on a page served from this machine,
     * OFF elsewhere. Replaces the removed `localProxyOptIn` ("Use my local proxy"): a saved true starts Auto ON.
     */
    proxyAutoPoll: boolean;
    language: Language;
    theme: ThemeMode;
    /** Shared product color palette (Emerald Ledger / Indigo Desk). */
    colorTheme: ColorThemeId;
    /** Base URL of the request-handling proxy (Yahoo/worker). */
    proxyBase: string;
    /** Per-provider API keys, so switching providers keeps each key. */
    tokens: Record<string, string>;
    /** Per-provider API secrets (for KEY+SECRET providers like Alpaca). */
    secrets: Record<string, string>;
    /** Column groups shown in the options desk. Greeks are enabled by default. */
    deskColumns: DeskColumnSettings;
    lastTicker: string;
    /**
     * Opt-in to Black-76 futures-priced greeks/IV for VIX/VXN (see
     * src/vix-pricing.ts and agentic-workspace docs/repos/gex/spec-vix-futures.md).
     * PHASE 1: this field is persisted and toggleable but nothing reads it
     * yet — wiring it into the live enrichment path is Phase 2. Defaults to
     * OFF: a new, not-yet-fully-wired feature must not change behavior for
     * existing users until it is actually wired up.
     */
    vixFuturesPricing: boolean;

    // -- Persisted UI-state (cross-reload restore; see main.tsx's boot/
    // restore effect and settings-store.ts's loadSettings) ------------------
    /**
     * Active content tab below TopBar (components/TabSwitcher.tsx's
     * `AppTab`). Duplicated here as a literal union instead of importing
     * `AppTab` to avoid a circular import with that component module; keep
     * the two in sync by hand. Defaults to 'desk', matching the original
     * (pre-persistence) behavior of every page load starting on Desk.
     */
    activeTab: 'desk' | 'board' | 'gex' | 'chart';
    /**
     * Persisted shared Desk/GEX expiration-chip selection (main.tsx's
     * `selectedExps`). Restored on boot but always intersected against the
     * freshly re-fetched expirations for the restored ticker — a stale
     * selection may name expirations that no longer exist — so this is
     * read-through-sanitized at load time (non-string entries dropped) but
     * NOT data-validated here; main.tsx does the data-dependent part.
     */
    selectedExps: string[];
    /**
     * Persisted GEX tab metric toggle (views/GexView.tsx's `GexMetric[]`).
     * Duplicated as a literal union here for the same circular-import reason
     * as `activeTab` above — keep in sync with GexView.tsx's `GEX_METRICS`.
     * Unrelated to per-metric chart COLORS, which persist separately via
     * gex-colors.ts's `gex.metricColors.v1` key.
     */
    gexMetrics: ('netGex' | 'absoluteGamma' | 'callOi' | 'putOi' | 'callVolume' | 'putVolume' | 'pcRatioOi' | 'pcRatioVolume')[];
}

// ============================================================================
// GEX / CHART TYPES (see agentic-workspace docs/repos/gex/spec-gex-app.md section 5)
// ============================================================================

/** Aggregated gamma exposure at a single strike (output of computeGexProfile). */
export interface GexPoint {
    strike: number;
    callGex: number;
    /** Negative number (puts contribute negative gamma exposure). */
    putGex: number;
    /** callGex + putGex. */
    netGex: number;
    /**
     * Absolute Gamma (AG): |callGex| + |putGex|, equivalently callGex -
     * putGex since putGex is already <= 0. Total dollar-gamma "mass" at this
     * strike regardless of direction - no cancellation between calls and
     * puts, unlike netGex. "SpotGamma adds the absolute value of put gamma
     * to the absolute value of call gamma" - SpotGamma support docs,
     * "Absolute Gamma" (support.spotgamma.com). By construction absGamma >=
     * |netGex| at every point (equality only when one side is zero).
     */
    absGamma: number;
    callOi: number;
    putOi: number;
    callVolume: number;
    putVolume: number;
}

/** The Zero GEX band: the two strikes between which the per-strike Net GEX changes sign (src/gex.ts findZeroGex). */
export interface ZeroGexZone {
    /** lower strike of the band */
    low: number;
    /** upper strike of the band */
    high: number;
}

/** One Sigma level: `n` steps (1, 2, 3) on `side` (1 above spot, -1 below), its exact `price` and the strike it snaps to. */
export interface SigmaLevel {
    n: 1 | 2 | 3;
    side: 1 | -1;
    price: number;
    strike: number;
}

/** What the statistical mode was computed from. */
export interface SigmaStatBasis {
    /** the expiration whose ATM IV and time are used: the nearest of the given quotes that is not expired and has an IV */
    expiration: string;
    /** ATM IV at spot of that expiration (atmImpliedVol), as a decimal */
    iv: number;
    /** days (fractional) to that expiration's 16:00 New York settlement as greeks.ts counts them (yearsToExpiration * 365, 15 minutes minimum) */
    days: number;
    /** 1 sigma in price: spot * iv * sqrt(days / 365) */
    move: number;
}

export interface SigmaLevels {
    /** % mode: the strikes nearest to spot * (1 +/- 1%, 2%, 3%) */
    pct: SigmaLevel[];
    /** statistical mode: the strikes nearest to spot +/- 1, 2, 3 * move; null when no expiration has an ATM IV */
    stat: SigmaLevel[] | null;
    statBasis: SigmaStatBasis | null;
}

/** Shares (0..1) of the open interest within PLACEHOLDER_IV_WINDOW_PCT of spot whose provider IV is a failed solve (src/greeks.ts isPlaceholderIv). */
export interface PlaceholderIvShare {
    /** Gamma computed from the IV of the neighbours. */
    estimated: number;
    /** No gamma: nothing in the expiration can replace the IV, so these contracts are left out of every GEX sum. */
    missing: number;
}

/** Key levels derived from a chain slice (output of computeGexLevels). */
export interface GexLevels {
    spot: number;
    /**
     * The per-strike profile every level here was computed from (the same reference price: the forward for VIX / VXN),
     * so the GEX tab draws exactly these bars instead of computing a second profile with the true spot (review GEX-M3).
     */
    profile: GexPoint[];
    /**
     * The Gamma Flip shown in the app (GEX-M2, 2026-10-25): the only zero crossing of the hypothetical-spot sweep
     * (src/gex.ts gammaFlipSweepCrossings) when there is one, the one nearest to spot when there are more, null when the
     * sweep never changes sign. Until 2026-10-25 it was picked by the sign of the total net GEX, which hid a lone
     * crossing of the other direction (SPX and SPY showed no flip). See nearestGammaFlip.
     */
    gammaFlip: number | null;
    /**
     * Last negative -> positive netGex transition (ascending by strike).
     * Null if the profile never crosses in that direction. A follow-up UI
     * change will show this as "Gamma Flip +" alongside gammaFlipNeg when
     * both are non-null.
     */
    gammaFlipPos: number | null;
    /**
     * Last positive -> negative netGex transition (ascending by strike).
     * Null if the profile never crosses in that direction. A follow-up UI
     * change will show this as "Gamma Flip -" alongside gammaFlipPos when
     * both are non-null.
     */
    gammaFlipNeg: number | null;
    /**
     * Share (0..1) of the provider |GEX| within GAMMA_FLIP_COVERAGE_WINDOW_PCT of spot that comes from quotes with a valid
     * or repaired IV, i.e. how much of the real gamma near spot the Gamma Flip sweep can see. Null when nothing near spot
     * carries a provider gamma (nothing to compare).
     */
    gammaFlipIvCoverage: number | null;
    /**
     * Why `gammaFlip` is null: `ivCoverage` = the sweep ran but that share is below GAMMA_FLIP_MIN_IV_COVERAGE;
     * `futuresPriced` = no sweep for a futures-priced symbol (VIX, VXN, review GEX-H5).
     */
    gammaFlipUnavailable: 'ivCoverage' | 'futuresPriced' | null;
    /**
     * How much of the open interest near spot has a failed-solve IV of the source (review G-1, src/gex.ts placeholderIvShare).
     * Null when nothing near spot has an open interest.
     */
    placeholderIv: PlaceholderIvShare | null;
    maxNetGex: number | null;
    minNetGex: number | null;
    /** "Net GEX+" - null if none qualifies. */
    netGexPlus: number | null;
    /** "Net GEX-" - null if none qualifies. */
    netGexMinus: number | null;
    /**
     * "75% Sum Net GEX+": the strike, going from spot to the right, where the
     * running sum of positive netGex (strikes >= spot) first reaches
     * SUM_NET_GEX_SHARE of that side's total. Null when there is no positive
     * netGex at or above spot. Original, unsourced heuristic.
     */
    sumNetGexPlus: number | null;
    /**
     * "75% Sum Net GEX-": the mirror image, going from spot to the left over
     * negative netGex (strikes <= spot, magnitudes summed). Null when there
     * is no negative netGex at or below spot.
     */
    sumNetGexMinus: number | null;
    maxPain: number | null;
    /** "Max AG": the strike with the largest absolute gamma exposure (src/gex.ts findMaxAbsGamma). Its chip and its chart line only while the AG metric is on, its row of the Levels table always. */
    maxAbsGamma: number | null;
    /**
     * The monthly OPEX days of the loaded daily candles (src/opex.ts opexInfo): the low and the high of the last complete one,
     * the older lows not traded below yet, the next OPEX day and the sweep counts of the candles. Read from the candles, not
     * from the chain: computeGexLevels sets null, useGexLevels fills it once the candles are loaded (src/use-ohlc.ts). null
     * without candles, without a complete OPEX day in them, and for VIX, VXN and futures (src/opex.ts opexSupported).
     */
    opex: OpexInfo | null;
    /**
     * "Zero GEX" (src/gex.ts findZeroGex): the owner's own method, NOT the Gamma Flip and not a published standard. From the
     * Max Net GEX strike walking down (positive total) or the Min Net GEX strike walking up (negative total), the first strike
     * whose netGex has the other sign. Drawn as a line here, or as the band `zeroGexZone`. Null when there is no sign change.
     */
    zeroGex: number | null;
    /** The Zero GEX band: from the last strike of the starting sign to the first strike of the other sign. Null with zeroGex. */
    zeroGexZone: ZeroGexZone | null;
    /** Sigma levels in both modes (src/gex.ts computeSigmaLevels): original heuristics, off by default in the UI. Null without strikes. */
    sigma: SigmaLevels | null;
    pcRatioOi: number | null;
    pcRatioVolume: number | null;
    totalNetGex: number;
}

/** A later session that traded beyond an OPEX day's low (or high): its day and how many sessions after the OPEX day. */
export interface OpexHit {
    day: string;
    sessions: number;
}

/** One monthly OPEX trading day of the candles (the 3rd Friday, or the Thursday before it when that Friday is a holiday). */
export interface OpexDay {
    /** `YYYY-MM-DD` */
    day: string;
    /** index of its bar in the candles it was read from (the Chart's logical index) */
    index: number;
    low: number;
    high: number;
    /** close against the previous close in percent; null without a bar before it */
    changePct: number | null;
    /** closed below the previous close */
    red: boolean;
    /** the first later session with a lower low; null = not traded below yet */
    sweptLow: OpexHit | null;
    /** the first later session with a higher high; null = not traded above yet */
    takenHigh: OpexHit | null;
    /** sessions after it up to the last candle */
    sessionsSince: number;
}

/** "a of k" counts of OPEX days and the same share over all other days of the candles (the base), in percent. */
export interface OpexRate {
    /** traded beyond within 1 session: a of k (k = days with at least 1 session after them) */
    a1: number;
    k1: number;
    /** within 5 sessions: a of k (k = days with at least 5 sessions after them) */
    a5: number;
    k5: number;
    /** the base: the share of all other days traded beyond within 1 and 5 sessions, in percent; null without such days */
    p1: number | null;
    p5: number | null;
}

export interface OpexStats {
    /** complete daily candles the counts were read from */
    bars: number;
    /** only red days counted (close below the previous close), on both sides: the last OPEX day was red */
    redOnly: boolean;
    low: OpexRate;
    high: OpexRate;
}

/** The next monthly OPEX after the last complete candle. */
export interface NextOpex {
    day: string;
    /** trading sessions from the last candle up to it (0 = the last candle is that day, before its close) */
    sessions: number;
    /** March, June, September or December */
    quarterly: boolean;
}

/** The OPEX facts carried with the levels (GexLevels.opex, src/opex.ts opexInfo). */
export interface OpexInfo {
    /** the last complete OPEX day: its low and high are the levels */
    last: OpexDay;
    /** every complete OPEX day of the candles, oldest first (the Chart's verticals and the OPEX low and high segments) */
    days: OpexDay[];
    next: NextOpex;
    stats: OpexStats;
    /** SPX, NDX, RUT: the monthly options settle at the open of the OPEX day (AM settlement) */
    amSettled: boolean;
}

/** A single OHLC candle (for the chart tab / providers/chart.ts). */
export interface OhlcBar {
    /** Unix seconds (UTC midnight for daily bars). */
    time: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number | null;
}
