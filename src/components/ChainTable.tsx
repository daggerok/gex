/// <reference lib="esnext" />
import * as React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChainSection } from '../chain-sections';
import { centerRowInScroll, scrollRowToMiddle } from '../center-row';
import { BOARD_COLUMNS, boardPeakMarks, nearestStrikeTo, type BoardColumn, type StrikePeakMarks } from '../gex';
import { DESK_HELP_KEYS } from '../help-texts';
import { HelpButton } from './HelpButton';
import { ScrollMarks } from './ScrollMarks';
import { Tip } from './Tip';
import { useI18n } from '../i18n';
import { useLevelPrefs } from '../level-prefs';
import { DEFAULT_GEX_METRICS, netGexView, useMetricColors, type GexMetric } from '../metric-prefs';
import type { ScrollMarkRow } from '../scroll-marks';
import { DEFAULT_COLOR_THEME } from '../settings-store';
import { accentOf } from '../theme';
import type { ColorThemeId, DeskColumnSettings, OptionQuote, SideColumnSettings } from '../types';
import { fmt, fmtGreek, fmtInt, fmtPct, fmtSignedCompact } from '../utils';
import { BOARD_COLUMN_LABEL_KEY, boardColumns } from '../views/BoardView';
import { watchScrollFade } from '../scroll-fade';

// ============================================================================
// OPTION CHAIN TABLE
// ============================================================================

/**
 * Max number of leading rows that get a staggered animation delay. Keeping this
 * small means the effect is visible on load but never turns a multi-thousand-row
 * chain into a long "flickering" cascade.
 */
export const STAGGER_ROWS = 15;

/** Every toggleable side column of Settings → Desk columns plus the always-shown price columns (was a hand list that missed lambda..color). */
export type DeskColumnKey = keyof SideColumnSettings | 'bid' | 'mid' | 'ask';
export interface DeskColumnDef {
    key: DeskColumnKey;
    label: string;
    headerLabel?: string;
    /** what the column holds: the header's tooltip after the name and the Guide's reference (components/Guide.tsx) */
    description: string;
    className?: string;
    render: (q?: OptionQuote) => string;
    /** a class for one cell (the pale OI of a TradingView OI older than the chain's newest day) */
    cellClass?: (q?: OptionQuote) => string;
    /** the app tooltip of one cell, null for none */
    tip?: (q?: OptionQuote) => string | null;
}

