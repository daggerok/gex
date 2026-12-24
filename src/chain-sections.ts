/// <reference lib="esnext" />
import type { OptionQuote } from './types';

/** One section of the Desk, ready to render: an expiration, or one option root of it (chainSections). */
export interface ChainSection {
    /** Unique key and title of the section: the expiration, plus the root when the expiration is split ("2027-01-15 SPXW"). */
    id: string;
    expiration: string;
    /** The option root of a split expiration (SPX, SPXW), null when the expiration is one section. */
    root: string | null;
    calls: Map<number, OptionQuote>;
    puts: Map<number, OptionQuote>;
    strikes: number[];
}

/** The root of a contract symbol: SPXW270115C07000000 -> SPXW, E4D261224C7130 -> E4D; '' for a symbol of another shape. */
export function contractRoot(symbol: string): string {
    return /^(.+?)\d{6}[CP]\d/.exec(symbol)?.[1] ?? '';
}

function sectionOf(expiration: string, root: string | null, quotes: readonly OptionQuote[]): ChainSection {
    const calls = new Map<number, OptionQuote>();
    const puts = new Map<number, OptionQuote>();
    const strikes = new Set<number>();
    for (const q of quotes) {
        strikes.add(q.strike);
        (q.side === 'call' ? calls : puts).set(q.strike, q);
    }
    return { id: root === null ? expiration : `${expiration} ${root}`, expiration, root, calls, puts, strikes: Array.from(strikes).sort((a, b) => a - b) };
}

/**
 * The Desk's sections, earliest expiration first. A Desk row holds one call and one put, but an index lists two contracts
 * with the same strike and side on some dates (SPX with the AM settlement and SPXW with the PM one on a monthly date, also
 * NDX and NDXP, RUT and RUTW): such an expiration gets one section per option root, in the order of the root names, so no
 * contract hides another. Any other expiration stays one section, also when it has several roots that do not overlap.
 */
export function chainSections(quotesByExp: Readonly<Record<string, readonly OptionQuote[]>>): ChainSection[] {
    const out: ChainSection[] = [];
    for (const expiration of Object.keys(quotesByExp).sort()) {
        const byRoot = new Map<string, OptionQuote[]>();
        const rootOf = new Map<string, string>(); // side and strike -> the first root seen there
        let overlap = false;
        for (const q of quotesByExp[expiration]) {
            const root = contractRoot(q.symbol);
            const list = byRoot.get(root);
            if (list) list.push(q); else byRoot.set(root, [q]);
            const place = `${q.side}|${q.strike}`;
            const first = rootOf.get(place);
            if (first === undefined) rootOf.set(place, root);
            else if (first !== root) overlap = true;
        }
        if (overlap) for (const root of Array.from(byRoot.keys()).sort()) out.push(sectionOf(expiration, root, byRoot.get(root) ?? []));
        else out.push(sectionOf(expiration, null, quotesByExp[expiration]));
    }
    return out;
}
