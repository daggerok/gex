/// <reference lib="esnext" />
import * as React from 'react';
import { nextChecked, switchState, type SwitchState } from '../chip-switch';

// ============================================================================
// CHIP SWITCH - the on/off switch of the app (patterns/switch-toggle). Two forms:
//  - nested (no children): a small switch INSIDE a panel chip (ToggleChip's `leading` slot), on the left of the chip's
//    label, while the colour swatches stay on the right. It switches a mode of what the chip shows, not whether it is
//    shown: the Net GEX / Abs GEX view of the Net GEX metric, the line / area display of the Zero GEX level, the % / sigma
//    mode of the Chart tab's Sigma levels. The track is the button (named by `label`); its own click and keys never reach
//    the chip (they would toggle the metric or level)
//  - standalone (with children): the control only switches, so the whole pill is the `role="switch"` button, the track
//    an `aria-hidden` decoration on the left of the children (Settings: VIX futures-priced greeks)
// Both draw in `currentColor`, so they read on an active (accent) chip and on an idle (white or dark) one alike.
// `mixed` = a "select all" where only some are selected: knob in the middle, `aria-checked="false"`, a click turns it on
// (nextChecked in chip-switch.ts). `disabled` = the attribute, 50% opacity, not-allowed, no hover.
//
// StableLabel keeps the chip exactly as wide in both modes: every possible label is laid in the same grid cell and only
// the current one is visible, so the cell is as wide as the widest label and nothing next to the chip moves.
// ============================================================================

const TRACK = 'relative inline-flex h-3.5 w-6 shrink-0 items-center rounded-full border border-current p-0 transition-colors duration-150 ';
const TRACK_BG: Record<SwitchState, string> = { on: 'bg-current/30', mixed: 'bg-current/15', off: 'bg-transparent' };
const KNOB_LEFT: Record<SwitchState, string> = { on: 'left-[calc(100%-0.6875rem)]', mixed: 'left-[calc(50%-0.25rem)]', off: 'left-[0.1875rem]' };
const CURSOR = (disabled: boolean) => (disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer');

const Knob: React.FC<{ state: SwitchState }> = ({ state }) => (
    <span
        aria-hidden="true"
        data-switch-knob=""
        className={'absolute top-1/2 h-2 w-2 -translate-y-1/2 rounded-full bg-current transition-[left] duration-150 motion-reduce:transition-none ' + KNOB_LEFT[state]}
    />
);

export const ChipSwitch: React.FC<{
    checked: boolean;
    onChange: (checked: boolean) => void;
    /** nested form: the accessible name, e.g. "Show GEX split"; no native `title`: the chip's own animated tooltip explains the switch */
    label?: string;
    /** standalone form: the visible label; the whole pill becomes the switch */
    children?: React.ReactNode;
    /** some of a set are on: knob in the middle, a click turns it on */
    mixed?: boolean;
    disabled?: boolean;
    /** standalone form: classes of the pill (border, padding, text colour); hover classes go behind `enabled:` */
    className?: string;
    /** standalone form: classes of the track, e.g. an accent text colour while it is on */
    trackClassName?: string;
    /** standalone form: id of a hint that describes the switch */
    describedBy?: string;
}> = ({ checked, onChange, label, children, mixed = false, disabled = false, className = '', trackClassName = '', describedBy }) => {
    const state = switchState(checked, mixed);
    const common = {
        type: 'button' as const,
        role: 'switch',
        'aria-checked': state === 'on',
        'data-mixed': mixed ? '' : undefined,
        disabled: disabled || undefined,
    };
    if (children === undefined) {
        const stop = (e: React.SyntheticEvent) => e.stopPropagation();
        return (
            <button
                {...common}
                aria-label={label}
                data-chip-switch=""
                onClick={(e) => { e.stopPropagation(); onChange(nextChecked(checked, mixed)); }}
                onMouseDown={stop}
                onKeyDown={stop}
                className={TRACK + CURSOR(disabled) + ' ' + TRACK_BG[state]}
            >
                <Knob state={state} />
            </button>
        );
    }
    return (
        <button
            {...common}
            aria-describedby={describedBy}
            onClick={() => onChange(nextChecked(checked, mixed))}
            className={'flex items-center gap-1.5 text-left ' + CURSOR(disabled) + (className ? ' ' + className : '')}
        >
            <span aria-hidden="true" data-switch-track="" className={TRACK + TRACK_BG[state] + (trackClassName ? ' ' + trackClassName : '')}>
                <Knob state={state} />
            </span>
            {children}
        </button>
    );
};

/** One of several labels, as wide as the widest of them (no layout jump when the label changes). */
export const StableLabel: React.FC<{ value: string; options: readonly string[] }> = ({ value, options }) => (
    <span className="inline-grid">
        {options.map((o) => (
            <span key={o} aria-hidden={o !== value} className={'col-start-1 row-start-1 whitespace-nowrap ' + (o === value ? '' : 'invisible')}>
                {o}
            </span>
        ))}
    </span>
);
