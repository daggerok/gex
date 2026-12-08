/// <reference lib="esnext" />

// ============================================================================
// Rules (pure) of the agreement between the GEX sidebar Levels card and the Values table under the chart, from `lg` up
// (src/use-levels-values-sync.ts applies them). Owner 2026-12-07: "levels should not go inside values table, all should be
// like it was before, but levels must be scrolled up if we open values table, so they will be in agreement with values".
// The sidebar (`<aside>`) is the ONE vertical scroller: Values does not scroll up and down by itself, its table is shifted
// (translateY) so its header and every row sit at the top of the matching Levels row, and a wheel over Values scrolls the
// sidebar. Opening Values slides the sidebar to its bottom, where the whole Levels card is in view.
// ============================================================================

/**
 * The shift of the Values table that puts its header at the top of the Levels header: the Levels header top minus the top
 * of the Values table without a shift (the content top of its box), rounded to whole device pixels so the text stays sharp.
 */
export function valuesShift(levelsHeadTop: number, valuesContentTop: number, devicePixelRatio = 1): number {
    const dpr = devicePixelRatio > 0 ? devicePixelRatio : 1;
    return Math.round((levelsHeadTop - valuesContentTop) * dpr) / dpr;
}

/**
 * How far the Values header is moved back down inside the shifted table so it stays at the top of its box: the part of an
 * upward shift, 0 when the table is not shifted up.
 */
export function headerStick(shift: number): number {
    return shift < 0 ? -shift : 0;
}

/** True when a scroller is at its bottom (1 px of slack for the browser's rounding). */
export function atBottom(scrollTop: number, scrollHeight: number, clientHeight: number): boolean {
    return scrollHeight - clientHeight - scrollTop <= 1;
}

/** WheelEvent.deltaMode */
const DOM_DELTA_LINE = 1;
const DOM_DELTA_PAGE = 2;
/** One wheel line in px, the browser's usual value. */
const LINE_PX = 16;

/** The pixels a wheel step scrolls: deltaY as is in pixel mode, times a line (16 px) or a page (the scroller height). */
export function wheelPixels(deltaY: number, deltaMode: number, pageHeight: number): number {
    if (deltaMode === DOM_DELTA_LINE) return deltaY * LINE_PX;
    if (deltaMode === DOM_DELTA_PAGE) return deltaY * pageHeight;
    return deltaY;
}
