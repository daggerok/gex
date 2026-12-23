/// <reference types="bun" />
/// <reference types="node" />
import { describe, expect, test } from 'bun:test';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { nextChecked, switchState } from './chip-switch';
import { ChipSwitch } from './components/ChipSwitch';

const noop = () => undefined;

describe('nextChecked', () => {
    test('a click flips on and off', () => {
        expect(nextChecked(false)).toBe(true);
        expect(nextChecked(true)).toBe(false);
    });
    test('a click on mixed turns it on, whatever checked says', () => {
        expect(nextChecked(false, true)).toBe(true);
        expect(nextChecked(true, true)).toBe(true);
    });
});

describe('switchState', () => {
    test('mixed wins over checked', () => {
        expect(switchState(false)).toBe('off');
        expect(switchState(true)).toBe('on');
        expect(switchState(false, true)).toBe('mixed');
        expect(switchState(true, true)).toBe('mixed');
    });
});

describe('ChipSwitch markup', () => {
    test('nested: the track is the switch button, named by aria-label', () => {
        const html = renderToStaticMarkup(React.createElement(ChipSwitch, { checked: true, onChange: noop, label: 'Show GEX split' }));
        expect(html).toStartWith('<button type="button" role="switch" aria-checked="true" aria-label="Show GEX split" data-chip-switch=""');
        expect(html).toContain('bg-current/30');
        expect(html).toContain('left-[calc(100%-0.6875rem)]');
        expect(html).not.toContain('disabled');
    });
    test('standalone: the whole pill is the switch, the track is decoration', () => {
        const html = renderToStaticMarkup(React.createElement(ChipSwitch, { checked: false, onChange: noop, className: 'row' }, 'VIX pricing'));
        expect(html).toStartWith('<button type="button" role="switch" aria-checked="false"');
        expect(html).not.toContain('aria-label');
        expect(html).toContain('<span aria-hidden="true" data-switch-track=""');
        expect(html).toContain('row');
        expect(html).toContain('VIX pricing</button>');
        expect(html).toContain('left-[0.1875rem]');
    });
    test('mixed: knob in the middle, data-mixed, aria-checked stays false', () => {
        const html = renderToStaticMarkup(React.createElement(ChipSwitch, { checked: true, mixed: true, onChange: noop }, 'All'));
        expect(html).toContain('aria-checked="false"');
        expect(html).toContain('data-mixed=""');
        expect(html).toContain('bg-current/15');
        expect(html).toContain('left-[calc(50%-0.25rem)]');
    });
    test('disabled: the attribute, 50% opacity, not-allowed', () => {
        const html = renderToStaticMarkup(React.createElement(ChipSwitch, { checked: false, disabled: true, onChange: noop }, 'Off'));
        expect(html).toContain('disabled=""');
        expect(html).toContain('opacity-50');
        expect(html).toContain('cursor-not-allowed');
        expect(html).not.toContain('cursor-pointer');
    });
});
