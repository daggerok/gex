/// <reference types="node" />
/// <reference types="bun" />
// The local TradingView mode of the stock and index chains (stocks.ts, local-files.ts): a full round against a fake
// TradingView and a fake Yahoo, where the files may go, and what a failure does. No real request, no real session.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { planJob, tradingViewPlan } from '../data-local';
import { resetYahooSession, type Quote } from '../options-data';
import { TV_SCAN, type Family, type ScanRow } from './chain';
import { startFakeTv, type FakeTv } from './fake-tv';
import { assertLocal, DIST_DIR, restoreLocal, saveLocal } from './local-files';
import { localPayload, newestOiDay, occOfScanName, optionValues, roundTickers, runRound, scanGroups, shareContracts, TV_FIRST_TICKERS } from './stocks';
import { TV_HTTP } from './ws';

const REPO = join(__dirname, '..', '..');
const SESSION = { sessionid: 'fake-session-value', sessionidSign: null };
const real = { fetch: globalThis.fetch, chart: TV_HTTP.chartUrl, ws: TV_HTTP.wsUrl, pro: TV_HTTP.proWsUrl, scan: TV_SCAN.url };
let dist = '';
let tv: FakeTv;
let hosts: string[] = [];
let scanStatus = 0;
let chartStatus = 0;
let callOi = 10;
let yahooStrikes: number[] = [];
/** age in days of TradingView's open interest of one option; weeks old by default, so Yahoo gives it */
let oiAge: (symbol: string) => number = () => 30;
let paths: string[] = [];
let lines: string[] = [];

const unix = (ymd: number) => Date.UTC(Math.floor(ymd / 10000), (Math.floor(ymd / 100) % 100) - 1, ymd % 100) / 1000;

const startSpy = (over: Partial<Parameters<typeof startFakeTv>[0][string]> = {}) => {
    tv = startFakeTv({ SPY: { continuous: 'NASDAQ:SPY', front: 'SPY', forward: 100, strikeStep: 1, families: ['SPY'], dates: 3, ...over } }, {
        tune: (symbol, v) => ({ ...v, oi: { ...(v.oi as object), time: Math.floor(Date.now() / 1000) - oiAge(symbol) * 86_400 } }),
    });
    TV_HTTP.chartUrl = tv.chartUrl;
    TV_HTTP.wsUrl = TV_HTTP.proWsUrl = tv.wsUrl;
    TV_SCAN.url = tv.scanUrl;
};

/** Yahoo: the dates of the fake chain, every strike from 95 to 105 with OI 10 (calls) and 20 (puts). */
function yahoo(url: URL): Response {
    if (url.pathname.includes('/v7/finance/options/')) {
        const date = Number(url.searchParams.get('date')) || unix(tv.dates[0]);
        const ymd = tv.dates.find((d) => unix(d) === date)!;
        const row = (side: 'C' | 'P', strike: number) => ({ contractSymbol: `SPY${String(ymd).slice(2)}${side}${String(strike * 1000).padStart(8, '0')}`, strike, lastPrice: 1.5, volume: 3, openInterest: side === 'C' ? callOi : 20, bid: 99, ask: 99, impliedVolatility: 9 });
        const strikes = yahooStrikes;
        return Response.json({ optionChain: { result: [{ expirationDates: tv.dates.map(unix), quote: {}, options: [{ calls: strikes.map((k) => row('C', k)), puts: strikes.map((k) => row('P', k)) }] }] } });
    }
    if (url.pathname.includes('/v8/finance/chart/')) {
        if (chartStatus) return new Response('no', { status: chartStatus });
        return Response.json({ chart: { result: [{ meta: { gmtoffset: -18000 }, timestamp: [1, 2], indicators: { quote: [{ open: [1, 2], high: [1, 2], low: [1, 2], close: [1, 2], volume: [1, 2] }] } }] } });
    }
    return new Response('crumb', { headers: { 'set-cookie': 'a=b' } });
}

