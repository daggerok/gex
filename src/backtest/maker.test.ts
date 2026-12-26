/// <reference types="bun" />
/// <reference types="node" />
import { describe, expect, test } from 'bun:test';
import type { ChainResult, DataProvider, ProviderContext } from '../types';
import { setValuationTime } from '../greeks';
import { computeGexLevels } from '../gex';
import { chainFromCacheFile } from '../providers/cache';
import { makeAsOfProvider } from '../providers/asof';
import { importArchive, openSnapshot } from './archive';
import { buildBackupZip } from './backup';
import { loadMeta } from '../providers/loader';
import { loadFullChain, makeBackup } from './maker';
import { backupIdOfSnapshot, snapshotValuationTime } from './snapshot';
import { loadBackupChoice, parseTickerInput, saveBackupChoice } from './prefs';

const ctx = {} as ProviderContext;
const NOW = new Date('2026-10-09T19:42:30Z');
const q = (symbol: string, exp: string) => ({ symbol: `${symbol}${exp}`, expiration: exp, side: 'call' as const, strike: 100, bid: 1, ask: 2, mid: 1.5, last: 1.5, volume: 1, openInterest: 2, iv: 0.2, delta: 0.5, gamma: 0.01, theta: -0.1, vega: 0.1, rho: 0.01, greeksSource: 'cboe' as const, greeksMissingReason: null });
const chain = (symbol: string): ChainResult => ({ symbol, underlyingPrice: 100, expirations: ['2026-10-16'], quotes: [q(symbol, '2026-10-16')] });

const bulkProvider = (id: string, tickers: string[], failFor: string[] = []): DataProvider => ({
  id, label: id, description: '', mode: 'bulk', setup: 'none', supportsToken: false, needsKeyFor: () => false,
  listTickers: async () => tickers,
  fetchAll: async (symbol) => {
    if (failFor.includes(symbol)) throw new Error(`${symbol} is broken`);
    return chain(symbol);
  },
});

