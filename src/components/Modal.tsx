/// <reference lib="esnext" />
import * as React from 'react';
import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { trapIndex } from '../focus-trap';
import { watchScrollFade } from '../scroll-fade';

// what Tab can reach inside the card: no disabled controls, no tabindex -1, nothing hidden
const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),summary,[tabindex]';
const focusables = (root: HTMLElement): HTMLElement[] =>
    Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.tabIndex >= 0 && el.getClientRects().length > 0);

/**
 * A plain modal: dark backdrop, a centered card, Esc and a click on the backdrop close it, focus goes into the card, Tab and
 * Shift+Tab stay inside it (focus-trap.ts), and on close the focus goes back to what opened it. The head (title, `tools`,
 * ✕) stays in view while the body scrolls under it; `tools` sit before ✕, on a phone on their own line below the title.
 * Rendered in a portal on document.body so no `overflow` ancestor clips it.
 */
export const Modal: React.FC<{
    title: string;
    onClose: () => void;
    children: React.ReactNode;
    widthClass?: string;
    closeLabel?: string;
    /** controls in the head next to ✕ (the Guide's search field) */
    tools?: React.ReactNode;
}> = ({ title, onClose, children, widthClass = 'max-w-lg', closeLabel = 'Close', tools }) => {
    const cardRef = useRef<HTMLDivElement>(null);
    // the latest onClose without re-running the effect below: a new function on every render of the caller must not move
    // the focus back into the card (it would leave the search field while typing)
    const closeRef = useRef(onClose);
    closeRef.current = onClose;
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') { e.stopPropagation(); closeRef.current(); return; }
            const card = cardRef.current;
            if (e.key !== 'Tab' || !card) return;
            const list = focusables(card);
            const to = trapIndex(list.length, list.indexOf(document.activeElement as HTMLElement), e.shiftKey);
            if (to !== null) { e.preventDefault(); list[to].focus(); }
        };
        window.addEventListener('keydown', onKey, true);
        const previous = document.activeElement as HTMLElement | null;
        cardRef.current?.focus();
        return () => { window.removeEventListener('keydown', onKey, true); previous?.focus?.(); };
    }, []);
    return createPortal(
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/60 p-4" onMouseDown={(e) => {
            // preventDefault: the press must not move the focus to the page after the close gave it back to the opener
            if (e.target === e.currentTarget) { e.preventDefault(); onClose(); }
        }}>
            <div
                ref={cardRef}
                role="dialog"
                aria-modal="true"
                aria-label={title}
                tabIndex={-1}
                className={`flex max-h-[90dvh] w-full ${widthClass} flex-col rounded-xl border border-slate-200 bg-white text-slate-900 shadow-2xl outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100`}
            >
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-slate-200 px-4 py-3 dark:border-slate-700">
                    <h2 className="text-sm font-bold">{title}</h2>
                    {tools && <div className="order-3 w-full sm:order-2 sm:ml-auto sm:w-auto" data-modal-tools>{tools}</div>}
                    <button type="button" onClick={onClose} aria-label={closeLabel} className="order-2 rounded-md px-2 py-0.5 text-lg leading-none text-slate-500 hover:bg-slate-100 sm:order-3 dark:text-slate-400 dark:hover:bg-slate-800">×</button>
                </div>
                <div ref={watchScrollFade} className="min-h-0 flex-1 overflow-auto px-4 py-3 themed-scroll">{children}</div>
            </div>
        </div>,
        document.body,
    );
};
