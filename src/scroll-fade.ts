/// <reference lib="dom" />
/// <reference lib="esnext" />

// ============================================================================
// Content fades out softly where it scrolls under a still edge (workspace pattern scroll-edge-fade, owner 2026-12-25).
// A box that scrolls inside a card or a window is masked itself (index.css, [data-scroll-fade]): any background behind it
// fits. The page of a phone gets a strip under the sticky top bar instead ([data-page-fade]). The marks are set on the
// elements, a scroll renders nothing in React.
// ============================================================================

/** Which edges of a box hide something: a scroll lands on whole pixels, so a rest of a pixel is the end. */
export function scrollFadeEdges(top: number, view: number, full: number): { under: boolean; more: boolean } {
    return { under: top > 1, more: full - view - top > 1 };
}

/** A sticky part of the box: where it is, and the `top` it sticks at (both from the top of the box). `bar`: an expiration bar, it slides OVER the pile. */
export interface StuckPart { top: number; bottom: number; at: number; bar?: boolean }

/** How far below the still edge the fade reaches, px (1rem in index.css). */
const REACH = 16;

/** The height taken by the parts that are really stuck right now: the table head, or the pile of expiration bars of the Desk. */
export function stuckHeight(parts: StuckPart[]): number {
    const pile = parts.reduce((max, p) => (Math.abs(p.top - p.at) < 1.5 ? Math.max(max, p.bottom) : max), 0);
    // the bar of the next section on its way into the pile lies over it: it stays sharp, the fade starts after it
    return parts.reduce((max, p) => (p.bar && pile > 0 && p.top < pile + REACH ? Math.max(max, p.bottom) : max), pile);
}

const STICKY_PARTS = ':scope > table > thead, .od-bar, .od-sub.sticky';

function stuckParts(box: HTMLElement): StuckPart[] {
    const zero = box.getBoundingClientRect().top + box.clientTop;
    return Array.from(box.querySelectorAll<HTMLElement>(STICKY_PARTS)).flatMap((el) => {
        const style = getComputedStyle(el);
        if (style.position !== 'sticky') return [];
        const r = el.getBoundingClientRect();
        return [{ top: r.top - zero, bottom: r.bottom - zero, at: parseFloat(style.top) || 0, bar: el.classList.contains('od-bar') }];
    });
}

function mark(box: HTMLElement): void {
    const style = getComputedStyle(box);
    // a box that scrolls only on a wide window lies open on a phone (the GEX sidebar)
    const scrolls = style.display !== 'contents' && style.overflowY !== 'visible';
    const { under, more } = scrollFadeEdges(box.scrollTop, box.clientHeight, box.scrollHeight);
    const px = (value: string): number => parseFloat(value) || 0;
    const set = (name: string, value: number): void => {
        const text = `${Math.max(0, value)}px`;
        if (box.style.getPropertyValue(name) !== text) box.style.setProperty(name, text);
    };
    set('--stuck-head', scrolls && under ? stuckHeight(stuckParts(box)) : 0);
    // the scrollbars of the box stay sharp
    set('--stuck-foot', box.offsetHeight - box.clientHeight - px(style.borderTopWidth) - px(style.borderBottomWidth));
    set('--bar-w', box.offsetWidth - box.clientWidth - px(style.borderLeftWidth) - px(style.borderRightWidth));
    box.toggleAttribute('data-under', scrolls && under);
    box.toggleAttribute('data-more', scrolls && more);
}

/** Keeps the fade of one box true while it scrolls and while its content changes. As a ref: `ref={watchScrollFade}`, or from an effect. */
export function watchScrollFade(box: HTMLElement | null): (() => void) | undefined {
    if (!box) return undefined;
    let frame = 0;
    const read = (): void => mark(box);
    const later = (): void => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; read(); }); };
    const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(later);
    const watchSizes = (): void => { sizes?.observe(box); for (const child of Array.from(box.children)) sizes?.observe(child); };
    // rows that come and go, and a part that becomes sticky by its class after the scroll
    const changes = typeof MutationObserver === 'undefined' ? null : new MutationObserver((list) => {
        if (list.some((m) => m.type === 'childList' && m.target === box)) watchSizes();
        later();
    });
    box.setAttribute('data-scroll-fade', '');
    box.addEventListener('scroll', read, { passive: true });
    window.addEventListener('resize', later);
    // rows that slide in make the box longer for a moment, and no size changes when they land
    box.addEventListener('animationend', later);
    box.addEventListener('transitionend', later);
    watchSizes();
    changes?.observe(box, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    read();
    return () => {
        if (frame) cancelAnimationFrame(frame);
        box.removeEventListener('scroll', read);
        window.removeEventListener('resize', later);
        box.removeEventListener('animationend', later);
        box.removeEventListener('transitionend', later);
        sizes?.disconnect();
        changes?.disconnect();
    };
}

/** The strip under the sticky top bar while the page itself is scrolled under it (GEX and Chart on a phone). */
export function watchPageFade(bar: HTMLElement | null): (() => void) | undefined {
    if (!bar) return undefined;
    const read = (): void => { bar.toggleAttribute('data-under', window.scrollY > 1); };
    window.addEventListener('scroll', read, { passive: true });
    read();
    return () => window.removeEventListener('scroll', read);
}
