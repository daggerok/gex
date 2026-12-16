/// <reference lib="esnext" />
import * as React from 'react';
import { Rectangle, type BarShapeProps } from 'recharts';
import { barRect } from '../bar-width';

/**
 * The shape of a Net GEX bar: recharts' own rectangle, `barPx` wide around the strike (null = recharts' width). An explicit
 * `barSize` cannot do this: recharts caps it at 0.9 of its band, and its band is the smallest gap between two strikes
 * (an adjusted strike 0.22 away made every bar a sliver). With a custom shape recharts no longer drops the empty half of
 * the pos / neg stack, so a zero-height bar draws nothing here.
 */
export function netGexBarShape(barPx: number | null): (props: BarShapeProps) => React.ReactElement | null {
    return function NetGexBar(props: BarShapeProps) {
        if (!props.height || !Number.isFinite(props.x) || !Number.isFinite(props.width)) return null;
        const r = barRect(props.x, props.width, barPx);
        return <Rectangle x={r.x} y={props.y} width={r.width} height={props.height} fill={props.fill} />;
    };
}
