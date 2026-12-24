#!/usr/bin/env bun
/// <reference types="node" />
/// <reference types="bun" />
/**
 * Where the TradingView data of stocks and indices (`stocks.ts`, `./scripts/data-local.ts run partial --tradingview`) may go: only the
 * gitignored `dist/` of this checkout, never `api/`, so it cannot be committed, pushed or published. `writeLocal` is the only
 * writer of that mode and refuses every other place. Only the separate step `--publish` (publish.ts, the owner's decision of
 * 2026-12-23) copies a finished round into `api/` of the runner worktree.
 *
 * Each file is written twice: `dist/api/<kind>/<SYM>.json`, the one the dev server serves, and a copy in
 * `dist/tradingview/<kind>/`. Starting the app (`preserve`) copies `api/` over `dist/api/`; right after it
 * `bun scripts/tv/local-files.ts` puts the copies back that are newer than the file from `api/`. `bun run build` does not:
 * a build holds the files of `api/` only.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { writeFileAtomic } from '../history-archive';

const REPO_ROOT = join(__dirname, '..', '..');
export const DIST_DIR = join(REPO_ROOT, 'dist');
/** The folder inside `dist/` with the copies, the pause after a rate limit and the lock. */
export const LOCAL_DIR = 'tradingview';
export const LOCAL_KINDS = ['options', 'charts'] as const;
export type LocalKind = (typeof LOCAL_KINDS)[number];
/** The futures chains, `futures/<ROOT>.json`: api/options/ES.json is the Eversource stock. */
export const FUTURES_KIND = 'futures';
/** Yahoo's name of the front future, the file of its candles: ES -> ES=F. */
export const futuresChartSymbol = (root: string): string => `${root}=F`;

const inside = (dir: string, path: string): boolean => {
    const rel = relative(dir, path);
    return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
};

/** Throws unless `path` is inside `dist` and `dist` is this checkout's `dist/` (or a folder outside the checkout: tests). */
export function assertLocal(path: string, dist: string = DIST_DIR): void {
    const target = resolve(path);
    const root = resolve(dist);
    const repo = resolve(REPO_ROOT);
    if (!inside(root, target) || target === root || (inside(repo, target) && !inside(join(repo, 'dist'), target))) {
        throw new Error(`refused: TradingView data stays in dist/, not ${path}`);
    }
}

/** Write one file of the local mode; the folder is checked again after links are resolved (`dist` linked to `api`). */
export function writeLocal(path: string, text: string, dist: string = DIST_DIR): void {
    assertLocal(path, dist);
    mkdirSync(dirname(path), { recursive: true });
    const real = realpathSync(dirname(path));
    const repo = realpathSync(REPO_ROOT);
    if (!inside(realpathSync(dist), real) || (inside(repo, real) && !inside(join(repo, 'dist'), real))) throw new Error(`refused: ${path} leads out of dist/`);
    writeFileAtomic(path, text);
}

/** The served file and its copy. */
export function saveLocal(kind: LocalKind, symbol: string, text: string, dist: string = DIST_DIR): void {
    if (!/^[A-Z0-9][A-Z0-9.-]*(=F)?$/.test(symbol)) throw new Error(`refused: not a ticker: ${symbol}`);
    writeLocal(join(dist, LOCAL_DIR, kind, `${symbol}.json`), text, dist);
    writeLocal(join(dist, 'api', kind, `${symbol}.json`), text, dist);
}

/** The `updated` stamp near the start of a cache file as epoch ms, null when there is none. */
export function updatedOf(text: string): number | null {
    const t = Date.parse(/"updated":\s*"([^"]+)"/.exec(text.slice(0, 500))?.[1] ?? '');
    return Number.isNaN(t) ? null : t;
}

/** Put back every copy that is newer than the served file (or whose served file is missing); the number put back. */
export function restoreLocal(dist: string = DIST_DIR): number {
    let restored = 0;
    for (const kind of [...LOCAL_KINDS, FUTURES_KIND]) {
        const dir = join(dist, LOCAL_DIR, kind);
        if (!existsSync(dir)) continue;
        for (const name of readdirSync(dir).filter((n) => n.endsWith('.json'))) {
            const text = readFileSync(join(dir, name), 'utf8');
            const mine = updatedOf(text);
            const served = join(dist, 'api', kind, name);
            const theirs = existsSync(served) ? updatedOf(readFileSync(served, 'utf8')) : null;
            if (mine == null || (theirs != null && theirs >= mine)) continue;
            writeLocal(served, text, dist);
            restored++;
        }
    }
    return restored;
}

if (require.main === module) {
    const n = restoreLocal();
    if (n) console.log(`local TradingView mode: ${n} newer file(s) put back into dist/api`);
}
