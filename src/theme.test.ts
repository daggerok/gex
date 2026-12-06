/// <reference types="bun" />
/// <reference types="node" />
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { translations } from './i18n'
const en = translations.en;
import { loadSettings, SETTINGS_KEY } from './settings-store';
import { DEFAULT_THEME_MODE, isDarkTheme, isThemeMode, modeFromStorageEvent, nextThemeMode, normalizeThemeMode, themeIcon, themeTitle, themeTitleKey } from './theme';

describe('theme modes (the values of the theme-modes plan)', () => {
    test('cycles light -> dark -> system -> light', () => {
        expect(['light', 'dark', 'system'].map((m) => nextThemeMode(m as 'light'))).toEqual(['dark', 'system', 'light']);
    });
    test('dark only for dark, or system when the OS is dark', () => {
        expect([isDarkTheme('light', true), isDarkTheme('dark', false), isDarkTheme('system', true), isDarkTheme('system', false)]).toEqual([false, true, true, false]);
    });
    test('the icon is the theme in use, system shows the current one with an A', () => {
        expect(themeIcon('light', true)).toEqual({ icon: '☀', auto: false });
        expect(themeIcon('dark', false)).toEqual({ icon: '🌙', auto: false });
        expect(themeIcon('system', true)).toEqual({ icon: '🌙', auto: true });
        expect(themeIcon('system', false)).toEqual({ icon: '☀', auto: true });
    });
    test('the title names the mode in use and what a click does; the English dictionary says the same sentences', () => {
        const cases = [['light', false], ['dark', false], ['system', true], ['system', false]] as const;
        expect(cases.map(([m, d]) => themeTitle(m, d))).toEqual([
            'Light theme. Click: dark theme',
            'Dark theme. Click: system theme',
            'System theme, now dark. Click: light theme',
            'System theme, now light. Click: light theme',
        ]);
        for (const [m, d] of cases) expect(en[themeTitleKey(m, d)]).toBe(themeTitle(m, d));
    });
    test('a stored value: system by default, junk, the old values and a missing field read as system', () => {
        expect(DEFAULT_THEME_MODE).toBe('system');
        expect(['light', 'dark', 'system'].map(normalizeThemeMode)).toEqual(['light', 'dark', 'system']);
        expect([undefined, null, 'auto', 'true', 1, ''].map(normalizeThemeMode)).toEqual(['system', 'system', 'system', 'system', 'system', 'system']);
        expect(['light', 'dark', 'system', 'auto', null].map(isThemeMode)).toEqual([true, true, true, false, false]);
    });
    test('another tab: the mode of its record, other keys ignored, a removed or broken record means system', () => {
        const e = (key: string | null, newValue: string | null) => modeFromStorageEvent({ key, newValue }, SETTINGS_KEY);
        expect(e(SETTINGS_KEY, JSON.stringify({ theme: 'dark', language: 'ru' }))).toBe('dark');
        expect(e('other', JSON.stringify({ theme: 'dark' }))).toBeNull();
        expect(e(SETTINGS_KEY, null)).toBe('system');
        expect(e(SETTINGS_KEY, 'not json')).toBe('system');
        expect(e(SETTINGS_KEY, JSON.stringify({ language: 'ru' }))).toBe('system');
    });
});

describe('the pre-paint script of index.html = the app', () => {
    const html = readFileSync(join(__dirname, 'index.html'), 'utf8');
    const boot = html.match(/<script id="theme-boot">([\s\S]*?)<\/script>/)![1]!;
    test('the boot script reads the key settings-store saves under (a version bump would silently break the pre-paint)', () => {
        expect(SETTINGS_KEY).toBe('gex.settings.v5');
        expect(boot).toContain(`'${SETTINGS_KEY}'`);
    });
    test('the same look as settings-store loadSettings for every stored record x OS dark and light', () => {
        const records = [null, '{}', 'not json', '{"theme":"light"}', '{"theme":"dark"}', '{"theme":"system"}', '{"theme":"junk"}', '{"theme":"auto"}', '{"theme":true}'];
        let n = 0;
        for (const stored of records) {
            for (const sys of [false, true]) {
                const classes = new Set<string>();
                const dataset: Record<string, string> = {};
                const style: Record<string, string> = {};
                const localStorage = { getItem: (k: string) => (k === SETTINGS_KEY ? stored : null), setItem() {}, removeItem() {} };
                const document = { documentElement: { classList: { toggle: (c: string, on: boolean) => (on ? classes.add(c) : classes.delete(c)) }, style, dataset } };
                new Function('localStorage', 'window', 'document', boot)(localStorage, { matchMedia: () => ({ matches: sys }) }, document);
                const saved = globalThis as { localStorage?: unknown };
                const before = saved.localStorage;
                saved.localStorage = localStorage;
                const mode = loadSettings().theme;
                saved.localStorage = before;
                const dark = isDarkTheme(mode, sys);
                expect(classes.has('dark')).toBe(dark);
                expect(dataset.themeMode).toBe(mode);
                expect(style.colorScheme).toBe(dark ? 'dark' : 'light');
                n++;
            }
        }
        expect(n).toBe(18);
    });
    test('a storage or matchMedia that throws leaves system', () => {
        const dataset: Record<string, string> = {};
        const document = { documentElement: { classList: { toggle() {} }, style: {}, dataset } };
        new Function('localStorage', 'window', 'document', boot)({ getItem() { throw new Error('blocked'); } }, { matchMedia() { throw new Error('none'); } }, document);
        expect(dataset.themeMode).toBe('system');
    });
});