describe('makeBackup', () => {
  test('all data: every ticker the provider lists is in the backup, with the id of the moment', async () => {
    const out = await makeBackup({ provider: bulkProvider('bulk-all', ['SPY', 'QQQ', 'NDX']), ctx, symbols: null, taken: new Set(), now: NOW });
    expect(out.id).toBe('2026-10-09-15-42');
    expect(out.tickers).toEqual(['NDX', 'QQQ', 'SPY']);
    expect(openSnapshot(out.id, out.bytes).tickers).toEqual(['NDX', 'QQQ', 'SPY']);
  });

  test('chosen tickers: only those, and the backup is importable', async () => {
    const out = await makeBackup({ provider: bulkProvider('bulk-some', ['SPY', 'QQQ', 'NDX']), ctx, symbols: ['SPY', 'NDX'], taken: new Set(), now: NOW });
    expect(out.tickers).toEqual(['NDX', 'SPY']);
    expect((await importArchive(out.bytes)).map((s) => s.tickers)).toEqual([['NDX', 'SPY']]);
  });

  test('custom levels of the backed up tickers go into the zip, those of other tickers do not', async () => {
    const customLevels = { SPY: [{ id: 'a', name: 'Level 1', price: 99 }], TSLA: [{ id: 'b', name: 'Other', price: 5 }] };
    const out = await makeBackup({ provider: bulkProvider('bulk-levels', ['SPY', 'QQQ']), ctx, symbols: null, taken: new Set(), now: NOW, customLevels });
    expect(await openSnapshot(out.id, out.bytes).customLevels()).toEqual({ SPY: customLevels.SPY });
    const plain = await makeBackup({ provider: bulkProvider('bulk-nolevels', ['SPY']), ctx, symbols: null, taken: new Set(), now: NOW });
    expect(await openSnapshot(plain.id, plain.bytes).customLevels()).toEqual({});
  });

  test('an id that is taken moves forward instead of overwriting', async () => {
    const out = await makeBackup({ provider: bulkProvider('bulk-taken', ['SPY']), ctx, symbols: null, taken: new Set(['2026-10-09-15-42']), now: NOW });
    expect(out.id).toBe('2026-10-09-15-43');
  });

  test('a ticker that fails is reported and left out, the others still make the backup', async () => {
    const out = await makeBackup({ provider: bulkProvider('bulk-fail', ['SPY', 'BAD', 'QQQ'], ['BAD']), ctx, symbols: null, taken: new Set(), now: NOW });
    expect(out.tickers).toEqual(['QQQ', 'SPY']);
    expect(out.failed).toEqual([{ symbol: 'BAD', reason: 'BAD is broken' }]);
  });

  test('nothing loaded at all is an error that names the reasons', async () => {
    await expect(makeBackup({ provider: bulkProvider('bulk-none', ['BAD'], ['BAD']), ctx, symbols: null, taken: new Set(), now: NOW })).rejects.toThrow(/BAD is broken/);
    await expect(makeBackup({ provider: bulkProvider('bulk-empty', []), ctx, symbols: null, taken: new Set(), now: NOW })).rejects.toThrow(/nothing to back up/);
  });

  test('a cancelled run throws an AbortError and builds nothing', async () => {
    const ac = new AbortController();
    const p = bulkProvider('bulk-abort', ['SPY', 'QQQ']);
    const run = makeBackup({ provider: p, ctx, symbols: null, taken: new Set(), now: NOW, signal: ac.signal, concurrency: 1, onProgress: () => ac.abort() });
    await expect(run).rejects.toThrow(/cancelled/);
  });

  test('progress is reported for every ticker', async () => {
    const seen: number[] = [];
    await makeBackup({ provider: bulkProvider('bulk-progress', ['SPY', 'QQQ', 'NDX']), ctx, symbols: null, taken: new Set(), now: NOW, onProgress: (p) => seen.push(p.done) });
    expect(seen.sort()).toEqual([1, 2, 3]);
  });
});

describe('loadFullChain', () => {
  // future dates: loadMeta leaves expired expirations out (GEX-H4)
  test('a lazy provider is assembled expiration by expiration', async () => {
    const lazy: DataProvider = {
      id: 'lazy-test', label: 'lazy', description: '', mode: 'lazy', setup: 'none', supportsToken: false, needsKeyFor: () => false,
      fetchMeta: async (symbol) => ({ symbol, underlyingPrice: 50, expirations: ['2099-10-16', '2099-10-23'] }),
      fetchExpiration: async (symbol, exp) => [q(symbol, exp)],
    };
    const c = await loadFullChain(lazy, 'SPY', ctx);
    expect(c.expirations).toEqual(['2099-10-16', '2099-10-23']);
    expect(c.quotes.map((x) => x.expiration)).toEqual(['2099-10-16', '2099-10-23']);
  });
});

