/// <reference lib="esnext" />
/** True when the system asks for less motion (macOS "Reduce motion"): animations then jump to their end at once. */
export function prefersReducedMotion(): boolean {
    return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}
