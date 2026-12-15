/// <reference types="bun" />
/// <reference types="node" />
import { beforeEach, describe, expect, test } from 'bun:test';
import type { ZoomRange } from './chart-zoom-store';
import { createRangeMotion, type MotionClock } from './range-motion';

const base: ZoomRange = [0, 100];
let now = 0;
let nextId = 1;
let queue: Array<{ id: number; cb: (t: number) => void }> = [];
let applied: Array<ZoomRange | null> = [];
const clock: MotionClock = {
    now: () => now,
    raf: (cb) => { const id = nextId++; queue.push({ id, cb }); return id; },
    caf: (id) => { queue = queue.filter((q) => q.id !== id); },
};
const run = (t: number) => {
    now = t;
    const due = queue;
    queue = [];
    due.forEach((q) => q.cb(t));
};
const apply = (r: ZoomRange | null) => { applied.push(r); };
const last = () => applied[applied.length - 1];
const expectRange = (r: ZoomRange | null | undefined, expected: [number, number]) => {
    expect(Array.isArray(r)).toBe(true);
    const v = r as ZoomRange;
    expect(v[0]).toBeCloseTo(expected[0], 9);
    expect(v[1]).toBeCloseTo(expected[1], 9);
};

beforeEach(() => { now = 0; nextId = 1; queue = []; applied = []; });

describe('createRangeMotion', () => {
    test('tween glides to the target and ends there', () => {
        const m = createRangeMotion(apply, clock);
        now = 1000;
        m.to([40, 60], base, 180);
        run(1090);
        expect(applied.length).toBe(1);
        expectRange(applied[0], [35, 65]);
        expectRange(m.target(), [40, 60]);
        run(1180);
        expectRange(last(), [40, 60]);
        expect(m.target()).toBe(undefined);
        expect(queue.length).toBe(0);
    });
    test('a new target restarts from the range on screen', () => {
        const m = createRangeMotion(apply, clock);
        now = 1000;
        m.to([40, 60], base, 180);
        run(1090);
        m.to([45, 55], base, 180);
        run(1180);
        expectRange(last(), [43.75, 56.25]);
        run(1270);
        expectRange(last(), [45, 55]);
    });
    test('set applies the last value once per frame', () => {
        const m = createRangeMotion(apply, clock);
        m.set([1, 2]);
        m.set([3, 4]);
        expectRange(m.shown(), [3, 4]);
        expect(applied.length).toBe(0);
        run(16);
        expect(applied.length).toBe(1);
        expectRange(applied[0], [3, 4]);
    });
    test('set stops a tween', () => {
        const m = createRangeMotion(apply, clock);
        m.to([40, 60], base, 180);
        run(90);
        m.set([10, 20]);
        run(100);
        expectRange(last(), [10, 20]);
        expect(m.target()).toBe(undefined);
        expect(queue.length).toBe(0);
    });
    test('flush applies at once and drops the tween', () => {
        const m = createRangeMotion(apply, clock);
        m.to([40, 60], base, 180);
        m.flush([7, 8]);
        expect(applied.length).toBe(1);
        expectRange(applied[0], [7, 8]);
        expect(queue.length).toBe(0);
        expectRange(m.shown(), [7, 8]);
    });
    test('zero duration applies at once', () => {
        const m = createRangeMotion(apply, clock);
        m.to([40, 60], base, 0);
        expect(applied.length).toBe(1);
        expectRange(applied[0], [40, 60]);
        expect(queue.length).toBe(0);
    });
    test('reset glides to the full range and ends as null', () => {
        const m = createRangeMotion(apply, clock, [40, 60]);
        m.to(null, base, 260);
        run(130);
        expectRange(last(), [5, 95]);
        run(260);
        expect(last()).toBe(null);
        expect(m.shown()).toBe(null);
    });
    test('an equal range applies at once', () => {
        const m = createRangeMotion(apply, clock, [40, 60]);
        m.to([40, 60], base, 180);
        expect(applied.length).toBe(1);
        expectRange(applied[0], [40, 60]);
        expect(queue.length).toBe(0);
    });
    test('stop applies nothing more', () => {
        const m = createRangeMotion(apply, clock);
        m.to([40, 60], base, 180);
        m.stop();
        run(90);
        expect(applied.length).toBe(0);
    });
});
