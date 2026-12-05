/// <reference lib="esnext" />
// Tab and Shift+Tab inside a modal window (components/Modal.tsx): from the last control to the first and back, and a focus
// outside the window comes in. Pure rule, unit-tested in focus-trap.test.ts
// copied from fundamentals src/app/focus.ts (trapIndex), workspace pattern in-app-guide

/** the index to move the focus to, or null when the browser's own step stays inside */
export function trapIndex(count: number, current: number, back: boolean): number | null {
    if (count <= 0) return null;
    if (current < 0) return back ? count - 1 : 0;
    if (back && current === 0) return count - 1;
    if (!back && current === count - 1) return 0;
    return null;
}
