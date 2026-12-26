/// <reference types="node" />
/// <reference types="bun" />
// `--publish` of the TradingView mode: which files go into api/, the hour the other refreshes leave them alone, and the whole
// step against a made-up repository with a local bare remote. No request, no session, no real deploy.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { publishError, publishTradingView } from '../data-local';
import { heldTickers, HOLD_MS, isHeld, readStamps } from './hold';
import { publishRound, STAMP_EVERY_MS, withModelGreeks, withPublishedExpirations } from './publish';

const REPO = join(__dirname, '..', '..');
const NOW = new Date('2026-12-23T15:00:30.500Z');
const ROUND = '2026-12-23T10:00:20-05:00';
const BEFORE = '2026-12-23T09:00:00-05:00';
let root = '';
let dist = '';
let api = '';

const text = (symbol: string, updated: string, value: number) => JSON.stringify({ symbol, updated, value });
const put = (path: string, body: string) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, body);
};
const copy = (kind: string, symbol: string, updated: string, value: number) => put(join(dist, 'tradingview', kind, `${symbol}.json`), text(symbol, updated, value));
const site = (path: string) => readFileSync(join(api, path), 'utf8');
const since = new Date('2026-12-23T15:00:20.900Z'); // later in the same second as the stamp of the round
const publish = (now = NOW, from = since) => publishRound({ api, dist, since: from, now });

beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'gex-tv-publish-')));
    dist = join(root, 'dist');
    api = join(root, 'api');
    put(join(api, 'options', 'SPY.json'), text('SPY', BEFORE, 1));
    put(join(api, 'options', 'QQQ.json'), text('QQQ', BEFORE, 1));
    put(join(api, 'options', 'index.json'), JSON.stringify({ files: ['QQQ', 'SPY'], count: 2, names: { SPY: 'SPDR S&P 500' }, no_options: { TSLA: '2026-12-01', ZZZ: '2026-12-01' }, defaults: ['SPY'] }));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('the files of a round', () => {
    test('only the tickers of this round; the file of any other ticker stays', () => {
        copy('options', 'SPY', ROUND, 2);
        copy('charts', 'SPY', ROUND, 5);
        copy('options', 'QQQ', BEFORE, 9);
        expect(publish()).toEqual({ tickers: ['SPY'], files: 2 });
        expect(site('options/SPY.json')).toBe(text('SPY', ROUND, 2));
        expect(site('charts/SPY.json')).toBe(text('SPY', ROUND, 5));
        expect(site('options/QQQ.json')).toBe(text('QQQ', BEFORE, 1));
        expect(JSON.parse(site('cache.json'))).toEqual({ version: 1, date: '2026-12-23' });
        expect(readStamps(api)).toEqual({ SPY: NOW.toISOString() });
    });

    test('a ticker new to the site goes into the index and leaves the list without options', () => {
        copy('options', 'TSLA', ROUND, 2);
        publish();
        const index = JSON.parse(site('options/index.json'));
        expect(index.files).toEqual(['QQQ', 'SPY', 'TSLA']);
        expect(index.no_options).toEqual({ ZZZ: '2026-12-01' });
        expect(index.names.SPY).toBe('SPDR S&P 500');
    });

    test('unchanged data is not rewritten; its stamp is, but only when it gets old', () => {
        copy('options', 'SPY', ROUND, 1);
        expect(publish()).toEqual({ tickers: ['SPY'], files: 0 });
        expect(site('options/SPY.json')).toBe(text('SPY', BEFORE, 1));
        expect(publish(new Date(NOW.getTime() + STAMP_EVERY_MS - 1000)).files).toBe(0);
        expect(readStamps(api)).toEqual({ SPY: NOW.toISOString() });
        const later = new Date(NOW.getTime() + STAMP_EVERY_MS);
        publish(later);
        expect(readStamps(api)).toEqual({ SPY: later.toISOString() });
    });

    test('futures: a file per root in api/futures, never in the index or the stamps; the other roots stay', () => {
        put(join(api, 'futures', 'NQ.json'), text('NQ', BEFORE, 1));
        copy('futures', 'ES', ROUND, 2);
        copy('futures', 'NQ', BEFORE, 9);
        copy('charts', 'ES=F', ROUND, 5);
        copy('charts', 'NQ=F', BEFORE, 9);
        expect(publish()).toEqual({ tickers: ['/ES'], files: 2 });
        expect(site('charts/ES=F.json')).toBe(text('ES=F', ROUND, 5));
        expect(existsSync(join(api, 'charts', 'NQ=F.json'))).toBe(false);
        expect(site('futures/ES.json')).toBe(text('ES', ROUND, 2));
        expect(site('futures/NQ.json')).toBe(text('NQ', BEFORE, 1));
        expect(existsSync(join(api, 'tradingview.json'))).toBe(false);
        expect(existsSync(join(api, 'options', 'ES.json'))).toBe(false);
        expect(JSON.parse(site('options/index.json')).files).toEqual(['QQQ', 'SPY']);
        expect(publish()).toEqual({ tickers: ['/ES'], files: 0 });
    });

    test('TradingView, then Cboe, then TradingView: each run changes only its own tickers', () => {
        put(join(api, 'options', 'TSLA.json'), text('TSLA', BEFORE, 1));
        copy('options', 'SPY', ROUND, 2);
        copy('futures', 'ES', ROUND, 2);
        publish();
        // the Cboe run writes the files it was asked for, here SPY and QQQ
        put(join(api, 'options', 'SPY.json'), text('SPY', '2026-12-23T10:05:00-05:00', 3));
        put(join(api, 'options', 'QQQ.json'), text('QQQ', '2026-12-23T10:05:00-05:00', 3));
        const second = '2026-12-23T10:10:00-05:00';
        copy('options', 'SPY', second, 4);
        expect(publish(new Date('2026-12-23T15:10:10Z'), new Date('2026-12-23T15:10:00Z'))).toEqual({ tickers: ['SPY'], files: 1 });
        const values = ['options/SPY', 'options/QQQ', 'options/TSLA', 'futures/ES'].map((f) => JSON.parse(site(`${f}.json`)).value);
        expect(values).toEqual([4, 3, 1, 2]);
    });

    test('a round that brought nothing writes nothing', () => {
        copy('options', 'SPY', BEFORE, 7);
        expect(publish()).toEqual({ tickers: [], files: 0 });
        expect(existsSync(join(api, 'tradingview.json'))).toBe(false);
        expect(site('options/SPY.json')).toBe(text('SPY', BEFORE, 1));
    });

    test('another list keeps the tickers still held and drops the old ones', () => {
        const recent = new Date(NOW.getTime() - 60_000).toISOString();
        put(join(api, 'tradingview.json'), JSON.stringify({ version: 1, tickers: { QQQ: recent, IWM: new Date(NOW.getTime() - HOLD_MS).toISOString() } }));
        copy('options', 'SPY', ROUND, 2);
        publish();
        expect(readStamps(api)).toEqual({ QQQ: recent, SPY: NOW.toISOString() });
    });
});

