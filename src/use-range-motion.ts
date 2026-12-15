/// <reference lib="esnext" />
import { useEffect, useRef } from 'react';
import type { ZoomRange } from './chart-zoom-store';
import { createRangeMotion, type RangeMotion } from './range-motion';

/** The GEX chart's range motion (range-motion.ts) on the browser clock, created once per mount and stopped on unmount.
 *  `apply` may change on every render (it is read through a ref); the returned object never changes, so native
 *  listeners registered once keep working. */
export function useRangeMotion(apply: (r: ZoomRange | null) => void): RangeMotion {
    const applyRef = useRef(apply);
    applyRef.current = apply;
    const motionRef = useRef<RangeMotion | null>(null);
    if (motionRef.current === null) {
        motionRef.current = createRangeMotion((r) => applyRef.current(r), {
            now: () => performance.now(),
            raf: (cb) => requestAnimationFrame(cb),
            caf: (id) => cancelAnimationFrame(id),
        });
    }
    const motion = motionRef.current;
    useEffect(() => () => motion.stop(), [motion]);
    return motion;
}
