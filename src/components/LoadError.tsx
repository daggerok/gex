import * as React from 'react';
import { useI18n } from '../i18n';

/** Why the ticker or its chain did not load, with a retry. The same banner on every tab. */
export const LoadError: React.FC<{ text: string; onRetry: () => void }> = ({ text, onRetry }) => {
    const { t: tr } = useI18n();
    return (
        <div role="alert" className="mb-4 flex items-start justify-between gap-3 rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-sm text-rose-700 dark:text-rose-300">
            <span>{text}</span>
            <button
                type="button"
                onClick={onRetry}
                className="shrink-0 rounded-md border border-rose-300 dark:border-rose-700 px-2 py-0.5 text-xs font-semibold hover:bg-rose-100 dark:hover:bg-rose-900/40"
            >
                {tr('retry')}
            </button>
        </div>
    );
};