beforeEach(() => {
    dist = join(mkdtempSync(join(tmpdir(), 'gex-tv-local-')), 'dist');
    mkdirSync(dist);
    oiAge = () => 30;
    startSpy();
    yahooStrikes = Array.from({ length: 11 }, (_, i) => 95 + i);
    paths = [];
    hosts = [];
    lines = [];
    scanStatus = 0;
    chartStatus = 0;
    callOi = 10;
    resetYahooSession();
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(input instanceof Request ? input.url : String(input));
        hosts.push(url.hostname);
        paths.push(url.pathname);
        if (url.hostname.endsWith('yahoo.com')) return yahoo(url);
        if (url.hostname !== '127.0.0.1') throw new Error(`unexpected request to ${url.hostname}`);
        if (scanStatus && url.pathname === '/scan') return new Response('no', { status: scanStatus });
        return real.fetch(input as string, init);
    }) as typeof fetch;
});

afterEach(() => {
    globalThis.fetch = real.fetch;
    TV_HTTP.chartUrl = real.chart;
    TV_HTTP.wsUrl = real.ws;
    TV_HTTP.proWsUrl = real.pro;
    TV_SCAN.url = real.scan;
    resetYahooSession();
    tv.close();
    rmSync(join(dist, '..'), { recursive: true, force: true });
});

const round = (over: Partial<Parameters<typeof runRound>[0]> = {}) => runRound({ tickers: ['SPY'], dist, session: SESSION, scanIntervalMs: 0, quotePauseMs: 0, log: (l) => { lines.push(l); }, ...over });
const served = () => JSON.parse(readFileSync(join(dist, 'api', 'options', 'SPY.json'), 'utf8')) as { underlyingPrice: number; expirations: string[]; quotes: Quote[]; greeks: { primarySource: string }; sources: Record<string, string> };

describe('one round', () => {
    test('greeks, IV, bid, ask, volume, last and candles from TradingView, old open interest from Yahoo, no Cboe', async () => {
        const r = await round();
        expect(r).toEqual({ updated: ['SPY'], unchanged: [], failed: [] });
        const file = served();
        expect(file.underlyingPrice).toBe(100);
        expect(file.expirations.length).toBe(3);
        expect(file.quotes.length).toBe(3 * 21 * 2); // every listed strike, 90 to 110
        const call = file.quotes.find((q) => q.strike === 100 && q.side === 'call')!;
        expect(call.symbol).toMatch(/^SPY\d{6}C00100000$/);
        expect(call).toMatchObject({ iv: 0.2, gamma: 0.001, openInterest: 10, volume: 7, greeksSource: 'tradingview', greeksMissingReason: null });
        expect(call.bid).toBeLessThan(5); // Yahoo said 99
        // listed on TradingView, unknown to Yahoo: no open interest, never a made-up 0
        expect(file.quotes.find((q) => q.strike === 90)!.openInterest).toBeNull();
        expect(file.greeks.primarySource).toBe('tradingview');
        expect(file.sources).toMatchObject({ quotes: 'tradingview', greeks: 'tradingview', openInterest: 'yahoo', volume: 'tradingview', last: 'tradingview', chart: 'tradingview' });
        expect(existsSync(join(dist, 'api', 'charts', 'SPY.json'))).toBe(true);
        expect(hosts.filter((h) => h.includes('cboe'))).toEqual([]);
        expect(lines.join('\n')).not.toContain(SESSION.sessionid);
        expect(existsSync(join(dist, 'tradingview', 'run.lock'))).toBe(false);
    });

    test('no session or a signed-out one: an error, no Yahoo request, no file', async () => {
        await expect(round({ session: null })).rejects.toThrow('no TradingView session');
        TV_HTTP.chartUrl = tv.scanUrl.replace('/scan', '/nothing');
        await expect(round()).rejects.toThrow('tradingview.com answered 404');
        const anonymous = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('<html>sign in</html>') });
        TV_HTTP.chartUrl = `http://127.0.0.1:${anonymous.port}/chart/`;
        await expect(round()).rejects.toThrow('session expired');
        await anonymous.stop(true);
        expect(hosts.filter((h) => h.endsWith('yahoo.com'))).toEqual([]);
        expect(existsSync(join(dist, 'api'))).toBe(false);
    });

    test('a 429 or 403 of the scanner ends the round and pauses the next one; the earlier file stays', async () => {
        await round();
        const before = readFileSync(join(dist, 'api', 'options', 'SPY.json'), 'utf8');
        for (const status of [429, 403]) {
            scanStatus = status;
            hosts = [];
            rmSync(join(dist, 'tradingview', 'state.json'), { force: true });
            const r = await round({ tickers: ['SPY', 'SPY', 'SPY', 'SPY', 'SPY', 'SPY'] });
            expect([...r.updated, ...r.unchanged]).toEqual([]);
            expect(r.failed[0].why).toContain('rate limited');
            // the chart page and one scanner request
            expect(hosts.filter((h) => h === '127.0.0.1').length).toBe(2);
            hosts = [];
            await expect(round()).rejects.toThrow('paused until');
            expect(hosts).toEqual([]);
        }
        expect(readFileSync(join(dist, 'api', 'options', 'SPY.json'), 'utf8')).toBe(before);
    });

    test('the scanner knows the underlying under another symbol than the one listing its options (CBOE:RUT, CBOEFTSE:RUT)', async () => {
        tv.close();
        startSpy({ underlying: 'AMEX:SPY' });
        expect(await round()).toEqual({ updated: ['SPY'], unchanged: [], failed: [] });
        expect(served().quotes.length).toBe(3 * 21 * 2);
    });

    test('a ticker TradingView does not list fails, the others are written', async () => {
        const r = await round({ tickers: ['NOPE', 'SPY'] });
        expect(r.updated).toEqual(['SPY']);
        expect(r.failed).toEqual([{ ticker: 'NOPE', why: 'TradingView lists no options for it' }]);
    });
});