/** Build the currently visible call/put columns from Settings → Desk columns. */
export function deskColumns(settings: DeskColumnSettings, t: (key: string) => string, colorTheme: ColorThemeId = DEFAULT_COLOR_THEME): { calls: DeskColumnDef[]; puts: DeskColumnDef[] } {
    const ax = accentOf(colorTheme);
    // a TradingView OI dated before the chain's newest OI day did not change since then: equal to the CME bulletin (checked
    // 2026-10-26 on 266 such ES calls), so it is shown as is, with its date in the tooltip (G10 resolved)
    const oi: DeskColumnDef = {
        key: 'openInterest', label: t('settings.deskColumns.openInterest'), headerLabel: t('deskColumns.header.openInterest'), description: t('deskColumns.tip.openInterest'), render: (q) => fmtInt(q?.openInterest),
        tip: (q) => (q?.oiStale && q.oiDate ? t('chain.oiUnchanged').replace('{{date}}', q.oiDate) : null),
    };
    const vol: DeskColumnDef = { key: 'volume', label: t('settings.deskColumns.volume'), headerLabel: t('deskColumns.header.volume'), description: t('deskColumns.tip.volume'), render: (q) => fmtInt(q?.volume) };
    const iv: DeskColumnDef = { key: 'iv', label: t('settings.deskColumns.iv'), headerLabel: t('deskColumns.header.iv'), description: t('deskColumns.tip.iv'), className: 'text-slate-500', render: (q) => fmtPct(q?.iv) };
    const delta: DeskColumnDef = { key: 'delta', label: t('settings.deskColumns.delta'), headerLabel: t('deskColumns.header.delta'), description: t('deskColumns.tip.delta'), className: ax.greek, render: (q) => fmtGreek(q?.delta) };
    const gamma: DeskColumnDef = { key: 'gamma', label: t('settings.deskColumns.gamma'), headerLabel: t('deskColumns.header.gamma'), description: t('deskColumns.tip.gamma'), className: ax.greek, render: (q) => fmtGreek(q?.gamma) };
    const theta: DeskColumnDef = { key: 'theta', label: t('settings.deskColumns.theta'), headerLabel: t('deskColumns.header.theta'), description: t('deskColumns.tip.theta'), className: ax.greek, render: (q) => fmtGreek(q?.theta) };
    const vega: DeskColumnDef = { key: 'vega', label: t('settings.deskColumns.vega'), headerLabel: t('deskColumns.header.vega'), description: t('deskColumns.tip.vega'), className: ax.greek, render: (q) => fmtGreek(q?.vega) };
    const rho: DeskColumnDef = { key: 'rho', label: t('settings.deskColumns.rho'), headerLabel: t('deskColumns.header.rho'), description: t('deskColumns.tip.rho'), className: ax.greek, render: (q) => fmtGreek(q?.rho) };
    const lambda: DeskColumnDef = { key: 'lambda', label: t('settings.deskColumns.lambda'), headerLabel: t('deskColumns.header.lambda'), description: t('deskColumns.tip.lambda'), className: 'text-fuchsia-500', render: (q) => fmtGreek(q?.lambda) };
    const vanna: DeskColumnDef = { key: 'vanna', label: t('settings.deskColumns.vanna'), headerLabel: t('deskColumns.header.vanna'), description: t('deskColumns.tip.vanna'), className: 'text-amber-500', render: (q) => fmtGreek(q?.vanna) };
    const vomma: DeskColumnDef = { key: 'vomma', label: t('settings.deskColumns.vomma'), headerLabel: t('deskColumns.header.vomma'), description: t('deskColumns.tip.vomma'), className: 'text-amber-500', render: (q) => fmtGreek(q?.vomma) };
    const charm: DeskColumnDef = { key: 'charm', label: t('settings.deskColumns.charm'), headerLabel: t('deskColumns.header.charm'), description: t('deskColumns.tip.charm'), className: 'text-amber-500', render: (q) => fmtGreek(q?.charm) };
    const speed: DeskColumnDef = { key: 'speed', label: t('settings.deskColumns.speed'), headerLabel: t('deskColumns.header.speed'), description: t('deskColumns.tip.speed'), className: 'text-cyan-500', render: (q) => fmtGreek(q?.speed) };
    const zomma: DeskColumnDef = { key: 'zomma', label: t('settings.deskColumns.zomma'), headerLabel: t('deskColumns.header.zomma'), description: t('deskColumns.tip.zomma'), className: 'text-cyan-500', render: (q) => fmtGreek(q?.zomma) };
    const color: DeskColumnDef = { key: 'color', label: t('settings.deskColumns.color'), headerLabel: t('deskColumns.header.color'), description: t('deskColumns.tip.color'), className: 'text-cyan-500', render: (q) => fmtGreek(q?.color) };
    const callPrice: DeskColumnDef[] = [
        { key: 'bid', label: t('settings.deskColumns.bid'), headerLabel: t('deskColumns.header.bid'), description: t('deskColumns.tip.bid'), render: (q) => fmt(q?.bid) },
        { key: 'mid', label: t('settings.deskColumns.mid'), headerLabel: t('deskColumns.header.mid'), description: t('deskColumns.tip.mid'), className: ax.mid, render: (q) => fmt(q?.mid) },
        { key: 'ask', label: t('settings.deskColumns.ask'), headerLabel: t('deskColumns.header.ask'), description: t('deskColumns.tip.ask'), render: (q) => fmt(q?.ask) },
    ];
    const putPrice: DeskColumnDef[] = [
        { key: 'bid', label: t('settings.deskColumns.bid'), headerLabel: t('deskColumns.header.bid'), description: t('deskColumns.tip.bid'), render: (q) => fmt(q?.bid) },
        { key: 'mid', label: t('settings.deskColumns.mid'), headerLabel: t('deskColumns.header.mid'), description: t('deskColumns.tip.mid'), className: 'font-medium text-rose-600 dark:text-rose-400', render: (q) => fmt(q?.mid) },
        { key: 'ask', label: t('settings.deskColumns.ask'), headerLabel: t('deskColumns.header.ask'), description: t('deskColumns.tip.ask'), render: (q) => fmt(q?.ask) },
    ];

    const buildSide = (s: SideColumnSettings, isCall: boolean): DeskColumnDef[] => {
        const cols: DeskColumnDef[] = [];
        if (s.openInterest) cols.push(oi);
        if (s.volume) cols.push(vol);
        if (s.iv) cols.push(iv);
        if (s.delta) cols.push(delta);
        if (s.gamma) cols.push(gamma);
        if (s.theta) cols.push(theta);
        if (s.vega) cols.push(vega);
        if (s.rho) cols.push(rho);
        if (s.lambda) cols.push(lambda);
        if (s.vanna) cols.push(vanna);
        if (s.vomma) cols.push(vomma);
        if (s.charm) cols.push(charm);
        if (s.speed) cols.push(speed);
        if (s.zomma) cols.push(zomma);
        if (s.color) cols.push(color);
        return isCall ? [...cols, ...callPrice] : [...putPrice, ...cols.reverse()];
    };

    return { calls: buildSide(settings.calls, true), puts: buildSide(settings.puts, false) };
}

/** Height of one expiration bar in px (`--od-bar` of the scroll container, in rem), 30 when it cannot be read. */
function barPxOf(container: HTMLElement | null): number {
    return (container ? parseFloat(getComputedStyle(container).getPropertyValue('--od-bar')) * 16 : 0) || 30;
}

/** The scroll marks tick of a section header with no Net GEX (the expiration bar): neutral slate, like the bar's text. */
const SECTION_TICK = '#64748b';
/** A marked row whose Net GEX is 0 (no gamma): grey, like the Board's neutral scroll mark. */
const NEUTRAL_TICK = '#94a3b8';

