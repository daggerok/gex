/// <reference lib="esnext" />
import * as React from 'react';
import { Tip } from './Tip';

/**
 * A standalone icon button of a row of tools (owner 2026-12-04: "can we use some icon / emoji for that instead of text
 * button? text can be tooltipped"; workspace pattern docs/patterns/export-import-icons): no text in the button, the words
 * in the app's tooltip (Tip, never a native `title`) and the same words in `aria-label`. No background, grey, darker on
 * hover, the accent colour for the keyboard focus only (no ring after a click), an 18 px drawing in a 26 px button whose
 * invisible hit area is 44 px tall on a touch screen. Disabled = faded, never hidden.
 */
export const ICON_BUTTON =
    "relative grid flex-none place-items-center rounded-md p-1 text-slate-500 outline-none transition-colors hover:text-slate-900 focus-visible:text-[var(--od-accent)] disabled:cursor-default disabled:opacity-40 disabled:hover:text-slate-500 dark:text-slate-400 dark:hover:text-white dark:disabled:hover:text-slate-400 pointer-coarse:after:absolute pointer-coarse:after:-inset-y-[9px] pointer-coarse:after:inset-x-0 pointer-coarse:after:content-['']";

export const IconButton: React.FC<{
    /** the tooltip and the aria-label: "<Verb>: <what it does>" */
    label: string;
    onClick: () => void;
    disabled?: boolean;
    /** the drawing, e.g. <Icon.Export className={ICON_SIZE} /> */
    children: React.ReactNode;
} & { [data: `data-${string}`]: string | boolean | undefined }> = ({ label, onClick, disabled, children, ...data }) => (
    <Tip text={label} wrapperClassName="inline-flex flex-none">
        <button type="button" aria-label={label} onClick={onClick} disabled={disabled} className={ICON_BUTTON} {...data}>
            {children}
        </button>
    </Tip>
);

/** the drawing's box inside an IconButton */
export const ICON_SIZE = 'size-[18px]';