describe('candles from TradingView', () => {
    test('are not published, the chain of the ticker is', () => {
        put(join(dist, 'tradingview', 'options', 'SPY.json'), JSON.stringify({ symbol: 'SPY', updated: ROUND, sources: { chart: 'tradingview' } }));
        copy('charts', 'SPY', ROUND, 5);
        expect(publish()).toEqual({ tickers: ['SPY'], files: 1 });
        expect(existsSync(join(api, 'charts', 'SPY.json'))).toBe(false);
    });
});

describe('expirations the round did not ask for', () => {
    const chain = (symbol: string, updated: string, bid: number, expirations: string[], source: string | null) => JSON.stringify({
        symbol, updated, greeks: { total: expirations.length, cboeMatched: source === 'cboe' ? expirations.length : 0, computed: 0, missing: 0, cboeContracts: 0 },
        expirations, quotes: expirations.map((expiration) => ({ symbol: `${symbol}-${expiration}`, expiration, strike: 100, bid, greeksSource: source })),
    });
    const bids = (body: string) => Object.fromEntries((JSON.parse(body).quotes as { expiration: string; bid: number }[]).map((q) => [q.expiration, q.bid]));

    test('a ticker outside the default list keeps its later dates; dates of the round are new, past ones go', () => {
        put(join(api, 'options', 'TSLA.json'), chain('TSLA', BEFORE, 1, ['2026-12-22', '2026-12-23', '2026-12-24', '2027-01-06', '2028-01-21'], 'cboe'));
        put(join(dist, 'tradingview', 'options', 'TSLA.json'), chain('TSLA', ROUND, 2, ['2026-12-24', '2027-01-15'], 'tradingview'));
        expect(publish().files).toBe(1);
        const written = JSON.parse(site('options/TSLA.json'));
        expect(written.expirations).toEqual(['2026-12-24', '2027-01-06', '2027-01-15', '2028-01-21']);
        expect(bids(site('options/TSLA.json'))).toEqual({ '2026-12-24': 2, '2027-01-06': 1, '2027-01-15': 2, '2028-01-21': 1 });
        expect(written.greeks).toEqual({ total: 4, cboeMatched: 2, computed: 0, missing: 0, cboeContracts: 0 });
        expect(site('options/TSLA.json')).toContain('"total":4,');
        // the same round again changes nothing
        expect(publish().files).toBe(0);
    });

    test('kept greeks of our own model are counted as computed, and valued again at the time of the new file', () => {
        const quote = (expiration: string, source: string | null) => ({ symbol: `TSLA${expiration.slice(2).replaceAll('-', '')}C00100000`, expiration, side: 'call', strike: 100, bid: 1, ask: 2, last: 1.5, iv: 0.4, delta: 0.9, gamma: 0.9, theta: 0.9, vega: 0.9, rho: 0.9, greeksSource: source });
        const file = (updated: string, quotes: object[], computed: number) => JSON.stringify({
            symbol: 'TSLA', updated, underlyingPrice: 100, greeks: { fallbackSource: 'client-black-scholes', total: quotes.length, cboeMatched: 0, computed, missing: 0, cboeContracts: 0 },
            expirations: quotes.map((q) => (q as { expiration: string }).expiration), quotes,
        });
        const merged = withPublishedExpirations(file(ROUND, [quote('2026-12-24', 'tradingview')], 0), file(BEFORE, [quote('2027-01-15', 'black-scholes'), quote('2027-02-19', 'cboe')], 1), '2026-12-23');
        expect(JSON.parse(merged).greeks).toMatchObject({ total: 3, cboeMatched: 1, computed: 1, missing: 0 });
        const filled = JSON.parse(withModelGreeks(merged));
        expect(filled.greeks).toMatchObject({ total: 3, cboeMatched: 1, computed: 1, missing: 0, fallbackSource: 'fetcher-black-scholes' });
        expect(filled.quotes.map((q: { gamma: number }) => q.gamma === 0.9)).toEqual([true, false, true]); // only our own is computed again
        expect(filled.quotes[1].gamma).toBeCloseTo(0.0394, 3); // pdf(d1) / (100 x 0.4 x sqrt(23.25 / 365))
        expect(withModelGreeks(merged)).toContain('"computed":1,');
    });

    test('a round where TradingView had every greek keeps its bytes', () => {
        const round = chain('TSLA', ROUND, 2, ['2026-12-24'], 'tradingview');
        expect(withModelGreeks(round)).toBe(round);
    });

    test('a default ticker keeps only what its expiration rule wants', () => {
        const before = chain('SPY', BEFORE, 1, ['2027-01-15', '2027-06-17', '2027-07-07'], 'cboe'); // 2027-07-07 is a Wednesday months away
        const round = chain('SPY', ROUND, 2, ['2027-01-15'], 'tradingview');
        expect(bids(withPublishedExpirations(round, before, '2026-12-23'))).toEqual({ '2027-01-15': 2, '2027-06-17': 1 });
    });

    test('nothing to keep: the bytes of the round stay', () => {
        const round = chain('TSLA', ROUND, 2, ['2026-12-24'], 'tradingview');
        for (const before of [null, 'not json', 'null', '{}', chain('TSLA', BEFORE, 1, ['2026-12-24'], 'cboe')]) expect(withPublishedExpirations(round, before, '2026-12-23')).toBe(round);
    });
});

