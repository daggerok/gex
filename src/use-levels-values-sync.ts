/// <reference lib="esnext" />
import * as React from 'react';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { atBottom, headerStick, valuesShift, wheelPixels } from './levels-values-sync';
import { prefersReducedMotion } from './reduced-motion';

// ============================================================================
// Keeps the GEX sidebar Levels card and the Values table under the chart in agreement from `lg` up (rules and the owner's
// words: src/levels-values-sync.ts). The sidebar `<aside>` stays the one vertical scroller:
// - the Values table is shifted (translateY) so its header and rows sit at the tops of the Levels header and rows, again
//   on every sidebar scroll (wheel, trackpad, keyboard, scrollbar), resize, row change and frame of the open animation
// - when the Values box is lower than the Levels card (a short window: the box has a max height), the table is shifted up
//   and its header stays at the top of the box, over the row under it
// - a vertical wheel over Values scrolls the sidebar (Values itself only scrolls sideways)
// - opening Values slides the sidebar to its bottom (smoothly, with the 300 ms slide of Values), so the whole Levels card is
//   in view, and keeps it there on a resize or a row change until the user scrolls the sidebar away from the bottom
// On a phone the sidebar is `display: contents` (the Levels card and Values stand side by side): no shift, nothing to do.
// ============================================================================

/** How long the open and close slide of Values runs (GexView: duration-300), plus a margin, in ms. */
const SLIDE_MS = 400;

export interface LevelsValuesSyncRefs {
    /** the sidebar, the scroller */
    aside: React.RefObject<HTMLElement | null>;
    /** the header row of the sidebar Levels card */
    levelsHead: React.RefObject<HTMLDivElement | null>;
    /** the box of the Values table (scrolls sideways only, clips the shifted table) */
    valuesBox: React.RefObject<HTMLDivElement | null>;
    /** the Values table, the element that gets shifted */
    valuesTable: React.RefObject<HTMLTableElement | null>;
}

/** `shown`: the Values card is drawn; `open`: it is open. */
export function useLevelsValuesSync(shown: boolean, open: boolean): LevelsValuesSyncRefs {
    const aside = useRef<HTMLElement | null>(null);
    const levelsHead = useRef<HTMLDivElement | null>(null);
    const valuesBox = useRef<HTMLDivElement | null>(null);
    const valuesTable = useRef<HTMLTableElement | null>(null);
    /** the sidebar stays at its bottom on a resize or row change (from the opening of Values until the user scrolls away) */
    const stickBottom = useRef(false);
    /** the last scroll of the sidebar may come from the user (wheel, key, pointer, touch), not from this hook */
    const userScrolls = useRef(false);
    /** schedules one alignment in the next frame (set by the layout effect, used by the slide loop of the open effect) */
    const alignNow = useRef<() => void>(() => undefined);

    const wide = (a: HTMLElement) => getComputedStyle(a).display !== 'contents';

    useLayoutEffect(() => {
        const a = aside.current, head = levelsHead.current, box = valuesBox.current, table = valuesTable.current;
        if (!shown || !a || !head || !box || !table) return;
        let frame = 0;
        const align = () => {
            frame = 0;
            if (!wide(a)) { table.style.transform = ''; if (table.tHead) table.tHead.style.transform = ''; return; }
            // the box never scrolls up and down by itself (overflow-y hidden), but focus could move it: the shift assumes 0
            if (box.scrollTop) box.scrollTop = 0;
            const shift = valuesShift(head.getBoundingClientRect().top, box.getBoundingClientRect().top + box.clientTop, window.devicePixelRatio);
            table.style.transform = shift ? `translateY(${shift}px)` : '';
            // the header stays at the top of the box when the table is shifted up past it (the box is lower than the Levels card)
            const stuck = headerStick(shift);
            if (table.tHead) table.tHead.style.transform = stuck ? `translateY(${stuck}px)` : '';
        };
        const schedule = () => { if (!frame) frame = requestAnimationFrame(align); };
        alignNow.current = schedule;

        const toBottom = () => { a.scrollTop = a.scrollHeight - a.clientHeight; };
        const onScroll = () => {
            if (userScrolls.current) stickBottom.current = open && atBottom(a.scrollTop, a.scrollHeight, a.clientHeight);
            schedule();
        };
        const userInput = () => { userScrolls.current = true; };
        const onValuesWheel = (e: WheelEvent) => {
            if (!wide(a) || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
            userScrolls.current = true;
            a.scrollTop += wheelPixels(e.deltaY, e.deltaMode, a.clientHeight);
        };
        // sizes: the sidebar (window resize), the Levels card (rows), the Values box and its sliding wrapper (open animation)
        // (the first call only reports the sizes at the start: no jump then, it would cut the smooth slide of the opening short)
        let initial = true;
        const sizes = new ResizeObserver((entries) => {
            if (initial) { initial = false; schedule(); return; }
            if (stickBottom.current && wide(a) && entries.some((en) => en.target === a || en.target === head.parentElement)) toBottom();
            schedule();
        });
        const watched = [a, head.parentElement, box, box.parentElement, table].filter((el): el is HTMLElement => el != null);
        watched.forEach((el) => sizes.observe(el));
        a.addEventListener('scroll', onScroll, { passive: true });
        const inputs = ['wheel', 'keydown', 'pointerdown', 'touchstart'] as const;
        inputs.forEach((t) => a.addEventListener(t, userInput, { passive: true }));
        box.addEventListener('wheel', onValuesWheel, { passive: true });
        window.addEventListener('resize', schedule);
        align();
        return () => {
            if (frame) cancelAnimationFrame(frame);
            alignNow.current = () => undefined;
            sizes.disconnect();
            a.removeEventListener('scroll', onScroll);
            inputs.forEach((t) => a.removeEventListener(t, userInput));
            box.removeEventListener('wheel', onValuesWheel);
            window.removeEventListener('resize', schedule);
        };
    }, [shown, open]);

    // Opening Values: slide the sidebar to its bottom with the slide of Values (instant on the first draw, e.g. a reload with
    // Values open, and for reduced motion); follow every frame of the slide. Closing leaves the sidebar where it is.
    const firstRun = useRef(true);
    useEffect(() => {
        const a = aside.current;
        const first = firstRun.current;
        if (shown) firstRun.current = false;
        stickBottom.current = false;
        if (!shown || !a || !wide(a)) return;
        let until = performance.now() + SLIDE_MS;
        let frame = 0;
        const follow = () => { alignNow.current(); frame = performance.now() < until ? requestAnimationFrame(follow) : 0; };
        frame = requestAnimationFrame(follow);
        if (open) {
            stickBottom.current = true;
            userScrolls.current = false;
            const reduce = prefersReducedMotion();
            a.scrollTo({ top: a.scrollHeight - a.clientHeight, behavior: first || reduce ? 'auto' : 'smooth' });
        }
        return () => { until = 0; if (frame) cancelAnimationFrame(frame); };
    }, [shown, open]);

    return { aside, levelsHead, valuesBox, valuesTable };
}