describe('remembered tickers', () => {
  const memory = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  };

  test('nothing remembered means the preset of required tickers', () => {
    expect(loadBackupChoice(memory())).toEqual({ mode: 'preset' });
  });

  test('the last choice comes back: chosen tickers, all data; choosing the preset forgets it', () => {
    const s = memory();
    saveBackupChoice({ mode: 'custom', tickers: ['SPY', 'NDX', 'SPY'] }, s);
    expect(loadBackupChoice(s)).toEqual({ mode: 'custom', tickers: ['SPY', 'NDX'] });
    saveBackupChoice({ mode: 'all' }, s);
    expect(loadBackupChoice(s)).toEqual({ mode: 'all' });
    saveBackupChoice({ mode: 'current' }, s);
    expect(loadBackupChoice(s)).toEqual({ mode: 'current' });
    saveBackupChoice({ mode: 'preset' }, s);
    expect(loadBackupChoice(s)).toEqual({ mode: 'preset' });
  });

  test('damaged, empty or blocked storage gives the preset, never an error', () => {
    const get = (v: string | null) => ({ getItem: () => v, setItem: () => {}, removeItem: () => {} });
    for (const raw of ['{oops', '{"mode":"custom","tickers":[]}', '{"mode":"custom","tickers":["../x"]}', '{"mode":"weird"}', '"x"']) expect(loadBackupChoice(get(raw))).toEqual({ mode: 'preset' });
    expect(loadBackupChoice({ getItem: () => { throw new Error('blocked'); }, setItem: () => {}, removeItem: () => {} })).toEqual({ mode: 'preset' });
    expect(() => saveBackupChoice({ mode: 'all' }, { getItem: () => null, setItem: () => { throw new Error('full'); }, removeItem: () => {} })).not.toThrow();
    expect(loadBackupChoice(null)).toEqual({ mode: 'preset' });
  });

  test('typed tickers: any separator, any case, no duplicates, bad names are reported', () => {
    expect(parseTickerInput('spy, ndx;qqq  SPY')).toEqual({ tickers: ['SPY', 'NDX', 'QQQ'], rejected: [] });
    expect(parseTickerInput('SPY ../x $(id)')).toEqual({ tickers: ['SPY'], rejected: ['../X', '$(ID)'] });
    expect(parseTickerInput('   ')).toEqual({ tickers: [], rejected: [] });
    expect(parseTickerInput('/es es1! ES /zz')).toEqual({ tickers: ['/ES', 'ES'], rejected: ['/ZZ'] });
  });
});

