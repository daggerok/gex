/// <reference lib="esnext" />
import type { ThemeMode } from './types';

// ============================================================================
// THEME MODES (pure rules, pattern theme-toggle: copy of the accounts module in the gex words)
// ============================================================================
// light -> dark -> system -> light. system ("Auto") follows the OS setting live and carries an "A" on the icon; the icon is the
// theme in use. The mode lives in the settings record (`theme` of SETTINGS_KEY), the inline script of index.html repeats
// isDarkTheme(normalizeThemeMode(record.theme), ...) before the first paint; theme.test.ts keeps both in step
export const THEME_MODES: readonly ThemeMode[] = ['light', 'dark', 'system'];
export const DEFAULT_THEME_MODE: ThemeMode = 'system';
export const DARK_QUERY = '(prefers-color-scheme: dark)';

export const isThemeMode = (v: unknown): v is ThemeMode => typeof v === 'string' && (THEME_MODES as readonly string[]).indexOf(v) >= 0;
/** a stored value as a mode; anything else (also a missing field) is system */
export const normalizeThemeMode = (v: unknown): ThemeMode => (isThemeMode(v) ? v : DEFAULT_THEME_MODE);
export const nextThemeMode = (m: ThemeMode): ThemeMode => (m === 'light' ? 'dark' : m === 'dark' ? 'system' : 'light');
export const isDarkTheme = (m: ThemeMode, systemDark: boolean): boolean => (m === 'system' ? systemDark : m === 'dark');

/** The icon is the theme in use: a sun for light, a moon for dark, and for system the one the system shows now with an "A" badge */
export const themeIcon = (m: ThemeMode, systemDark: boolean): { icon: string; auto: boolean } =>
    m === 'system' ? { icon: systemDark ? '🌙' : '☀', auto: true } : { icon: m === 'dark' ? '🌙' : '☀', auto: false };

/** The title sentence (English): it names the mode in use and what a click does. The app shows it through t(themeTitleKey(...)) */
export const themeTitle = (m: ThemeMode, systemDark: boolean): string =>
    m === 'light'
        ? 'Light theme. Click: dark theme'
        : m === 'dark'
            ? 'Dark theme. Click: system theme'
            : `System theme, now ${systemDark ? 'dark' : 'light'}. Click: light theme`;
export const themeTitleKey = (m: ThemeMode, systemDark: boolean): string =>
    m === 'light' ? 'theme.titleLight' : m === 'dark' ? 'theme.titleDark' : systemDark ? 'theme.titleSystemDark' : 'theme.titleSystemLight';

/** Another tab saved the settings record: the mode in it (system when the record or the field is missing or broken); null for another key. Never written back */
export function modeFromStorageEvent(e: { key: string | null; newValue: string | null }, settingsKey: string): ThemeMode | null {
    if (e.key !== settingsKey) return null;
    try { return normalizeThemeMode((JSON.parse(e.newValue ?? 'null') as { theme?: unknown } | null)?.theme); } catch { return DEFAULT_THEME_MODE; }
}