export function gridCols(callCount: number, putCount: number): string {
    // Strike track must fit values like "1,480.00" (high-priced underlyings) without
    // overflowing into Put Bid. 5.75rem min + slight fr boost keeps the center axis
    // readable while side columns still flex. CSS on .od-strike-cell contains overflow.
    // Side columns at least 3.75rem: the gap between two right-aligned numbers is the column width minus the text width;
    // the widest values ("-0.5954", "2,839", "-17.71": large greeks print fewer decimals, utils.ts fmtGreek) are about
    // 56 px in the Desk's tight-tracked 16 px digits (Cell), so 60 px keeps about 4 px between numbers at 390 px, and
    // 20 columns still fit 1440 px without a horizontal scroll (owner check of /ES, 2026-10-26)
    return `repeat(${callCount}, minmax(3.75rem, 1fr)) minmax(5.75rem, 1.15fr) repeat(${putCount}, minmax(3.75rem, 1fr))`;
}
export function deskMinWidth(callCount: number, putCount: number): string {
    // Strike allowance raised in lockstep with gridCols (was 4.5rem for 4.25rem track).
    // 4rem per side column: a grid cell's min-content (the widest number plus its padding, about 64 px) widens its track
    // beyond the 3.75rem minimum, and the desk must be at least that wide so the sticky expiration bar spans every column
    // (desk-atm.e2e.ts); 20 columns still fit 1440 px
    return `${Math.max(48, (callCount + putCount) * 4 + 6.25)}rem`;
}

/** One data cell in the grid desk. */
export const Cell: React.FC<{ children?: React.ReactNode; className?: string }> = ({ children, className }) => (
    <div className={'px-2 py-[3px] text-right tabular-nums tracking-tight ' + (className || '')}>{children}</div>
);
export const QuoteCells: React.FC<{ q?: OptionQuote; columns: DeskColumnDef[] }> = ({ q, columns }) => (
    <>
        {columns.map((c) => {
            const extra = c.cellClass?.(q);
            const tip = c.tip?.(q);
            const text = c.render(q);
            return (
                <Cell key={c.key} className={extra ? `${c.className ?? ''} ${extra}` : c.className}>
                    {tip ? <Tip text={tip} wrapperClassName="inline-flex justify-end" ><span data-oi-since="">{text}</span></Tip> : text}
                </Cell>
            );
        })}
    </>
);

/**
 * NOTE (v0.9.16): collapse/expand state is intentionally SESSION-ONLY and is NO
 * LONGER persisted to localStorage. Requirement: after the user selects
 * expiration(s) and clicks "Load", the chain must ALWAYS render fully EXPANDED —
 * there must be no case where a previously-collapsed state from a past session
 * makes a freshly-loaded chain appear collapsed. The user can still collapse
 * sections during the current session (purely ephemeral); loading a different
 * symbol resets everything back to expanded. (The old COLLAPSE_KEY /
 * loadCollapsed / saveCollapsed persistence helpers were removed for this.)
 */

/**
 * One expiration section, built from DIVs (NOT a <table>) so `position: sticky`
 * works reliably. (Native <table> sticky <th> backgrounds go transparent while
 * scrolling in WebKit/Blink — the bug that plagued earlier versions. The proven
 * fix, also used in the sibling daggerok/csv project, is a CSS-grid div layout.)
 *
 * Structure (all inside a shared scroll container):
 *   - .od-bar   : the always-sticky Expiration bar; accumulates into the top pile
 *                 (top = index * --od-bar), whole bar is one collapse toggle.
 *   - .od-sub   : Calls|Strike|Puts group + column labels; sticky ONLY when this
 *                 section is active (in view), just below the pile.
 *   - rows      : one grid row per strike.
 */
