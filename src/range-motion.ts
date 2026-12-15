/// <reference lib="esnext" />
// Runs the GEX chart's visible strike range: glides (time-based ease-out tween), direct gesture values (one apply per
// frame) and instant jumps. No React, no DOM: the clock is injected, so range-motion.test.ts drives it with fake time.
import type { ZoomRange } from './chart-zoom-store';
import { sameRange, tweenProgress, tweenRange } from './zoom-smooth';

export type MotionClock = { now: () => number; raf: (cb: (t: number) => void) => number; caf: (id: number) => void };

export type RangeMotion = {
    /** the latest range asked for, drawn or about to be (null = the full range) */
    shown: () => ZoomRange | null;
    /** where a running tween ends; undefined when none runs */
    target: () => ZoomRange | null | undefined;
    /** tween from shown() to `target` (null = `base`) in `ms`; 0 or an equal range applies at once */
    to: (target: ZoomRange | null, base: ZoomRange, ms: number) => void;
    /** direct value of a gesture, one apply per frame (the last value wins); stops a tween */
    set: (next: ZoomRange | null) => void;
    /** apply now, drop any pending frame and tween */
    flush: (next: ZoomRange | null) => void;
    /** unmount: cancel timers, apply nothing */
    stop: () => void;
};

export function createRangeMotion(apply: (r: ZoomRange | null) => void, clock: MotionClock, initial: ZoomRange | null = null): RangeMotion {
    let live: ZoomRange | null = initial;
    let frame: number | null = null;
    let anim: { to: ZoomRange | null; id: number } | null = null;
    const cancelTween = () => {
        if (anim) { clock.caf(anim.id); anim = null; }
    };
    const stop = () => {
        if (frame !== null) { clock.caf(frame); frame = null; }
        cancelTween();
    };
    return {
        shown: () => live,
        target: () => (anim ? anim.to : undefined),
        to: (target, base, ms) => {
            stop();
            const from = live ?? base;
            const dest = target ?? base;
            if (!(ms > 0) || sameRange(from, dest)) { live = target; apply(target); return; }
            const start = clock.now();
            const tick = (t: number) => {
                const p = tweenProgress(start, t, ms);
                if (p >= 1) { anim = null; live = target; apply(target); return; }
                live = tweenRange(from, dest, p);
                apply(live);
                if (anim) anim.id = clock.raf(tick);
            };
            anim = { to: target, id: 0 };
            anim.id = clock.raf(tick);
        },
        set: (next) => {
            cancelTween();
            live = next;
            if (frame === null) frame = clock.raf(() => { frame = null; apply(live); });
        },
        flush: (next) => {
            stop();
            live = next;
            apply(next);
        },
        stop,
    };
}
