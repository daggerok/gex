// Dragging the numbers of an axis of the GEX chart zooms that axis (TradingView way). Pure, unit-tested in axis-drag.test.ts
import { Y_ZOOM_MAX, Y_ZOOM_MIN } from './y-zoom';

/** Dragging an axis this many pixels doubles or halves its zoom */
export const AXIS_DRAG_PX_PER_DOUBLE = 200;

/** The factor of a drag of `px` pixels: above 1 for a positive one, its inverse for the same way back */
export function axisDragScale(px: number): number {
    return 2 ** (px / AXIS_DRAG_PX_PER_DOUBLE);
}

/** The vertical zoom factor after dragging a value axis by `dy` pixels from factor `k`: up stretches, down squeezes */
export function dragYZoom(k: number, dy: number): number {
    return Math.min(Y_ZOOM_MAX, Math.max(Y_ZOOM_MIN, k * axisDragScale(-dy)));
}