export const ExpirationSection = React.memo(function ExpirationSection({ section, index, spot, callColumns, putColumns, collapsed, active, onToggle, registerBar, registerAtm, colorTheme = DEFAULT_COLOR_THEME }: {
    section: ChainSection;
    index: number;
    spot: number | null;
    callColumns: DeskColumnDef[];
    putColumns: DeskColumnDef[];
    colorTheme?: ColorThemeId;
    collapsed: boolean;
    active: boolean;
    /** Toggles this section (by its id); must be stable (memo, GEX-H11). */
    onToggle: (id: string) => void;
    /** Registers this section's sticky expiration BAR element (a real box we can
     *  measure; the .od-sec wrapper is `display: contents` and has no box). Used
     *  for active-section tracking. Stable. */
    registerBar: (id: string, el: HTMLButtonElement | null) => void;
    /** Registers this section's ATM (at-the-money) row element so the desk can
     *  scroll it to the vertical center on load / expand (center-strike view). Stable. */
    registerAtm: (id: string, el: HTMLDivElement | null) => void;
}) {
    const ax = accentOf(colorTheme);
    const { t } = useI18n();
    const { id, calls, puts, strikes } = section;
    const innerRef = useCallback((el: HTMLButtonElement | null) => registerBar(id, el), [registerBar, id]);
    const atmRef = useCallback((el: HTMLDivElement | null) => registerAtm(id, el), [registerAtm, id]);
    // the strike nearest to spot, ties to the lower one (the scroll marks use the same rule)
    const atmStrike = useMemo(() => (spot == null ? null : nearestStrikeTo(strikes, spot)), [spot, strikes]);

    // Symmetric open/close animation: keep rows mounted during close to fade out. The rows are mounted in the SAME render
    // that flips the bar (no effect in between): an effect-driven `rendered` flag committed the open bar (and the scroll
    // marks' strike ticks) one render before the rows, and when that second render ran in a later task (an expand from a
    // default-priority render, e.g. a chip change, or a busy CI runner) the desk showed an open section with no rows for a
    // moment (desk-scroll-marks e2e flake, PR #239). `closing` is adjusted during render when `collapsed` changes, the
    // only effect left is the timer that ends the fade-out.
    const [closing, setClosing] = useState(false);
    const [wasCollapsed, setWasCollapsed] = useState(collapsed);
    if (collapsed !== wasCollapsed) {
        setWasCollapsed(collapsed);
        setClosing(collapsed);
    }
    useEffect(() => {
        if (!closing) return undefined;
        const t = setTimeout(() => setClosing(false), 180);
        return () => clearTimeout(t);
    }, [closing]);
    const rendered = !collapsed || closing;
    const bodyAnim = closing ? 'od-row-out' : 'od-row-in';

    // Sticky offsets: the bar piles at index*--od-bar; the sub-headers (only when
    // active) sit just below this section's own bar.
    const barTop = { top: `calc(${index} * var(--od-bar))`, zIndex: 40 + index } as React.CSSProperties;
    const groupTop = { top: `calc((${index} + 1) * var(--od-bar))`, zIndex: 30 } as React.CSSProperties;
    const labelsTop = { top: `calc((${index} + 1) * var(--od-bar) + var(--od-hrow))`, zIndex: 30 } as React.CSSProperties;

    return (
        <div data-exp={id} className="od-sec">
            {/* Expiration bar — always sticky, accumulates into the top pile.
                Whole bar is one toggle; only the chevron rotates (v / >).
                NOTE: the measurement ref lives HERE (on the bar), not on the
                .od-sec wrapper: the wrapper is `display: contents` (no box), so
                its getBoundingClientRect() would be all-zeros. The bar is a real
                box we can measure to know which section is pinned/active. */}
            <button
                ref={innerRef}
                type="button"
                onClick={() => onToggle(id)}
                aria-expanded={!collapsed}
                aria-label={`${collapsed ? t('chain.expandExp') : t('chain.collapseExp')}: ${id}`}
                style={barTop}
                className={
                    'od-bar sticky flex w-full items-center justify-start gap-2 px-2 text-[11px] font-semibold ' +
                    (active ? 'od-current' : '')
                }
            >
                {/* The label is centered in the VISIBLE part of the desk, not in the whole (wider) table: a sticky box as wide
                    as the scroll area (100cqw, the scroll container is an inline-size container) pinned to its left edge, so
                    on a phone the date stays in view while the table scrolls sideways (batch 4 item 6, owner 2026-10-25). */}
                <span className="sticky left-2 flex w-[calc(100cqw-1rem)] shrink-0 justify-center" data-desk-bar-label>
                <Tip text={collapsed ? t('chain.expandExp') : t('chain.collapseExp')} wrapperClassName="inline-flex items-center gap-2">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"
                     strokeLinecap="round" strokeLinejoin="round"
                     className={'h-3 w-3 transition-transform ' + (collapsed ? '-rotate-90' : '')}>
                    <path d="m6 9 6 6 6-6" />
                </svg>
                <span className="tabular-nums">{id}&nbsp; {t('chain.strikes', { count: strikes.length })}</span>
                </Tip>
                </span>
            </button>

            {rendered && (
                <>
                    {/* Group row: Calls | Strike | Puts (sticky only when active). */}
                    <div
                        style={active ? groupTop : undefined}
                        className={
                            'od-sub grid text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400 ' +
                            bodyAnim + ' ' + (active ? 'sticky' : '')
                        }
                    >
                        <div className="od-calls px-2 py-1 text-center font-semibold text-emerald-700 dark:text-emerald-400" style={{ gridColumn: `span ${callColumns.length}` }}>{t('chain.calls')}</div>
                        <div className="od-strike-cell px-1.5 py-1 text-center font-semibold">{t('chain.strike')}</div>
                        <div className="od-puts px-2 py-1 text-center font-semibold text-rose-700 dark:text-rose-400" style={{ gridColumn: `span ${putColumns.length}` }}>{t('chain.puts')}</div>
                    </div>
                    {/* Column-label row (sticky only when active). */}
                    <div
                        style={active ? labelsTop : undefined}
                        className={
                            'od-sub od-labels grid text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400 ' +
                            bodyAnim + ' ' + (active ? 'sticky' : '')
                        }
                    >
                        {callColumns.map((c) => (
                            <div key={`c${c.key}`} className="px-2 py-[3px] text-right font-medium"><Tip text={`${c.label}: ${c.description}`} wrap wrapperClassName="inline-flex">{c.headerLabel || c.label}</Tip></div>
                        ))}
                        <div className="od-strike-cell px-1.5 py-1 text-center font-medium">{t('chain.strikeSymbol')}</div>
                        {putColumns.map((c) => (
                            <div key={`p${c.key}`} className="px-2 py-[3px] text-right font-medium"><Tip text={`${c.label}: ${c.description}`} wrap wrapperClassName="inline-flex">{c.headerLabel || c.label}</Tip></div>
                        ))}
                    </div>
                    {/* Strike rows: staggered fade-in on open; uniform fade-out on close. */}
                    {strikes.map((strike, i) => {
                        const isAtm = strike === atmStrike;
                        const stagger = !closing && i < STAGGER_ROWS;
                        return (
                            <div
                                key={strike}
                                // Register the ATM row so the desk can scroll it to
                                // the vertical center (center-strike view) on load/expand.
                                ref={isAtm ? atmRef : undefined}
                                data-desk-row={strike}
                                className={
                                    'od-drow grid text-slate-700 dark:text-slate-200 ' + bodyAnim + ' ' +
                                    (isAtm ? 'od-atm' : '')
                                }
                                style={stagger ? { animationDelay: `${i * 18}ms` } : undefined}
                            >
                                <QuoteCells q={calls.get(strike)} columns={callColumns} />
                                <div
                                    className={
                                        'od-strike-cell px-1.5 py-[3px] text-center font-semibold tabular-nums ' +
                                        (isAtm ? ax.atm : 'text-slate-900 dark:text-slate-100')
                                    }
                                >
                                    {fmt(strike)}
                                </div>
                                <QuoteCells q={puts.get(strike)} columns={putColumns} />
                            </div>
                        );
                    })}
                </>
            )}
        </div>
    );
});

