/// <reference types="bun" />
/// <reference types="node" />
import { describe, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const repo = join(__dirname, '..');
// the scripts a person runs by hand, as `./scripts/...` (owner 2026-12-24)
const SCRIPTS = ['data-local.ts', 'status.ts', 'backtest-backup.ts', 'tv/session.ts', 'tv/check.ts', 'tv/futures.ts'];

describe('scripts run directly', () => {
    test('each one is executable and starts bun without .env loading', () => {
        for (const s of SCRIPTS) {
            const path = join(repo, 'scripts', s);
            expect(statSync(path).mode & 0o111).not.toBe(0);
            expect(readFileSync(path, 'utf8').split('\n')[0]).toBe('#!/usr/bin/env -S bun --no-env-file');
        }
    });

    test('started from another folder, its .env is not read', () => {
        const dir = mkdtempSync(join(tmpdir(), 'gex-direct-'));
        try {
            writeFileSync(join(dir, '.env'), 'GEX_DATA_HOME=/from-a-foreign-env\n');
            const env: Record<string, string | undefined> = { ...process.env };
            delete env.GEX_DATA_HOME;
            const out = execFileSync(join(repo, 'scripts', 'data-local.ts'), ['status'], { cwd: dir, env, encoding: 'utf8' });
            expect(out).not.toContain('from-a-foreign-env');
            expect(out).toContain('schedule');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