describe('updated or unchanged', () => {
    const statusLines = () => lines.filter((l) => /\] SPY +(updated|unchanged) /.test(l));
    const stampOf = (...path: string[]) => (JSON.parse(readFileSync(join(dist, ...path, 'SPY.json'), 'utf8')) as { updated: string }).updated;

    test('the same answers again: unchanged, although the files are written with the new time', async () => {
        expect((await round()).updated).toEqual(['SPY']);
        const before: Record<string, string> = { options: stampOf('api', 'options'), charts: stampOf('api', 'charts') };
        await Bun.sleep(5);
        expect(await round()).toEqual({ updated: [], unchanged: ['SPY'], failed: [] });
        for (const kind of ['options', 'charts']) {
            expect(Date.parse(stampOf('api', kind))).toBeGreaterThan(Date.parse(before[kind]));
            expect(stampOf('tradingview', kind)).toBe(stampOf('api', kind));
        }
        // one line a round, the detail in one column
        expect(statusLines().map((l) => l.slice(0, l.indexOf('source=')))).toEqual(['[    1/1    ] SPY    updated    ', '[    1/1    ] SPY    unchanged  ']);
    });

    test('new options only, then a new candle only: updated both times', async () => {
        await round();
        callOi = 11;
        expect((await round()).updated).toEqual(['SPY']);
        tv.lastClose = 2.5;
        expect((await round()).updated).toEqual(['SPY']);
        expect((await round()).unchanged).toEqual(['SPY']);
    });

    test('compared with the previous round, not with the file the start of the app copied over it from api/', async () => {
        await round();
        for (const kind of ['options', 'charts']) writeFileSync(join(dist, 'api', kind, 'SPY.json'), '{"symbol": "SPY", "updated": "2026-01-02T10:00:00-05:00"}');
        expect((await round()).unchanged).toEqual(['SPY']);
        expect(served().quotes.length).toBe(3 * 21 * 2);
    });

    test('no chart from TradingView or Yahoo: the options decide', async () => {
        tv.noBars.add('NASDAQ:SPY');
        await round();
        chartStatus = 404;
        expect((await round()).unchanged).toEqual(['SPY']);
        callOi = 12;
        expect((await round()).updated).toEqual(['SPY']);
        expect(existsSync(join(dist, 'api', 'charts', 'SPY.json'))).toBe(true);
    });
});