describe('a backup of old data keeps its dates (review G-13)', () => {
  const CLICK = new Date('2026-12-23T16:00:00Z'); // 11:00 in New York
  const EXPIRATIONS = ['2026-12-10', '2026-12-18', '2027-01-15'];
  // Yahoo style: an IV and no greeks, so gamma is the model's and depends on the moment it is valued at
  const file = (symbol: string, updated?: string, date?: string) => JSON.stringify({
    symbol, updated, date, underlyingPrice: 100, greeks: { enabled: true }, expirations: EXPIRATIONS,
    quotes: EXPIRATIONS.flatMap((expiration) => [90, 95, 100, 105, 110].flatMap((strike, i) => (['call', 'put'] as const).map((side) => ({
      symbol: `${symbol}${expiration.slice(2).replaceAll('-', '')}${side === 'call' ? 'C' : 'P'}${String(strike * 1000).padStart(8, '0')}`,
      expiration, side, strike, bid: 1, ask: 1.1, mid: 1.05, last: 1, volume: 5, openInterest: side === 'call' ? 100 + 90 * i : 500 - 70 * i, iv: 0.2,
    })))),
  });
  const DAY = '2026-12-10';
  const archive = async (id = DAY, texts: Record<string, string> = { SPY: file('SPY', '2026-12-10T20:05:11.250000-05:00', DAY) }) =>
    openSnapshot(id, await buildBackupZip(id, Object.entries(texts).map(([symbol, text]) => ({ symbol, text }))));

  /** What the app shows with a provider at a valuation time (null = the real clock): the live expirations and the levels. */
  const screen = async (provider: DataProvider, at: number | null, symbol = 'SPY') => {
    setValuationTime(at);
    try {
      const { meta, chain } = await loadBoth(provider, symbol);
      return { expirations: meta.expirations, levels: computeGexLevels(chain.quotes.filter((x) => meta.expirations.includes(x.expiration)), chain.underlyingPrice!, symbol) };
    } finally {
      setValuationTime(null);
    }
  };
  const loadBoth = async (provider: DataProvider, symbol: string) => ({ meta: await loadMeta(provider, symbol, ctx), chain: await loadFullChain(provider, symbol, ctx) });
  const backupAt = async (provider: DataProvider, at: number | null, symbols: string[], taken = new Set<string>()) => {
    setValuationTime(at);
    try {
      return await makeBackup({ provider, ctx, symbols, taken, now: CLICK });
    } finally {
      setValuationTime(null);
    }
  };

  test('an open archive: the id is the moment the archive is valued at, the file keeps its dates, the levels are the same', async () => {
    const source = makeAsOfProvider(await archive());
    const at = snapshotValuationTime(DAY)!;
    const shown = await screen(source, at);
    expect(shown.expirations).toEqual(EXPIRATIONS);
    const out = await backupAt(source, at, ['SPY']);
    expect(out.id).toBe('2026-12-10-16-00');
    const back = openSnapshot(out.id, out.bytes);
    expect(JSON.parse((await back.read('SPY'))!)).toMatchObject({ updated: '2026-12-10T20:05:11.250000-05:00', date: DAY });
    expect(await screen(makeAsOfProvider(back), snapshotValuationTime(out.id))).toEqual(shown);
  });

  test('a second backup of the same archive does not step over the close, where the options of that day are gone', async () => {
    const source = makeAsOfProvider(await archive());
    const at = snapshotValuationTime(DAY)!;
    const out = await backupAt(source, at, ['SPY'], new Set(['2026-12-10-16-00']));
    expect(out.id).toBe('2026-12-10-15-59');
    expect((await screen(makeAsOfProvider(openSnapshot(out.id, out.bytes)), snapshotValuationTime(out.id))).expirations).toEqual(EXPIRATIONS);
  });

  test('an old cache file: the levels on the screen are valued now, so the id is now and the file keeps its own dates', async () => {
    const texts: Record<string, string> = { XSP: file('XSP', '2026-12-05T17:23:44.455000-05:00', '2026-12-04') };
    const cache: DataProvider = { ...bulkProvider('g13-old', ['XSP']), fetchAll: async (s) => chainFromCacheFile(s, JSON.parse(texts[s]), s) };
    const shown = await screen(cache, CLICK.getTime(), 'XSP');
    expect(shown.expirations).toEqual(['2027-01-15']);
    const out = await backupAt(cache, CLICK.getTime(), ['XSP']);
    expect(out.id).toBe('2026-12-23-11-00');
    const back = openSnapshot(out.id, out.bytes);
    expect(JSON.parse((await back.read('XSP'))!)).toMatchObject({ updated: '2026-12-05T17:23:44.455000-05:00', date: '2026-12-04', expirations: EXPIRATIONS });
    expect(await screen(makeAsOfProvider(back), snapshotValuationTime(out.id), 'XSP')).toEqual(shown);
  });

  test('tickers of different dates: every file keeps its own date under one id; a file without dates gets the moment of the snapshot', async () => {
    const snap = await archive('2026-12-18-15-00', {
      OLD: file('OLD', '2026-12-05T17:23:44-05:00', '2026-12-04'), NEW: file('NEW', '2026-12-18T14:58:00-05:00', '2026-12-18'),
      STAMP: file('STAMP', '2026-12-12T12:00:00-05:00'), NONE: file('NONE'),
    });
    const out = await backupAt(makeAsOfProvider(snap), snapshotValuationTime(snap.id), ['OLD', 'NEW', 'STAMP', 'NONE']);
    expect(out.id).toBe('2026-12-18-15-00');
    const back = openSnapshot(out.id, out.bytes);
    const dates = await Promise.all(['OLD', 'NEW', 'STAMP', 'NONE'].map(async (s) => JSON.parse((await back.read(s))!).date));
    expect(dates).toEqual(['2026-12-04', '2026-12-18', '2026-12-11', '2026-12-18']);
    expect(JSON.parse((await back.read('NONE'))!).updated).toBe('2026-12-18T15:00:00-05:00');
  });

  test('backupIdOfSnapshot: the next free minute, never past a settlement or midnight', () => {
    const id = (source: string, ...taken: string[]) => backupIdOfSnapshot(source, new Set(taken));
    expect(id('2026-12-10-11-00', '2026-12-10-11-00')).toBe('2026-12-10-11-01');
    expect(id('2026-12-10-09-30', '2026-12-10-09-30')).toBe('2026-12-10-09-29');
    expect(id('2026-12-10-16-01', '2026-12-10-16-01')).toBe('2026-12-10-16-02');
    expect(id('2026-12-10-23-59', '2026-12-10-23-59')).toBe('2026-12-10-23-58');
    expect(id('2026-12-24')).toBe('2026-12-24-13-00'); // an early close
    expect(id('2026-12-24', '2026-12-24-13-00')).toBe('2026-12-24-12-59');
    expect(() => id('latest')).toThrow(/bad snapshot id/);
  });
});

