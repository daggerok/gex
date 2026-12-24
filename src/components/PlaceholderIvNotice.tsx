/// <reference lib="esnext" />
import * as React from 'react';
import { placeholderIvWarning } from '../gex';
import { useI18n } from '../i18n';
import type { GexLevels } from '../types';

/**
 * Says that the source sent no real volatility for a large part of the open interest near spot, so Net GEX and the walls
 * can be wrong (review G-1). Shown by ToolbarRow on every tab that uses the levels; nothing is drawn for a good chain.
 */
export const PlaceholderIvNotice: React.FC<{ levels: GexLevels | null }> = ({ levels }) => {
    const { t: tr } = useI18n();
    const share = placeholderIvWarning(levels);
    if (!share) return null;
    const pct = (x: number) => `${Math.round(x * 100)}%`;
    return (
        <div role="status" data-placeholder-iv className="mb-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3 py-2 text-xs text-slate-500 dark:text-slate-400">
            {tr('levels.placeholderIvHint', { missing: pct(share.missing), estimated: pct(share.estimated) })}
        </div>
    );
};
