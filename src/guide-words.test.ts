/// <reference types="bun" />
/// <reference lib="esnext" />
import { expect, test } from 'bun:test';
import { GUIDE_TOPICS, guideGroups } from './guide-words';
import { LANGUAGES, translate, translations } from './i18n';
import { ALL_LEVEL_KEYS } from './level-prefs';
import { GEX_METRICS } from './metric-prefs';

/** a translator that records every key it was asked for and has no line in `lang` */
const recording = (lang: 'en' | 'ru') => {
    const missing: string[] = [];
    const tr = (key: string) => {
        if (translations[lang][key] === undefined) missing.push(key);
        return translate(key, lang);
    };
    return { tr, missing };
};

test('every topic of the Guide has its title and paragraphs in English and Russian', () => {
    const ids = GUIDE_TOPICS.map((g) => g.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThanOrEqual(8);
    expect(ids.length).toBeLessThanOrEqual(15);
    expect(ids[ids.length - 1]).toBe('advice');
    for (const lang of LANGUAGES) {
        const { tr, missing } = recording(lang);
        GUIDE_TOPICS.forEach((g) => [g.title, ...g.body].forEach(tr));
        expect(missing).toEqual([]);
    }
});

test('the reference is read from the definitions: every level, metric, Board and Desk column, in both languages', () => {
    for (const lang of LANGUAGES) {
        const { tr, missing } = recording(lang);
        const groups = guideGroups(tr);
        expect(missing).toEqual([]);
        const byId = Object.fromEntries(groups.map((g) => [g.id, g]));
        expect(groups.map((g) => g.id)).toEqual(['levels', 'metrics', 'board', 'desk']);
        expect(byId.levels.entries.map((e) => e.key)).toEqual(ALL_LEVEL_KEYS);
        expect(byId.metrics.entries.map((e) => e.key)).toEqual([...GEX_METRICS, 'netGexSplit']);
        expect(byId.board.entries.length).toBe(14);
        expect(byId.desk.entries.map((e) => e.key)).toEqual(['openInterest', 'volume', 'iv', 'delta', 'gamma', 'theta', 'vega', 'rho', 'lambda', 'vanna', 'vomma', 'charm', 'speed', 'zomma', 'color', 'bid', 'mid', 'ask']);
        for (const g of groups) for (const e of g.entries) {
            expect(e.name.length).toBeGreaterThan(0);
            expect(e.text.length).toBeGreaterThan(10);
        }
    }
    const en = guideGroups((k) => translate(k, 'en'));
    expect(en[0].entries.find((e) => e.key === 'gammaFlip')?.name).toBe('Gamma Flip');
    expect(en[3].entries.find((e) => e.key === 'gamma')?.text).toBe('How much delta changes for a $1 move of the underlying; GEX is computed from it');
});
