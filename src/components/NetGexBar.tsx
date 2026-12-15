/// <reference lib="esnext" />
import * as React from 'react';
import { Rectangle, type BarShapeProps } from 'recharts';
import { barRect } from '../bar-width';

/**
 * The shape of a Net GEX bar: recharts' own rectangle, `widthOf(strike)` wide around the strike (the strike's own step, so
 * bars are wider where strikes are further apart; null = recharts' width). An explicit
 * `barSize` cannot do this: recharts caps it at 0.9 of its band, and its band is the smallest gap between two strikes
 * (an adjusted strike 0.22 away made every bar a sliver). With a custom shape recharts no longer drops the empty half of
 * the pos / neg stack, so a zero-height bar draws nothing here.
 */
export function netGexBarShape(widthOf: (strike: number) => number | null): (props: BarShapeProps) => React.ReactElement | null {
    return function NetGexBar(props: BarShapeProps) {
        if (!props.height || !Number.isFinite(props.x) || !Number.isFinite(props.width)) return null;
        const strike = (props as { payload?: { strike?: unknown } }).payload?.strike;
        const r = barRect(props.x, props.width, typeof strike === 'number' ? widthOf(strike) : null);
        return <Rectangle x={r.x} y={props.y} width={r.width} height={props.height} fill={props.fill} />;
    };
}
