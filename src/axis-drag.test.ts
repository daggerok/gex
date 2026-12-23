/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { AXIS_DRAG_PX_PER_DOUBLE, axisDragScale, dragYZoom } from './axis-drag';
import { Y_ZOOM_MAX, Y_ZOOM_MIN } from './y-zoom';

describe('axis drag', () => {
    test('no move changes nothing, the way back undoes the way there', () => {
        expect(axisDragScale(0)).toBe(1);
        expect(axisDragScale(70) * axisDragScale(-70)).toBeCloseTo(1, 10);
    });
    test('dragging a value axis up stretches, down squeezes', () => {
        expect(dragYZoom(1, -AXIS_DRAG_PX_PER_DOUBLE)).toBeCloseTo(2, 10);
        expect(dragYZoom(2, AXIS_DRAG_PX_PER_DOUBLE)).toBeCloseTo(1, 10);
    });
    test('the vertical zoom stays inside its limits', () => {
        expect(dragYZoom(1, -100000)).toBe(Y_ZOOM_MAX);
        expect(dragYZoom(1, 100000)).toBe(Y_ZOOM_MIN);
    });
});
