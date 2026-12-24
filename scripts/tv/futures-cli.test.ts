/// <reference types="node" />
/// <reference types="bun" />
// Ctrl-C of `tv:futures --watch`: the real CLI in its own process against a local fake TradingView (fake-tv.ts), no
// session and no request leaves the machine.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { startFakeTv, type FakeTv } from './fake-tv';

const DIR = join(__dirname, '..', '..', '.temp', `futures-cli-test-${process.pid}`);
let fake: FakeTv;

beforeAll(() => {
    fake = startFakeTv({ ES: { continuous: 'CME_MINI:ES1!', front: 'ESZ2026', forward: 7000, strikeStep: 50, families: ['E1A'], dates: 2 } });
    mkdirSync(DIR, { recursive: true });
});

afterAll(() => {
    fake.close();
    rmSync(DIR, { recursive: true, force: true });
});

describe('tv:futures --watch', () => {
    test('Ctrl-C between two rewrites prints "watch: stopped", exits 0 and returns at once', async () => {
        const child = Bun.spawn([process.execPath, join(__dirname, 'futures-cli.fixture.ts'), DIR, '--watch', '--interval=60', 'ES'], {
            env: { ...process.env, TV_SESSIONID: 'fake-session-for-tests', FAKE_TV_CHART: fake.chartUrl, FAKE_TV_WS: fake.wsUrl, FAKE_TV_SCAN: fake.scanUrl },
            stdout: 'pipe',
            stderr: 'pipe',
        });
        let out = '';
        const read = (async () => {
            const dec = new TextDecoder();
            for await (const chunk of child.stdout) out += dec.decode(chunk, { stream: true });
        })();
        try {
            // the first file comes with the subscription; the next rewrite is an hour away: the process is idle and keeps running
            const deadline = Date.now() + 15_000;
            while (!existsSync(join(DIR, 'ES.json'))) {
                if (Date.now() > deadline || child.exitCode != null) throw new Error(`no first file:\n${out}`);
                await Bun.sleep(20);
            }
            expect(child.exitCode).toBeNull();
            const t0 = Date.now();
            child.kill('SIGINT');
            expect(await child.exited).toBe(0);
            expect(Date.now() - t0).toBeLessThan(2000);
            await read;
            expect(out).toContain('files every 3600 s');
            expect(out.trimEnd().endsWith('watch: stopped')).toBe(true);
        } finally {
            child.kill('SIGKILL');
        }
    }, 30_000);
});
