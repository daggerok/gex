/// <reference lib="esnext" />

// ============================================================================
// The rules of the on/off switch (components/ChipSwitch.tsx), kept out of the component so they have a unit test
// (patterns/switch-toggle). A "mixed" switch is a "select all" where only some are selected: the knob sits in the
// middle, and a click or Space turns it ON (selects all), like the All pill of the investments family.
// ============================================================================

export type SwitchState = 'on' | 'mixed' | 'off';

/** What the switch shows: mixed wins over checked. */
export const switchState = (checked: boolean, mixed = false): SwitchState => (mixed ? 'mixed' : checked ? 'on' : 'off');

/** The value a click (or Space, or Enter) asks for: mixed -> on, otherwise the opposite of `checked`. */
export const nextChecked = (checked: boolean, mixed = false): boolean => (mixed ? true : !checked);