describe('a backup with a future (/ES)', () => {
  test('a future alone and in a list with a stock: in the backup and read back under its own name', async () => {
    const alone = await makeBackup({ provider: bulkProvider('fut-alone', ['/ES']), ctx, symbols: ['/ES'], taken: new Set(), now: NOW });
    expect(alone.tickers).toEqual(['/ES']);
    const out = await makeBackup({ provider: bulkProvider('fut-mixed', ['SPY', '/ES']), ctx, symbols: ['SPY', '/ES'], taken: new Set(), now: NOW, customLevels: { '/ES': [{ id: 'a', name: 'ES level', price: 6000 }] } });
    expect(out.failed).toEqual([]);
    const back = openSnapshot(out.id, out.bytes);
    expect(back.tickers).toEqual(['/ES', 'SPY']);
    expect(JSON.parse((await back.read('/ES'))!).symbol).toBe('/ES');
    expect(Object.keys(await back.customLevels())).toEqual(['/ES']);
    const [imported] = await importArchive(out.bytes);
    expect(imported.tickers).toEqual(['/ES', 'SPY']);
    // ES is the Eversource stock: the future never takes its name
    expect(await back.read('ES')).toBeNull();
    const asOf = makeAsOfProvider(back);
    expect((await asOf.fetchAll!('es1!', ctx)).symbol).toBe('/ES');
  });

  test('the opened backup shows the same quotes and levels, the unchanged-OI marks too', async () => {
    const text = JSON.stringify({
      symbol: '/ES', updated: '2026-10-09T15:00:00-04:00', date: '2026-10-09', underlyingPrice: 100, expirations: ['2026-10-16'],
      quotes: [90, 100, 110].flatMap((strike, i) => (['call', 'put'] as const).map((side) => ({
        symbol: `ES${side}${strike}`, expiration: '2026-10-16', side, strike, bid: 1, ask: 2, mid: 1.5, last: 1.5, volume: 1,
        openInterest: side === 'call' ? 100 + 90 * i : 500 - 70 * i, oiDate: i ? '2026-10-09' : '2026-10-07', iv: 0.2, gamma: 0.01, greeksSource: 'tradingview',
      }))),
    });
    const source: DataProvider = { ...bulkProvider('fut-levels', ['/ES']), fetchAll: async (s) => chainFromCacheFile(s, JSON.parse(text), s) };
    setValuationTime(NOW.getTime());
    try {
      const shown = await loadFullChain(source, '/ES', ctx);
      expect(shown.quotes.some((x) => x.oiStale)).toBe(true);
      const out = await makeBackup({ provider: source, ctx, symbols: ['/ES'], taken: new Set(), now: NOW });
      const opened = await loadFullChain(makeAsOfProvider(openSnapshot(out.id, out.bytes)), '/ES', ctx);
      expect(opened.quotes).toEqual(shown.quotes);
      expect(computeGexLevels(opened.quotes, opened.underlyingPrice!, '/ES')).toEqual(computeGexLevels(shown.quotes, shown.underlyingPrice!, '/ES'));
    } finally {
      setValuationTime(null);
    }
  });
});
