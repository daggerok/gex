/// <reference types="node" />
/// <reference types="bun" />
// --watch keeps the rewrite period apart from everything else (FuturesWatcher.runWatch against a local fake TradingView):
// the first file comes with the subscription, and with a rewrite period of an hour the token is still renewed, a silent
// socket is still dropped and the refresh still works from the spot of now. No fixed sleeps except to count writes.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { TV_SCAN } from './chain';
import { startFakeTv, type FakeTv } from './fake-tv';
import { FuturesWatcher, HOUSEKEEP_MS, SILENT_SOCKET_MS } from './futures';
import { TV_HTTP } from './ws';

const DIR = join(__dirname, '..', '..', '.temp', `futures-watch-test-${process.pid}`);
const saved = { chart: TV_HTTP.chartUrl, ws: TV_HTTP.wsUrl, proWs: TV_HTTP.proWsUrl, scan: TV_SCAN.url, sessionid: process.env.TV_SESSIONID };
let fake: FakeTv;

beforeAll(() => {
    fake = startFakeTv({ ES: { continuous: 'CME_MINI:ES1!', front: 'ESZ2026', forward: 7000, strikeStep: 50, families: ['E1A'], dates: 2 } });
    TV_HTTP.chartUrl = fake.chartUrl;
    TV_HTTP.wsUrl = fake.wsUrl;
    TV_HTTP.proWsUrl = fake.wsUrl;
    TV_SCAN.url = fake.scanUrl;
    process.env.TV_SESSIONID = 'fake-session-for-tests';
    mkdirSync(DIR, { recursive: true });
});

afterAll(() => {
    fake.close();
    TV_HTTP.chartUrl = saved.chart;
    TV_HTTP.wsUrl = saved.ws;
    TV_HTTP.proWsUrl = saved.proWs;
    TV_SCAN.url = saved.scan;
    if (saved.sessionid === undefined) delete process.env.TV_SESSIONID; else process.env.TV_SESSIONID = saved.sessionid;
    rmSync(DIR, { recursive: true, force: true });
});

async function until(cond: () => boolean, what: string, ms = 10_000): Promise<void> {
    const deadline = Date.now() + ms;
    while (!cond()) {
        if (Date.now() > deadline) throw new Error(`timed out: ${what}`);
        await Bun.sleep(10);
    }
}

interface Internals {
    renewAt: number;
    lastRefresh: number;
    busy: boolean;
    sock: { lastFrameAt: number; closed: boolean };
    feeds: { lastSpot: number | null }[];
}

function watch(watchMs: number): { watcher: FuturesWatcher; inside: Internals; logs: string[]; count: (re: RegExp) => number } {
    const logs: string[] = [];
    const watcher = new FuturesWatcher({ roots: ['ES'], once: false, watchMs, refreshMs: 600_000, help: false }, { log: (l) => logs.push(l) },
        { dir: DIR, distDir: null, batchPauseMs: 5, batchTimeoutMs: 3000, tickMs: 20 });
    return { watcher, inside: watcher as unknown as Internals, logs, count: (re) => logs.filter((l) => re.test(l)).length };
}

const WROTE = /^ES +wrote /;

describe('tv:futures --watch timers', () => {
    test('a rewrite period of an hour: one file at once, and token, socket and refresh do not wait for it', async () => {
        const { watcher, inside, logs, count } = watch(3_600_000);
        try {
            await watcher.runWatch();
            await until(() => count(WROTE) === 1, 'the first file');
            expect(logs.findIndex((l) => WROTE.test(l))).toBeGreaterThan(logs.findIndex((l) => /^ES: subscribed/.test(l)));

            inside.renewAt = Date.now();
            await until(() => count(/^auth token refreshed/) === 1, 'the token renewal');

            inside.feeds[0].lastSpot = 1;
            inside.lastRefresh = 0;
            await until(() => Math.abs((inside.feeds[0].lastSpot ?? 0) - 7000) < 100, 'the spot of the refresh');

            // the refresh still gets answers, which would count as frames again
            await until(() => !inside.busy, 'the end of the refresh');
            inside.sock.lastFrameAt = Date.now() - SILENT_SOCKET_MS - 1;
            await until(() => count(/^websocket silent for \d+ s, dropping it/) === 1, 'the silent socket');

            expect(count(WROTE)).toBe(1);
        } finally {
            watcher.stop();
        }
    }, 30_000);

    test('after the first file the files are rewritten every period', async () => {
        const { watcher, count } = watch(100);
        try {
            await watcher.runWatch();
            await until(() => count(WROTE) >= 3, 'three writes');
        } finally {
            watcher.stop();
        }
    }, 30_000);

    test('the housekeeping tick is no slower than the old default of one minute', () => {
        expect(HOUSEKEEP_MS).toBeLessThanOrEqual(60_000);
    });
});