describe('futures', () => {
    const LIVE = { state: 'live' as const, message: '', until: null, since: 0 };
    const file = (root: string, value: number, at = new Date()) => JSON.stringify({ symbol: root, updated: at.toISOString(), value });
    const writer = (values: Record<string, number>) => async (roots: readonly string[], dir: string, servedDir: string) => {
        for (const root of roots) if (values[root]) [dir, servedDir].forEach((d) => { mkdirSync(d, { recursive: true }); writeFileSync(join(d, `${root}.json`), file(root, values[root])); });
        return LIVE;
    };

    test('they are in the default list of the TradingView mode; an own list has what it names', () => {
        const byDefault = roundTickers({});
        expect(byDefault.futures).toEqual(['ES', 'NQ', 'YM', 'RTY']);
        expect(byDefault.tickers).toContain('SPY');
        expect(roundTickers({ TICKERS: 'TSLA /MES' }).futures).toEqual(['ES', 'NQ', 'YM', 'RTY', 'MES']);
        expect(roundTickers({ DEFAULT_TICKERS: 'SPY QQQ' })).toEqual({ tickers: ['SPY', 'QQQ'], futures: [] });
        expect(roundTickers({ DEFAULT_TICKERS: 'SPY,/ES, nq1!' })).toEqual({ tickers: ['SPY'], futures: ['ES', 'NQ'] });
        expect(roundTickers({ DEFAULT_TICKERS: '/ES' })).toEqual({ tickers: [], futures: ['ES'] });
        expect(roundTickers({ DEFAULT_TICKERS: '/ES', TICKERS: 'ES' })).toEqual({ tickers: ['ES'], futures: ['ES'] }); // the stock
    });

    test('updated, then unchanged; a root that did not come keeps its file and fails the round', async () => {
        expect(await round({ tickers: [], futures: ['ES', 'NQ'], readFutures: writer({ ES: 1, NQ: 1 }) })).toEqual({ updated: ['/ES', '/NQ'], unchanged: [], failed: [] });
        const r = await round({ tickers: [], futures: ['ES', 'NQ', 'YM'], readFutures: writer({ ES: 1, NQ: 2 }) });
        expect(r).toEqual({ updated: ['/NQ'], unchanged: ['/ES'], failed: [{ ticker: '/YM', why: 'TradingView sent no complete chain' }] });
        for (const file of ['futures/ES.json', 'charts/ES=F.json', 'charts/NQ=F.json']) expect(existsSync(join(dist, 'api', file))).toBe(true);
        expect(existsSync(join(dist, 'api', 'charts', 'YM=F.json'))).toBe(false);
        // TradingView refuses the futures symbol of this fake, so the candles are Yahoo's
        expect(hosts.every((h) => h === '127.0.0.1' || h.endsWith('yahoo.com'))).toBe(true);
        expect(paths.filter((p) => p.includes('/v8/finance/chart/')).length).toBeGreaterThan(0);
    });

    test('the tickers of the round come before them; a rate limit pauses the next round', async () => {
        const r = await round({ futures: ['ES'], readFutures: async () => { throw new Error('tradingview.com answered 429: rate limited, wait 15 minutes'); } });
        expect(r.updated).toEqual(['SPY']);
        expect(r.failed.map((f) => f.ticker)).toEqual(['/ES']);
        await expect(round()).rejects.toThrow('paused until');
    });

    test('starting the app keeps the newer futures file', () => {
        for (const [folder, value, at] of [['tradingview', 2, new Date()], ['api', 1, new Date(Date.now() - 60_000)]] as const) {
            mkdirSync(join(dist, folder, 'futures'), { recursive: true });
            writeFileSync(join(dist, folder, 'futures', 'ES.json'), file('ES', value, at));
        }
        expect(restoreLocal(dist)).toBe(1);
        expect(JSON.parse(readFileSync(join(dist, 'api', 'futures', 'ES.json'), 'utf8')).value).toBe(2);
    });
});

