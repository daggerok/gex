/// <reference lib="esnext" />
import { pcRatioByStrike, pointAtPrice } from './gex';
import type { GexPoint } from './types';

// ============================================================================
// Rows of the GEX tab's level tables (pure): the sidebar Levels card and the Values table under the chart read ONE list, so
// a level sits in the same row of both. On a wide screen with Values open the Values table carries the Level and Strike
// columns itself and the sidebar card is not drawn (owner 2026-12-07: "these two (Levels and Values) must be in agreement
// in this desktop view"); on a phone the two tables stand side by side, row by row.
// ============================================================================

/** One level as GexView lists it: its key (colour), an id when one key has several rows (Sigma, OPEX), label, price. */
export interface LevelInput<K extends string = string> {
    key: K;
    id?: string;
    label: string;
    value: number | null;
    /** an optional level without a price is left out (it does not apply); a required one shows a dash */
    optional?: boolean;
    suffix?: string;
    tip?: string;
}

/** A row of both tables: the level and the profile row of its strike. */
export interface LevelTableRow<K extends string = string> extends LevelInput<K> {
    /** React key and test id: the id, else the key */
    rowKey: string;
    /** the profile row of the level's strike, the nearest strike when the price is not on one (Spot, Gamma Flip); null without a price or profile */
    point: GexPoint | null;
    /** false when `point` is the nearest strike, not the level's own price */
    exact: boolean;
    /** put/call ratios of that strike */
    pc: { byOi: number | null; byVolume: number | null } | null;
}

/**
 * The rows: optional levels without a price dropped, the highest price first, a level without a price after those with one
 * (stable among themselves), each with the profile row of its strike.
 */
export function levelTableRows<K extends string>(levels: ReadonlyArray<LevelInput<K>>, profile: readonly GexPoint[]): Array<LevelTableRow<K>> {
    return levels
        .filter((l) => !(l.optional && l.value == null))
        .slice()
        .sort((a, b) => (a.value == null ? (b.value == null ? 0 : 1) : b.value == null ? -1 : b.value - a.value))
        .map((l) => {
            const hit = l.value != null ? pointAtPrice(profile, l.value) : null;
            return { ...l, rowKey: l.id ?? l.key, point: hit ? hit.point : null, exact: hit ? hit.exact : true, pc: hit ? pcRatioByStrike(hit.point) : null };
        });
}