describe('the other refreshes leave a published ticker alone for an hour', () => {
    test('held until the hour is over; no stamp, a broken one or one far ahead is not a hold', () => {
        expect(isHeld(NOW.toISOString(), new Date(NOW.getTime() + HOLD_MS - 1))).toBe(true);
        expect(isHeld(NOW.toISOString(), new Date(NOW.getTime() + HOLD_MS))).toBe(false);
        expect(isHeld(undefined, NOW)).toBe(false);
        expect(isHeld('soon', NOW)).toBe(false);
        expect(isHeld('2027-01-01T00:00:00Z', NOW)).toBe(false);
        put(join(api, 'tradingview.json'), 'not json');
        expect(heldTickers(api, NOW).size).toBe(0);
    });

    test('options-data.ts does not queue a held ticker and takes it back afterwards', () => {
        // a copy of scripts/ in the temp folder: its api/ is the made-up one
        spawnSync('cp', ['-R', join(REPO, 'scripts'), join(root, 'scripts')]);
        spawnSync('ln', ['-s', join(REPO, 'src'), join(root, 'src')]);
        spawnSync('ln', ['-s', join(REPO, 'node_modules'), join(root, 'node_modules')]);
        const queued = (stamp: Date, github = '1') => {
            put(join(api, 'tradingview.json'), JSON.stringify({ version: 1, tickers: { SPY: stamp.toISOString() } }));
            const r = spawnSync('bun', [join(root, 'scripts', 'options-data.ts')], { env: { ...process.env, DEFAULT_TICKERS: 'SPY QQQ', TICKERS: '/ES', DRY_RUN: '1', GITHUB_ACTIONS: github }, encoding: 'utf8' });
            expect(r.status).toBe(0);
            return r.stdout.split('\n').flatMap((l) => / dry run +\d+\/\d+ +\S+ +(\S+)$/.exec(l)?.[1] ?? []).sort();
        };
        // inside the weekend window every fresh file is skipped too, these files are from before it
        expect(queued(new Date())).toEqual(['QQQ']);
        expect(queued(new Date(Date.now() - HOLD_MS - 1000))).toEqual(['QQQ', 'SPY']);
        // a Cboe run on the owner's machine right after a TradingView round refreshes what it was asked for, never a future
        expect(queued(new Date(), '')).toEqual(['QQQ', 'SPY']);
    });
});