describe('local only', () => {
    test('nothing is written outside dist/ of the checkout', () => {
        for (const bad of ['api/options/SPY.json', 'src/x.json', 'dist/../api/options/SPY.json', 'dist']) expect(() => assertLocal(join(REPO, bad))).toThrow('refused');
        expect(() => assertLocal(join(REPO, 'api', 'options', 'SPY.json'), join(REPO, 'api'))).toThrow('refused');
        expect(() => assertLocal(join(REPO, 'api', 'options', 'SPY.json'), REPO)).toThrow('refused');
        expect(() => assertLocal(join(DIST_DIR, 'api', 'options', 'SPY.json'))).not.toThrow();
        expect(() => saveLocal('options', '../SPY', '{}', dist)).toThrow('refused');
    });

    test('a link inside dist/ that leads elsewhere is refused', () => {
        const outside = join(dist, '..', 'api');
        mkdirSync(outside);
        symlinkSync(outside, join(dist, 'api'));
        expect(() => saveLocal('options', 'SPY', '{}', dist)).toThrow('leads out of dist/');
        expect(existsSync(join(outside, 'options', 'SPY.json'))).toBe(false);
    });

    test('dist/ is gitignored, and the scripts of the mode cannot run git or anything else', () => {
        expect(readFileSync(join(REPO, '.gitignore'), 'utf8').split('\n')).toContain('dist');
        for (const file of ['stocks.ts', 'local-files.ts']) {
            expect(readFileSync(join(__dirname, file), 'utf8')).not.toMatch(/child_process|Bun\.spawn|Bun\.\$|import \{ \$/);
        }
    });

    test('the job plan: no commit, no deploy, no discard; other jobs refused; without the flag the partial job is as before', () => {
        expect(tradingViewPlan('partial')).toEqual({ command: ['bun', 'scripts/tv/stocks.ts'], env: {}, commit: [], message: '', deploy: 'never', discard: [] });
        expect(tradingViewPlan('partial', 2)).toMatchObject({ env: { MAX_FETCHES: '2' }, commit: [], deploy: 'never' });
        expect(tradingViewPlan('weekly')).toContain('partial job only');
        expect(planJob('partial', { final: false, dryRun: false, tickers: [], allTxt: '', env: {} }).command).toEqual(['bun', 'scripts/options-data.ts']);
    });

    test('CI cannot start it', () => {
        const p = Bun.spawnSync(['bun', join(__dirname, 'stocks.ts')], { env: { ...process.env, CI: '1', GEX_TV_ENV: join(dist, 'none.env') } });
        expect(p.exitCode).toBe(1);
        expect(p.stderr.toString()).toContain('never in CI');
    });
});

describe('after api/ was copied over dist/api (the start of the app)', () => {
    const file = (updated: string) => `{"symbol": "SPY", "updated": "${updated}", "quotes": []}`;
    test('the newer file wins, in both directions', () => {
        const path = join(dist, 'api', 'options', 'SPY.json');
        expect(restoreLocal(dist)).toBe(0);
        saveLocal('options', 'SPY', file('2026-12-22T15:00:00-05:00'), dist);
        writeFileSync(path, file('2026-12-22T14:00:00-05:00'));
        expect(restoreLocal(dist)).toBe(1);
        expect(readFileSync(path, 'utf8')).toContain('T15:00');
        writeFileSync(path, file('2026-12-22T16:00:00-05:00'));
        expect(restoreLocal(dist)).toBe(0);
        expect(readFileSync(path, 'utf8')).toContain('T16:00');
    });
});

describe('TradingView first', () => {
    const yahooOptionRequests = () => paths.filter((p) => p.includes('/v7/finance/options/')).length;
    /** one expiration with the strikes 92 to 110 by 2: 20 contracts, of which `old` have an old open interest */
    const twenty = async (old: number) => {
        tv.close();
        const stale: string[] = [];
        oiAge = (symbol) => {
            if (stale.length < old && !stale.includes(symbol)) stale.push(symbol);
            return stale.includes(symbol) ? 30 : 0;
        };
        startSpy({ forward: 101, strikeStep: 2, dates: 1 });
        yahooStrikes = Array.from({ length: 10 }, (_, i) => 92 + 2 * i);
        expect(await round()).toEqual({ updated: ['SPY'], unchanged: [], failed: [] });
        expect(served().quotes.length).toBe(20);
    };

    test('19 of 20 contracts with a fresh open interest: no Yahoo request, the old one stays empty', async () => {
        await twenty(1);
        expect(yahooOptionRequests()).toBe(0);
        expect(served().quotes.filter((q) => q.openInterest === null).length).toBe(1);
        expect(served().sources.openInterest).toBe('tradingview');
    });

    test('18 of 20: Yahoo gives the open interest of the whole expiration, volume stays TradingView\'s', async () => {
        await twenty(2);
        expect(yahooOptionRequests()).toBeGreaterThan(0);
        expect(served().quotes.map((q) => q.openInterest).every((oi) => oi === 10 || oi === 20)).toBe(true);
        expect(served().quotes.every((q) => q.volume === 7)).toBe(true);
        expect(served().sources).toMatchObject({ openInterest: 'yahoo', volume: 'tradingview' });
    });

    test('refused candles: one Yahoo chart request and chart yahoo; a round of SPY leaves QQQ.json as it was', async () => {
        const other = join(dist, 'api', 'options', 'QQQ.json');
        mkdirSync(join(dist, 'api', 'options'), { recursive: true });
        writeFileSync(other, '{"symbol": "QQQ", "updated": "2026-01-02T10:00:00-05:00"}');
        tv.noBars.add('NASDAQ:SPY');
        expect((await round()).failed).toEqual([]);
        expect(paths.filter((p) => p.includes('/v8/finance/chart/')).length).toBe(1);
        expect(served().sources.chart).toBe('yahoo');
        expect(readFileSync(other, 'utf8')).toBe('{"symbol": "QQQ", "updated": "2026-01-02T10:00:00-05:00"}');
    });

    test('a round to publish: fresh open interest from TradingView contract by contract, all the rest from Yahoo', async () => {
        // fresh for the calls from 95 up; the 95 to 105 strikes are the ones Yahoo has (10 a call, 20 a put)
        oiAge = (symbol) => (/C(9[5-9]|1\d\d)(\.0)?$/.test(symbol) ? 0 : 30);
        process.env.TV_PUBLISH = '1';
        try {
            expect((await round()).failed).toEqual([]);
        } finally {
            delete process.env.TV_PUBLISH;
        }
        expect(tv.series).toEqual([]); // no candles
        const at = (side: string, strike: number) => served().quotes.find((q) => q.strike === strike && q.side === side)!;
        expect(at('call', 100)).toMatchObject({ openInterest: 100, volume: 3, last: 1.5 }); // 100 + strike % 50 of the fake
        expect(at('put', 100)).toMatchObject({ openInterest: 20, volume: 3, last: 1.5 }); // an old stamp: Yahoo stays
        expect(at('call', 110)).toMatchObject({ openInterest: 110, volume: null }); // Yahoo does not know it
        expect(at('put', 110).openInterest).toBeNull(); // old and unknown to Yahoo: never a made-up value
        expect(served().sources).toMatchObject({ openInterest: 'mixed', volume: 'yahoo', last: 'yahoo', chart: 'yahoo' });
    });

    test('a round to publish outside the contract budget keeps Yahoo for the later dates', async () => {
        oiAge = () => 0;
        await round({ publish: true, tvContracts: 42 }); // one expiration of 21 strikes
        const calls = served().quotes.filter((q) => q.strike === 100 && q.side === 'call');
        expect(calls.map((q) => q.openInterest)).toEqual([100, 10, 10]);
    });

    test('the newest open interest: 6:30 New York of a trading day, nothing on a weekend or a holiday', () => {
        const day = (iso: string) => newestOiDay(new Date(iso));
        expect(day('2026-12-23T11:29:00Z')).toBe('2026-12-22'); // Wednesday 6:29
        expect(day('2026-12-23T11:30:00Z')).toBe('2026-12-23'); // Wednesday 6:30
        expect(day('2026-12-25T09:00:00Z')).toBe('2026-12-24'); // the holiday, at night
        expect(day('2026-12-25T18:00:00Z')).toBe('2026-12-24'); // the holiday, midday
        expect(day('2026-12-26T05:04:00Z')).toBe('2026-12-24'); // Saturday
        expect(day('2026-12-28T11:00:00Z')).toBe('2026-12-24'); // Monday 6:00
        expect(day('2026-12-28T12:00:00Z')).toBe('2026-12-28'); // Monday 7:00
        expect(day('2026-07-06T10:30:00Z')).toBe('2026-07-06'); // 6:30 in summer time
    });

    test('SPY 2026-12-28 740: fresh wins, larger or smaller; equal, older, unstamped or missing leaves Yahoo', () => {
        const w = { symbol: 'OPRA:SPY261228C740.0', root: 'SPY', exp: 20261228, side: 'call' as const, strike: 740 };
        const occ = 'SPY261228C00740000';
        const stamp = (iso: string) => Date.parse(iso) / 1000;
        const scan = new Map<string, ScanRow>([[occ, { name: '', iv: 0.07, delta: 0.5, gamma: 0.07, theta: 0, vega: 0, rho: 0, bid: 1, ask: 2 }]]);
        const oi = (now: string, answer: unknown, yahoo: number | null = 3092) => {
            const at = new Date(now);
            const answers = new Map(answer === undefined ? [] : [[w.symbol, { oi: answer }]]);
            const tvValues = optionValues(new Map([[occ, w]]), answers, at, newestOiDay(at));
            return localPayload({ symbol: 'SPY', wanted: [w], scan, yahoo: new Map([[occ, { openInterest: yahoo } as Quote]]), tv: tvValues, publish: true, price: 740, underlyingMode: null, now: at }).payload.quotes[0].openInterest;
        };
        const thursday = { value: 6506, time: stamp('2026-12-24T11:30:00Z') };
        for (const now of ['2026-12-24T12:00:00Z', '2026-12-25T09:00:00Z', '2026-12-26T05:04:00Z', '2026-12-28T11:00:00Z']) expect(oi(now, thursday)).toBe(6506);
        expect(oi('2026-12-28T12:00:00Z', thursday)).toBe(3092); // Monday 7:00: Yahoo may already have Monday's
        expect(oi('2026-12-26T05:04:00Z', { ...thursday, value: 5 })).toBe(5); // fresher, not larger
        expect(oi('2026-12-26T05:04:00Z', { ...thursday, value: 0 })).toBe(0); // a stamped 0 is a value
        expect(oi('2026-12-26T05:04:00Z', { ...thursday, value: 3092 })).toBe(3092);
        expect(oi('2026-12-26T05:04:00Z', { value: 6506, time: stamp('2026-12-23T11:30:00Z') })).toBe(3092);
        expect(oi('2026-12-26T05:04:00Z', { value: 6506 })).toBe(3092); // no stamp
        expect(oi('2026-12-26T05:04:00Z', { time: thursday.time })).toBe(3092); // no value
        expect(oi('2026-12-26T05:04:00Z', undefined)).toBe(3092); // not answered
        expect(oi('2026-12-26T05:04:00Z', undefined, null)).toBeNull();
    });

    test('the contract budget goes out one expiration per ticker in turn, nearest first', () => {
        expect(shareContracts([[10, 10, 10], [10, 10]], 100)).toEqual([3, 2]);
        expect(shareContracts([[10, 10, 10], [10, 10]], 35)).toEqual([2, 1]);
        expect(shareContracts([[50, 1], [10, 10]], 30)).toEqual([0, 2]);
        expect(shareContracts([[], [10]], 6000)).toEqual([0, 1]);
    });

    test('SPY, QQQ and SPX take the later expirations first, every ticker keeps its nearest one', () => {
        const chain = [10, 10, 10, 10];
        const first = [false, true, false, true];
        // 40 for the nearest dates of all four, the other 40 to the two marked ones
        expect(shareContracts([chain, chain, chain, chain], 80, first)).toEqual([1, 3, 1, 3]);
        // both marked ones have all their dates, the others share the rest
        expect(shareContracts([chain, chain, chain, chain], 120, first)).toEqual([2, 4, 2, 4]);
        // too little for every nearest date: list order, nothing extra for the marked ones
        expect(shareContracts([chain, chain, chain, chain], 30, first)).toEqual([1, 1, 1, 0]);
        // without a marked ticker as before
        expect(shareContracts([chain, chain, chain, chain], 80, [false, false, false, false])).toEqual([2, 2, 2, 2]);
        expect(TV_FIRST_TICKERS).toEqual(['SPY', 'QQQ', 'SPX']);
    });
});

describe('contracts', () => {
    test('scanner names -> OCC symbols, with and without the decimal, share classes without the dot', () => {
        expect(occOfScanName('SPY261223C550')).toBe('SPY261223C00550000');
        expect(occOfScanName('SPXW261223P7000.0')).toBe('SPXW261223P07000000');
        expect(occOfScanName('BRK.B261223C502.5')).toBe('BRKB261223C00502500');
        expect(occOfScanName('SPY')).toBeNull();
    });

    test('scanner groups: whole neighbouring dates, the dates between them count, all wanted contracts once', () => {
        const strikes = Array.from({ length: 10 }, (_, i) => i + 1); // 20 contracts a date
        const series = [20270104, 20270105, 20270106, 20270107].map((exp) => ({ exp, expTime: `2027-01-0${exp % 10}T21:00:00Z`, root: 'SPX', strikes, underlying: 'SP:SPX' }));
        const families: Family[] = [{ name: 'SPX', prefix: 'OPRA', series }];
        const now = new Date('2026-12-22T12:00:00Z');
        const dates = (g: { exp: number }[][]) => g.map((x) => Array.from(new Set(x.map((w) => w.exp % 10))));
        expect(dates(scanGroups(families, ['2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07'], now, 40))).toEqual([[4, 5], [6, 7]]);
        // 4 and 7 together would also return the 40 contracts of 5 and 6
        expect(dates(scanGroups(families, ['2027-01-04', '2027-01-07'], now, 79))).toEqual([[4], [7]]);
        expect(dates(scanGroups(families, ['2027-01-04', '2027-01-07'], now, 80))).toEqual([[4, 7]]);
        expect(scanGroups(families, ['2027-01-04'], now, 5).flat().length).toBe(20);
    });

    test('an incomplete chain is an error, not a thinner file', () => {
        const wanted = Array.from({ length: 10 }, (_, i) => ({ symbol: '', root: 'SPY', exp: 20270104, side: 'call' as const, strike: i + 1 }));
        const row = (gamma: number | null): ScanRow => ({ name: '', iv: 0.2, delta: 0.5, gamma, theta: 0, vega: 0, rho: 0, bid: 1, ask: 2 });
        const keys = wanted.map((w) => `SPY270104C${String(w.strike * 1000).padStart(8, '0')}`);
        const oi = new Map([[keys[0], { openInterest: 5 } as Quote]]);
        const build = (n: number, gamma: number | null, yahoo: Map<string, Quote>) => localPayload({ symbol: 'SPY', wanted, scan: new Map(keys.slice(0, n).map((k) => [k, row(gamma)])), yahoo, price: 5, underlyingMode: null, now: new Date() });
        expect(build(9, 0.1, oi).payload.quotes.length).toBe(9);
        expect(() => build(8, 0.1, oi)).toThrow('8 of 10 contracts');
        expect(() => build(10, null, oi)).toThrow('greeks for 0 of 10');
        expect(() => build(10, 0.1, new Map())).toThrow('open interest');
        expect(() => build(10, 0.1, new Map([['OTHER', { openInterest: 5 } as Quote]]))).toThrow('0 of 1 Yahoo contracts');
    });
});
