import * as React from 'react';
import { useEffect, useRef } from 'react';

/** One running drag: `move` gets the pixels from the press point (right and down are positive), `end` keeps the result */
export interface AxisDrag {
    move: (dx: number, dy: number) => void;
    end: () => void;
}

const DOUBLE_TAP_MS = 350;
const TAP_SLOP_PX = 4;

/**
 * An invisible strip over the numbers of a chart axis: dragging it stretches or squeezes that axis like on TradingView, a
 * double click (or a double tap) resets it. Mouse, pen and finger all come as pointer events; a press here never reaches the
 * chart's own drag, long press and pinch handlers.
 */
export const AxisDragZone: React.FC<{
    axis: 'x' | 'y';
    name: string;
    style: React.CSSProperties;
    /** false while the chart itself is dragged, so its mouse up still lands on the chart */
    enabled: boolean;
    onStart: () => AxisDrag | null;
    onReset: () => void;
}> = ({ axis, name, style, enabled, onStart, onReset }) => {
    const ref = useRef<HTMLDivElement>(null);
    const drag = useRef<{ x: number; y: number; moved: boolean; run: AxisDrag } | null>(null);
    const lastTap = useRef(-Infinity);
    // The chart box listens natively, React's stopPropagation would come too late for it
    useEffect(() => {
        const el = ref.current;
        if (!el) return;
        const stop = (e: Event) => e.stopPropagation();
        el.addEventListener('touchstart', stop, { passive: true });
        return () => el.removeEventListener('touchstart', stop);
    }, []);
    const finish = (e: React.PointerEvent) => {
        const d = drag.current;
        if (!d) return;
        drag.current = null;
        d.run.end();
        if (e.type !== 'pointerup' || e.pointerType !== 'touch' || d.moved) return;
        if (e.timeStamp - lastTap.current < DOUBLE_TAP_MS) { lastTap.current = -Infinity; onReset(); }
        else lastTap.current = e.timeStamp;
    };
    return (
        <div
            ref={ref}
            data-axis-drag={name}
            className={'absolute z-10 touch-none select-none ' + (axis === 'x' ? 'cursor-ew-resize' : 'cursor-ns-resize') + (enabled ? '' : ' pointer-events-none')}
            style={style}
            onPointerDown={(e) => {
                if (e.button !== 0 || e.ctrlKey || !e.isPrimary) return;
                const run = onStart();
                if (!run) return;
                e.currentTarget.setPointerCapture(e.pointerId);
                drag.current = { x: e.clientX, y: e.clientY, moved: false, run };
            }}
            onPointerMove={(e) => {
                const d = drag.current;
                if (!d || !e.isPrimary) return;
                const dx = e.clientX - d.x;
                const dy = e.clientY - d.y;
                if (!d.moved && Math.abs(axis === 'x' ? dx : dy) < TAP_SLOP_PX) return;
                d.moved = true;
                d.run.move(dx, dy);
            }}
            onPointerUp={finish}
            onPointerCancel={finish}
            onDoubleClick={(e) => { e.stopPropagation(); onReset(); }}
        />
    );
};