/**
 * The scrolling desk: renders ALL selected expirations as sibling DIV sections
 * in one scroll container (EARLIEST -> LATEST). Each expiration bar is sticky and
 * PILES UP as you scroll down (un-piles scrolling up). A scroll listener marks
 * the in-view section active so its sub-headers stay pinned below the pile.
 */
export const ChainTable: React.FC<{
    symbol: string;
    sections: ChainSection[];
    spot: number | null;
    columns: DeskColumnSettings;
    colorTheme?: ColorThemeId;
    /** Shown in the middle of the toolbar row, between the expirations count and the Collapse all button (the symbol, its spot and the provider). */
    summary?: React.ReactNode;
    /** The chosen metrics (shared with the Board and the GEX tab): their Board columns' peaks and runner-ups are marked */
    metrics?: readonly GexMetric[];
}> = ({ symbol, sections, spot, columns, colorTheme = DEFAULT_COLOR_THEME, summary, metrics = DEFAULT_GEX_METRICS }) => {
    const { t } = useI18n();
    const ax = accentOf(colorTheme);
    const visibleColumns = useMemo(() => deskColumns(columns, t, colorTheme), [columns, t, colorTheme]);
    const odGrid = useMemo(() => gridCols(visibleColumns.calls.length, visibleColumns.puts.length), [visibleColumns]);
    const odMinWidth = useMemo(() => deskMinWidth(visibleColumns.calls.length, visibleColumns.puts.length), [visibleColumns]);

    // Collapsed set — SESSION-ONLY (never persisted). A freshly loaded chain must
    // ALWAYS start fully EXPANDED (empty set). Switching symbol resets it so the
    // new chain is expanded too. (See the v0.9.16 note above loadCollapsed's
    // removal for the rationale.)
    const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
    // the ATM row is tinted with the Spot level colour (index.css .od-atm), a custom Spot colour included
    const { colors: levelColors } = useLevelPrefs();
    const atmColor = levelColors.spot;

    // A fresh chain (new symbol OR a different set of loaded expirations) resets
    // everything back to fully expanded. Collapse/expand is now PURELY MANUAL
    // (via the per-section headers and Expand all / Collapse all) — there is no
    // scroll-driven auto collapse/expand.
    const expKeyReset = sections.map((s) => s.id).join(',');
    useEffect(() => {
        setCollapsed(new Set());
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [symbol, expKeyReset]);

    // an expiration split by option root is several sections, but one expiration
    const expirationCount = new Set(sections.map((s) => s.expiration)).size;
    const allCollapsed = sections.length > 0 && sections.every((s) => collapsed.has(s.id));

    // Which section is highlighted / whose sub-headers stay pinned.
    const [activeExp, setActiveExp] = useState<string>('');

    // ---- Center-strike view ----
    // The scroll container and a registry of each section's ATM (at-the-money)
    // row element, so we can scroll the current strike to the VERTICAL CENTER
    // of the desk on load and whenever a section is (re)expanded.
    const scrollRef = useRef<HTMLDivElement | null>(null);
    useEffect(() => watchScrollFade(scrollRef.current), []);
    const atmRefs = useRef<Map<string, HTMLDivElement>>(new Map());
    // barRefs holds each section's sticky expiration bar (a real, measurable box;
    // the .od-sec wrapper is display:contents so it has none). Used both for
    // active-section tracking and for scrolling a collapsed bar to its pinned slot.
    const barRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
    /**
     * Scroll so the ATM row of `exp` sits in the vertical middle of the desk.
     * Accounts for the sticky expiration-bar pile above the section so the strike
     * lands in the visible center, not underneath the pinned headers.
     *
     * IMPORTANT: when a section is EXPANDING from collapsed, its rows are NOT in
     * the DOM yet when this is called from the toggle handler (React commits the
     * expand later, then the staggered rows paint; ExpirationSection mounts the
     * rows in the same render as the open bar since PR #239's flake fix). So we
     * RETRY across animation frames until the ATM row actually
     * exists (bug: clicking a collapsed header only flipped the chevron because
     * the one-shot rAF found no row and bailed, leaving the desk off-screen).
     */
    const stopCentering = useRef<(() => void) | null>(null);
    // the sticky pile above a section's rows: one --od-bar per bar up to and including its own
    const pileInset = useCallback((exp: string) => Math.max(0, sections.findIndex((s) => s.id === exp) + 1) * barPxOf(scrollRef.current), [sections]);
    const centerStrike = useCallback((exp: string) => {
        stopCentering.current?.();
        stopCentering.current = centerRowInScroll(() => scrollRef.current, () => atmRefs.current.get(exp) ?? null, () => pileInset(exp));
    }, [pileInset]);
    useEffect(() => () => stopCentering.current?.(), []);

    /**
     * Scroll so section `exp`'s expiration bar sits at its PINNED slot in the top
     * pile (top = index * --od-bar). Used after COLLAPSING a section so the user
     * always SEES the result: the just-collapsed bar squashed into the pile with
     * the following section right below it. Without this, collapsing a middle
     * section (while scrolled down) removes a lot of height below the fold, the
     * browser CLAMPS scrollTop, and the view jumps — so the collapsed section
     * scrolls out of sight even though its chevron flipped. Collapsing only the
     * LAST expanded section removes nothing below, hence it "worked fine" there.
     */
    const scrollBarToPinned = useCallback((exp: string) => {
        const container = scrollRef.current;
        const bar = barRefs.current.get(exp);
        if (!container || !bar) return;
        const barPx = barPxOf(container);
        const idx = Math.max(0, sections.findIndex((s) => s.id === exp));
        // bar.offsetTop is the bar's natural position within the (position:relative)
        // scroll container; subtract the pile height of the earlier bars so THIS
        // bar lands exactly at its pinned slot.
        const target = Math.max(0, bar.offsetTop - idx * barPx);
        container.scrollTo({ top: target, behavior: 'smooth' });
    }, [sections]);

    /**
     * Focus-on-click (v0.9.25 BDD):
     * GIVEN 4 expirations loaded and user scrolled to latest (4th),
     * WHEN clicking any date bar above (2nd/3rd) in the sticky pile,
     * THEN:
     *  - current active expiration collapses (v -> >)
     *  - clicked expiration expands (and, when many >1 were expanded, becomes
     *    the ONLY expanded one — smart exclusive per user choice)
     *  - view scrolls to ATM strike in the vertical middle (centerStrike)
     * If clicked is already expanded but not active, it still collapses current
     * active and scrolls to its ATM. Clicking the active bar itself still toggles.
     */
    const toggleOne = useCallback((exp: string) => {
        // If clicking a different expiration than the active one -> focus it.
        if (exp !== activeExp) {
            const expandedCount = sections.filter((s) => !collapsed.has(s.id)).length;
            if (expandedCount > 1) {
                // Smart: many expanded -> exclusive, only clicked stays open.
                // This satisfies "collapse current date (4th) and expand clicked"
                // plus cleans up the other expanded ones for a focused view.
                setCollapsed(new Set(sections.map((s) => s.id).filter((e) => e !== exp)));
            } else {
                // Only current active is expanded (or all collapsed): swap.
                setCollapsed((prev) => {
                    const next = new Set(prev);
                    if (activeExp) next.add(activeExp); // collapse current
                    next.delete(exp); // expand clicked
                    return next;
                });
            }
            setActiveExp(exp);
            centerStrike(exp);
            return;
        }
        // Clicking the active expiration itself -> toggle collapse/expand. Decided from the current state, not inside the
        // updater: React runs a queued updater later, so a flag set there was still false here and an expand never centered.
        const willExpand = collapsed.has(exp);
        setCollapsed((prev) => {
            const next = new Set(prev);
            if (willExpand) next.delete(exp); else next.add(exp);
            return next;
        });
        setActiveExp(exp);
        if (willExpand) {
            centerStrike(exp);
        } else {
            window.setTimeout(() => scrollBarToPinned(exp), 200);
        }
    }, [activeExp, collapsed, sections, centerStrike, scrollBarToPinned]);
    // Stable callbacks for the memoized sections (GEX-H11): a keystroke in the ticker box, a proxy health check or a toast
    // re-renders App and this table, but no section whose own props did not change
    const toggleOneRef = useRef(toggleOne);
    toggleOneRef.current = toggleOne;
    const onToggleSection = useCallback((exp: string) => toggleOneRef.current(exp), []);
    const registerBar = useCallback((exp: string, el: HTMLButtonElement | null) => {
        if (el) barRefs.current.set(exp, el); else barRefs.current.delete(exp);
    }, []);
    const registerAtm = useCallback((exp: string, el: HTMLDivElement | null) => {
        if (el) atmRefs.current.set(exp, el); else atmRefs.current.delete(exp);
    }, []);
    // Expand all brings the FIRST expiration's ATM row to the middle of the desk (owner 2026-10-25), like a fresh load
    const toggleAll = useCallback(() => {
        const expandAll = sections.every((s) => collapsed.has(s.id));
        setCollapsed(expandAll ? new Set() : new Set(sections.map((s) => s.id)));
        if (expandAll && sections.length) {
            setActiveExp(sections[0].id);
            centerStrike(sections[0].id);
        }
    }, [sections, collapsed, centerStrike]);

    // ---- Active-section tracking ----
    // The ACTIVE section is the LAST one whose bar has already reached its pinned
    // slot in the top pile — i.e. the section whose content is currently on screen
    // below the pile. (barRefs is declared above, near the other scroll refs.)
    const recomputeActive = useCallback(() => {
        const container = scrollRef.current;
        if (!container) return;
        const barPx = barPxOf(container);
        const top = container.getBoundingClientRect().top;
        let current = '';
        // A bar is "pinned" when it has scrolled up to its accumulated top offset
        // (index * barPx). Walk in order; the last pinned bar is the active one,
        // because everything above it is already stacked in the pile.
        sections.forEach((s, i) => {
            const bar = barRefs.current.get(s.id);
            if (!bar) return;
            const rel = bar.getBoundingClientRect().top - top;
            // Small tolerance so the very-first (top=0) bar counts as pinned.
            if (rel <= i * barPx + 1) current = s.id;
        });
        if (!current && sections.length) current = sections[0].id;
        setActiveExp(current);
    }, [sections]);

    useEffect(() => {
        const c = scrollRef.current;
        if (!c) return;
        const onScroll = () => recomputeActive();
        c.addEventListener('scroll', onScroll, { passive: true });
        window.addEventListener('resize', onScroll);
        return () => { c.removeEventListener('scroll', onScroll); window.removeEventListener('resize', onScroll); };
    }, [recomputeActive]);

    useEffect(() => {
        setActiveExp((cur) => (cur && sections.some((s) => s.id === cur)) ? cur : (sections[0]?.id ?? ''));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [sections.length]);

    // After data loads (or the symbol / selected expirations change), bring the
    // FIRST expiration's current strike to the vertical center so the user lands
    // on the money instead of at the top of a long chain. Keyed on symbol +
    // the joined expiration list (expKeyReset, declared above) so it re-centers
    // whenever the loaded set changes.
    // The Desk stays mounted while another tab is shown (hidden, no height): a chain loaded there could not be centered and
    // the Desk opened at the top (review, LOW). That centering waits until the desk has a height again.
    const centerWhenShown = useRef<string | null>(null);
    useEffect(() => {
        if (!sections.length) return;
        const exp = sections[0].id;
        if ((scrollRef.current?.clientHeight ?? 0) === 0) centerWhenShown.current = exp;
        else centerStrike(exp);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [symbol, expKeyReset]);
    const centerStrikeRef = useRef(centerStrike);
    centerStrikeRef.current = centerStrike;
    useEffect(() => {
        const el = scrollRef.current;
        if (!el || typeof ResizeObserver === 'undefined') return;
        const ro = new ResizeObserver(() => {
            const exp = centerWhenShown.current;
            if (exp === null || el.clientHeight === 0) return;
            centerWhenShown.current = null;
            centerStrikeRef.current(exp);
        });
        ro.observe(el);
        return () => ro.disconnect();
    }, []);

    // ---- Scroll marks (owner 2026-10-25, simplified like the Board 2026-10-26, #219): the Board's minimap strip
    // (components/ScrollMarks.tsx, markedOnly) right of the desk. Top to bottom over the rows on screen: each section's
    // expiration bar (a grey tick), then, for an expanded section, only its ATM row (Spot colour) and the rows the Board
    // would mark if it showed that one expiration: the peaks and runner-ups of the Board columns of the chosen metrics
    // (gex.ts boardPeakMarks on that section's quotes: an expiration split by root is marked per root), in the Net GEX sign
    // colour of the row. No levels, no plain rows.
    const metricColors = useMetricColors();
    const netView = netGexView.use();
    const peakColumns = useMemo(
        () => boardColumns(metrics, netView).filter((c): c is BoardColumn => (BOARD_COLUMNS as readonly string[]).includes(c)),
        [metrics, netView],
    );
    const marksBySection = useMemo(
        () => sections.map((s) => (spot == null ? new Map<number, StrikePeakMarks>() : boardPeakMarks(Array.from(s.calls.values()).concat(Array.from(s.puts.values())), spot, peakColumns))),
        [sections, spot, peakColumns],
    );
    const markRows = useMemo<ScrollMarkRow[]>(() => {
        const out: ScrollMarkRow[] = [];
        sections.forEach((s, i) => {
            out.push({ key: `${s.id}|`, strike: Number.NaN, netGex: Number.NaN, header: s.id });
            if (collapsed.has(s.id) || !s.strikes.length) return;
            const atm = spot == null ? null : nearestStrikeTo(s.strikes, spot);
            for (const strike of s.strikes) {
                const m = marksBySection[i].get(strike);
                out.push({ key: `${s.id}|${strike}`, strike, netGex: m?.netGex ?? Number.NaN, atm: strike === atm, peaks: m?.peaks, seconds: m?.seconds });
            }
        });
        return out;
    }, [sections, collapsed, spot, marksBySection]);
    const markColors = useMemo(() => ({ pos: metricColors.netGexPos, neg: metricColors.netGexNeg, zero: NEUTRAL_TICK, atm: atmColor, section: SECTION_TICK }), [metricColors.netGexPos, metricColors.netGexNeg, atmColor]);
    // which section and strike a mark row is (its key is `section id|strike`, a header has no strike)
    const markOf = useCallback((r: ScrollMarkRow) => {
        const cut = (r.key ?? '').lastIndexOf('|');
        return { exp: (r.key ?? '').slice(0, cut), header: r.header != null };
    }, []);
    // a click: a strike glides to the middle below the pile of bars (like Expand), a bar to its pinned slot (like Collapse)
    const pickMark = useCallback((r: ScrollMarkRow) => {
        const { exp, header } = markOf(r);
        if (header) { scrollBarToPinned(exp); return; }
        const box = scrollRef.current;
        const row = box?.querySelector<HTMLElement>(`[data-exp="${exp}"] [data-desk-row="${r.strike}"]`);
        if (box && row) scrollRowToMiddle(box, row, pileInset(exp));
    }, [markOf, scrollBarToPinned, pileInset]);
    const describeMark = useCallback((r: ScrollMarkRow): string => {
        if (r.header != null) {
            const s = sections.find((x) => x.id === r.header);
            return [r.header, t('chain.strikes', { count: s?.strikes.length ?? 0 }), ...(collapsed.has(r.header) ? [t('desk.marks.collapsed')] : [])].join(' · ');
        }
        const parts = [`${markOf(r).exp}   ${fmt(r.strike)}   ${t('board.col.netGex')} ${Number.isFinite(r.netGex) ? fmtSignedCompact(r.netGex) : '-'}`];
        if (r.atm) parts.push(t('board.atm'));
        if (r.peaks?.length) parts.push(`${t('board.peak')}: ${r.peaks.map((k) => t(BOARD_COLUMN_LABEL_KEY[k])).join(', ')}`);
        if (r.seconds?.length) parts.push(`${t('board.second')}: ${r.seconds.map((k) => t(BOARD_COLUMN_LABEL_KEY[k])).join(', ')}`);
        return parts.join(' · ');
    }, [sections, collapsed, markOf, t]);

    return (
        /* `flex-1 min-h-0 flex flex-col`: this root claims exactly the remaining
            vertical space inside DeskView's <main> (itself `h-full flex flex-col
            min-h-0`, see that file's doc comment) instead of the scroll container
            below guessing a `100dvh - Npx` offset - see `.table-container`'s own
            comment just below for the bug this replaced. */
        <div className="flex flex-1 min-h-0 flex-col" style={{ ['--od-grid' as string]: odGrid, ['--od-atm' as string]: atmColor }}>
            {/* Controls ABOVE the desk (full width): count LEFT, the symbol and its spot in the MIDDLE, toggle RIGHT. */}
            <div className="mb-2 flex w-full items-center justify-between gap-3 shrink-0">
                <span className="inline-flex items-center gap-1 text-xs text-slate-400">
                    {expirationCount} {expirationCount === 1 ? t('chain.expirations') : t('chain.expirationsPlural')}
                    <HelpButton label={t('desk.help.label')} paragraphs={DESK_HELP_KEYS.map((k) => t(k))} align="left" />
                </span>
                {summary && <div className="min-w-0 flex-1 text-center">{summary}</div>}
                <button
                    type="button"
                    onClick={toggleAll}
                    className={`inline-flex items-center gap-1 rounded-md border border-slate-300 dark:border-slate-700 px-2 py-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300 ${ax.expHover}`}
                >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"
                         strokeLinecap="round" strokeLinejoin="round"
                         className={'h-3 w-3 transition-transform ' + (allCollapsed ? '-rotate-90' : '')}>
                        <path d="m6 9 6 6 6-6" />
                    </svg>
                    {allCollapsed ? t('chain.expandAll') : t('chain.collapseAll')}
                </button>
            </div>

            {/* Desk: full width, adaptive height. A DIV/grid layout (not a table)
                so sticky headers stay opaque during scroll. Inner wrapper carries
                the min-width so columns stay comfortable / scroll horizontally on
                small screens.
                BUG FIX (confirmed live via Playwright + getBoundingClientRect,
                measured at 390/768/1024/1440/1920px): this used to be
                `max-h-[calc(100dvh-254px)]` - a hardcoded dvh offset whose own
                comment said it budgeted ONLY the chrome ABOVE the desk (TopBar +
                TabSwitcher's 44px tab row, true back in Phase 2/v0.9.48) and never
                subtracted anything for what renders BELOW it (DeskView's own
                `py-4` bottom padding + the page footer). Two measured
                consequences: (1) that "254" went stale the moment v0.9.51 added
                the shared expiration-picker+Load panel to TabSwitcher's row -
                it wraps to 2 lines at common widths (measured nav height 100px
                at 1024-1440px, 154.5px at 390px, vs. the ~44-63px the constant
                assumed), so the desk was allowed to render TALLER than truly
                fit in the remaining viewport; (2) even where the above-desk
                estimate was close, the formula still never left room for the
                ~16-40px below the desk - so loading any real chain tall enough
                to hit this cap forced the WHOLE PAGE to scroll 44px (1024-
                1440px) to 90px (390px) further than one viewport before the
                footer (with its own correctly-tuned small padding) ever became
                visible, instead of staying immediately visible the way it does
                for an empty/short tab. `flex-1 min-h-0 overflow-auto` replaces
                the guess with real flex layout: this container's height is
                whatever space is ACTUALLY left after the sibling toolbar row
                above (computed by the browser from the real DOM, not a
                hand-maintained constant), so it can never again under- or
                over-estimate at any breakpoint, and the footer stays correctly
                anchored in both the short- and tall-content cases. */}
            {/* the card and, as an absolute overlay in the gutter right of it, the scroll marks strip (layout unchanged) */}
            <div className="od-scroll-wrap relative flex flex-1 min-h-0 flex-col">
            {/* the border is on this wrapper: the scroll box is masked at its edges (scroll-fade.ts), a border on it would fade too */}
            <div className="flex flex-1 min-h-0 flex-col overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800">
            <div ref={scrollRef} className="table-container @container w-full flex-1 min-h-0 overflow-auto" data-desk-scroll>
                <div className="od-desk" style={{ minWidth: odMinWidth }}>
                    {sections.map((s, i) => (
                        <ExpirationSection
                            key={s.id}
                            section={s}
                            index={i}
                            spot={spot}
                            callColumns={visibleColumns.calls}
                            putColumns={visibleColumns.puts}
                            colorTheme={colorTheme}
                            collapsed={collapsed.has(s.id)}
                            active={activeExp === s.id}
                            onToggle={onToggleSection}
                            registerBar={registerBar}
                            registerAtm={registerAtm}
                        />
                    ))}
                </div>
            </div>
            </div>
            <ScrollMarks scrollRef={scrollRef} rows={markRows} colors={markColors} onPick={pickMark} describe={describeMark} label={t('desk.marks.label')} markedOnly />
            </div>
        </div>
    );
};