describe('commit, push and deploy', () => {
    const git = (cwd: string, ...args: string[]): string => {
        const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
        if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
        return r.stdout.trim();
    };

    test('the round is pushed from the runner, the checkout stays as it was, the 10th data commit folds the row', async () => {
        const remote = join(root, 'remote.git');
        const checkout = join(root, 'gex');
        git(root, 'init', '-q', '--bare', '-b', 'main', remote);
        git(root, 'init', '-q', '-b', 'main', checkout);
        git(checkout, 'remote', 'add', 'origin', remote);
        git(checkout, 'config', 'user.name', 'Demo');
        git(checkout, 'config', 'user.email', 'demo@example.invalid');
        git(checkout, 'config', 'commit.gpgsign', 'false');
        spawnSync('cp', ['-R', api, join(checkout, 'api')]);
        git(checkout, 'add', '-A');
        git(checkout, 'commit', '-q', '-m', 'feat: first');
        git(checkout, 'push', '-q', 'origin', 'HEAD:main');
        const p = { checkout, runner: join(root, 'runner'), home: join(root, 'state'), lock: join(root, 'state', 'run.lock') } as unknown as Parameters<typeof publishTradingView>[0];
        let deploys = 0;
        const round = (value: number) => {
            const at = new Date();
            copy('options', 'SPY', at.toISOString(), value);
            return publishTradingView(p, at, () => undefined, () => { deploys++; }, dist);
        };
        expect(await round(100)).toBe('1 ticker(s), 1 changed file(s): pushed');
        expect(JSON.parse(git(remote, 'show', 'main:api/options/SPY.json')).value).toBe(100);
        expect(deploys).toBe(1);
        expect(git(checkout, 'status', '--porcelain')).toBe('');
        expect(existsSync(p.lock)).toBe(false);
        // the same data again: no commit, no deploy
        expect(await round(100)).toContain('nothing changed');
        expect(deploys).toBe(1);
        for (let i = 101; i < 110; i++) await round(i);
        const subjects = git(remote, 'log', '--format=%s', 'main').split('\n');
        expect(subjects.at(-1)).toBe('feat: first');
        expect(subjects.length).toBeLessThan(10); // squashed, after 16:30 New York time already at 2
        expect(JSON.parse(git(remote, 'show', 'main:api/options/SPY.json')).value).toBe(109);
        // the remote refuses the push: an error, and the next round is not blocked by a commit left in the runner
        const hook = join(remote, 'hooks', 'pre-receive');
        writeFileSync(hook, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
        await expect(round(200)).rejects.toThrow('the next round publishes again');
        rmSync(hook);
        expect(await round(201)).toContain('pushed');
        expect(JSON.parse(git(remote, 'show', 'main:api/options/SPY.json')).value).toBe(201);
        // another run holds the runner: an error, nothing pushed
        mkdirSync(p.home, { recursive: true });
        writeFileSync(p.lock, JSON.stringify({ pid: process.ppid, job: 'weekly', started: 'now' }));
        await expect(round(500)).rejects.toThrow('locked by pid');
        expect(JSON.parse(git(remote, 'show', 'main:api/options/SPY.json')).value).toBe(201);
    }, 60_000);

    test('--publish needs --tradingview and does not go with -l or --no-push', () => {
        expect(publishError({ tradingView: true, noPush: false })).toBeNull();
        expect(publishError({ tradingView: false, noPush: false })).toContain('--tradingview only');
        expect(publishError({ tradingView: true, limit: 2, noPush: false })).toContain('limit run');
        expect(publishError({ tradingView: true, noPush: true })).toContain('--no-push');
    });

    test('publish.ts and hold.ts cannot run git or anything else', () => {
        for (const file of ['publish.ts', 'hold.ts']) expect(readFileSync(join(__dirname, file), 'utf8')).not.toMatch(/child_process|Bun\.spawn|Bun\.\$|import \{ \$/);
    });
});
