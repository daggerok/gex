/// <reference lib="esnext" />
import * as React from 'react';
import { Tip } from './Tip';

// ============================================================================
// The two cells of a level row on the GEX tab: its name (colour dot + label) and its strike (value, suffix, tooltip). One
// look for the sidebar Levels card and the Level / Strike columns of the Values table (src/level-rows.ts builds the rows).
// ============================================================================

/** Colour dot and label of a level, in the muted label colour. */
export const LevelName: React.FC<{ dot: string; label: string }> = ({ dot, label }) => (
    <span className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
        <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${dot}`} aria-hidden="true" />
        {label}
    </span>
);

/**
 * The strike of a level: its value (or `na`), a suffix ("(est.)", "swept") and, when given, a tooltip. `unavailable` is
 * the tooltip of a level that has no value for a known reason (Gamma Flip without usable IV), drawn muted.
 */
export const LevelStrike: React.FC<{ id: string; value: string; suffix?: string; tip?: string; unavailable?: string }> = ({ id, value, suffix, tip, unavailable }) => {
    if (unavailable) {
        return (
            <Tip text={unavailable} wrap>
                <span className="font-medium tabular-nums text-slate-400 dark:text-slate-500" data-gamma-flip-no-iv>{value}</span>
            </Tip>
        );
    }
    if (tip) {
        return (
            <Tip text={tip} wrap>
                <span className="font-medium tabular-nums text-slate-800 dark:text-slate-100" data-opex-row={id}>
                    {value}
                    {suffix && <span className="ml-1 text-xs font-normal text-slate-400">{suffix}</span>}
                </span>
            </Tip>
        );
    }
    return <span className="font-medium tabular-nums text-slate-800 dark:text-slate-100">{value + (suffix ? ` ${suffix}` : '')}</span>;
};
