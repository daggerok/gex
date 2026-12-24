#!/usr/bin/env bun
/// <reference types="bun" />
/// <reference types="node" />
/**
 * bun run live - the one command for working with the app live: it checks the TradingView session, renews it when it is
 * missing or expired, then starts the app and the local proxy together (the same as `bun run all`). Ctrl+C stops both.
 *
 * 1. `tv:check` (one status line). "no session" or "session expired" -> `tv:session` imports the session from Chrome (macOS may
 *    ask once for the Keychain item "Chrome Safe Storage"), then `tv:check` again
 * 2. Any other status (no CME entitlement, 10 min delayed, rate limited, error) is shown and does not stop the start: only
 *    the futures need the live session, stocks and indices work without it
 * 3. `bun run all`: port pre-check, then the app (APP_PORT or 1234) and the proxy (PORT or 8787) in parallel
 */
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';

export type CheckAction = 'start' | 'renew-session';

/** What to do after `tv:check`, from its first output line (its exit code is 0 only for "ok"). Pure, for tests. */
export function actionAfterCheck(firstLine: string): CheckAction {
    const s = firstLine.trim();
    return s.startsWith('no session') || s.startsWith('session expired') ? 'renew-session' : 'start';
}

const ROOT = join(dirname(__filename), '..');

function runCheck(): { status: number; firstLine: string } {
    const r = spawnSync('bun', ['scripts/tv/check.ts'], { cwd: ROOT, encoding: 'utf8' });
    const out = (r.stdout || '').trim();
    if (out) console.log(out);
    return { status: r.status ?? 1, firstLine: out.split('\n')[0] ?? '' };
}

function main(): void {
    let check = runCheck();
    if (check.status !== 0 && actionAfterCheck(check.firstLine) === 'renew-session') {
        console.log('live: renewing the TradingView session from Chrome (./scripts/tv/session.ts)');
        const s = spawnSync('bun', ['scripts/tv/session.ts'], { cwd: ROOT, stdio: 'inherit' });
        if (s.status === 0) check = runCheck();
        else console.log('live: the session was not renewed, futures stay off, the rest works');
    }
    if (check.status !== 0) console.log('live: TradingView live mode is not ready (see above); starting the app and the proxy anyway');
    const all = spawnSync('bun', ['run', 'all'], { cwd: ROOT, stdio: 'inherit' });
    process.exitCode = all.status ?? 0;
}

if (require.main === module) main();
