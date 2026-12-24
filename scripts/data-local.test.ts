/// <reference types="bun" />
/// <reference types="node" />

import { describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  afterCommit,
  buildPlist,
  commitAndPush,
  defaultRunnerPath,
  defaultStateDir,
  discardData,
  legacyPaths,
  migrateLegacy,
  migrationPlan,
  HELP,
  lockDecision,
  nextNyInstant,
  nextRun,
  NY_TZ,
  nySlotToLocal,
  partialSlotsNy,
  partialWindow,
  planJob,
  resolvePaths,
  runFlags,
  squashTip,
  tzOffsetMinutes,
  unpushedCommits,
  watchFlags,
  watchPauseMs,
  installRunnerDeps,
  zonedInstant,
} from './data-local';

describe('watch', () => {
  test('--watch and --interval=N are taken out of the arguments', () => {
    expect(watchFlags(['run', 'partial', '--tradingview', '--watch'])).toEqual({ watch: true, interval: 0, rest: ['run', 'partial', '--tradingview'], error: null });
    expect(watchFlags(['run', 'partial', '--interval=5', '--watch', '-l', '3'])).toEqual({ watch: true, interval: 5, rest: ['run', 'partial', '-l', '3'], error: null });
    expect(watchFlags(['run', 'partial', '--watch', '--interval=0'])).toMatchObject({ interval: 0, error: null });
    expect(watchFlags(['run', 'partial'])).toMatchObject({ watch: false, interval: 0, error: null });
  });

  test('wrong watch flags are an error', () => {
    expect(watchFlags(['run', 'partial', '--watch=5']).error).toBe('--watch takes no value; the pause is --interval=N (minutes)');
    expect(watchFlags(['run', 'partial', '--watch', '--interval']).error).toBe("--interval=N needs a whole number of minutes, got ''");
    expect(watchFlags(['run', 'partial', '--watch', '--interval=-1']).error).toBe("--interval=N needs a whole number of minutes, got '-1'");
    expect(watchFlags(['run', 'partial', '--interval=5']).error).toBe('--interval=N works with --watch only');
  });

  test('the pause after a run', () => {
    expect(watchPauseMs({ interval: 5, ok: true })).toBe(300_000);
    expect(watchPauseMs({ interval: 5, ok: false })).toBe(300_000);
    expect(watchPauseMs({ interval: 0, ok: true })).toBe(0);
    expect(watchPauseMs({ interval: 0, ok: false })).toBe(30_000);
  });
});

describe('runner packages', () => {
  test('a folder without package.json is left alone, a broken one is an error', () => {
    const dir = mkdtempSync(join(tmpdir(), 'runner-deps-'));
    try {
      installRunnerDeps(dir);
      expect(existsSync(join(dir, 'node_modules'))).toBe(false);
      writeFileSync(join(dir, 'package.json'), 'not json');
      expect(() => installRunnerDeps(dir)).toThrow('bun install failed in the runner');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('slots', () => {
  test('partial: the old hourly GitHub slots, Mon-Fri 8:45 .. 16:45 and 17:15, 18:15, 19:15 New York time', () => {
    const slots = partialSlotsNy();
    expect(slots.length).toBe(60);
    const monday = slots.filter((s) => s.weekday === 1).map((s) => `${s.hour}:${s.minute}`);
    expect(monday).toEqual(['8:45', '9:45', '10:45', '11:45', '12:45', '13:45', '14:45', '15:45', '16:45', '17:15', '18:15', '19:15']);
    expect(slots.some((s) => s.weekday === 0 || s.weekday === 6)).toBe(false);
  });

  test('New York offsets in summer and winter, wall clock to instant across the DST switch', () => {
    expect(tzOffsetMinutes(new Date('2026-07-01T12:00:00Z'), NY_TZ)).toBe(-240);
    expect(tzOffsetMinutes(new Date('2026-12-01T12:00:00Z'), NY_TZ)).toBe(-300);
    expect(zonedInstant(2026, 7, 1, 9, 45, NY_TZ).toISOString()).toBe('2026-07-01T13:45:00.000Z');
    expect(zonedInstant(2026, 12, 1, 9, 45, NY_TZ).toISOString()).toBe('2026-12-01T14:45:00.000Z');
    // Sunday 2026-11-01 is the switch back to EST: Monday 9:45 is 14:45 UTC
    expect(zonedInstant(2026, 11, 2, 9, 45, NY_TZ).toISOString()).toBe('2026-11-02T14:45:00.000Z');
  });

  test('a Mac on New York time keeps the slots as they are (the owner, EDT)', () => {
    const s = { weekday: 1, hour: 9, minute: 45 };
    expect(nySlotToLocal(s, NY_TZ, new Date('2026-10-26T12:00:00Z'))).toEqual(s);
  });

  test('another zone gets the converted wall clock, the weekday may change', () => {
    const ref = new Date('2026-10-26T12:00:00Z');
    // Berlin is on CET (UTC+1) from 2026-10-25, New York on EDT (UTC-4) until 11-01: 9:45 NY = 14:45 Berlin
    expect(nySlotToLocal({ weekday: 1, hour: 9, minute: 45 }, 'Europe/Berlin', ref)).toEqual({ weekday: 1, hour: 14, minute: 45 });
    // 19:15 NY on a Friday = 00:15 Saturday in Berlin
    expect(nySlotToLocal({ weekday: 5, hour: 19, minute: 15 }, 'Europe/Berlin', ref)).toEqual({ weekday: 6, hour: 0, minute: 15 });
    // Los Angeles is 3 hours behind all year: 8:45 NY = 5:45 LA
    expect(nySlotToLocal({ weekday: 3, hour: 8, minute: 45 }, 'America/Los_Angeles', ref)).toEqual({ weekday: 3, hour: 5, minute: 45 });
  });

  test('next run: the first slot strictly after now, Friday evening rolls over to Monday 8:45', () => {
    // Monday 2026-10-26 10:00 EDT = 14:00Z -> 10:45 EDT
    expect(nextRun(partialSlotsNy(), new Date('2026-10-26T14:00:00Z'))?.toISOString()).toBe('2026-10-26T14:45:00.000Z');
    // exactly on a slot -> the next one
    expect(nextNyInstant({ weekday: 1, hour: 10, minute: 45 }, new Date('2026-10-26T14:45:00Z')).toISOString()).toBe('2026-11-02T15:45:00.000Z');
    // Friday 2026-10-30 20:00 EDT -> Monday 2026-11-02 8:45 EST = 13:45Z
    expect(nextRun(partialSlotsNy(), new Date('2026-10-31T00:00:00Z'))?.toISOString()).toBe('2026-11-02T13:45:00.000Z');
  });
});

describe('partial window (the workflow guard)', () => {
  test('scheduled: weekdays from 8:40, final from 16:30; weekends and early runs skip; manual always runs', () => {
    expect(partialWindow({ weekday: 1, hour: 8, minute: 39 }, true).run).toBe(false);
    expect(partialWindow({ weekday: 1, hour: 8, minute: 45 }, true)).toEqual({ run: true, final: false, why: 'inside the market window' });
    expect(partialWindow({ weekday: 5, hour: 16, minute: 30 }, true).final).toBe(true);
    expect(partialWindow({ weekday: 5, hour: 23, minute: 59 }, true)).toEqual({ run: true, final: true, why: 'inside the market window' });
    expect(partialWindow({ weekday: 6, hour: 0, minute: 15 }, true).run).toBe(false); // a slot launchd catches up after wake on Saturday
    expect(partialWindow({ weekday: 0, hour: 12, minute: 0 }, false)).toEqual({ run: true, final: false, why: 'manual run' });
  });
});

describe('plist', () => {
  const plist = buildPlist({
    label: 'com.daggerok.gex-data',
    programArguments: ['/Users/me/.bun/bin/bun', '/w/data-runner/scripts/data-local.ts', 'run', 'partial', '--scheduled'],
    workingDirectory: '/w/data-runner',
    env: { PATH: '/usr/bin:/bin', GEX_DATA_LOG: '/ws/gex-data-state/gex-data.log' },
    slots: [{ weekday: 1, hour: 8, minute: 45 }, { weekday: 5, hour: 19, minute: 15 }],
    logPath: '/ws/gex-data-state/gex-data.log',
  });

  test('has the label, the program, one calendar dict per slot, the log for both streams and no RunAtLoad', () => {
    expect(plist).toContain('<key>Label</key>\n  <string>com.daggerok.gex-data</string>');
    expect(plist).toContain('    <string>--scheduled</string>');
    expect(plist).toContain('<dict><key>Weekday</key><integer>1</integer><key>Hour</key><integer>8</integer><key>Minute</key><integer>45</integer></dict>');
    expect(plist).toContain('<dict><key>Weekday</key><integer>5</integer><key>Hour</key><integer>19</integer><key>Minute</key><integer>15</integer></dict>');
    expect(plist.match(/gex-data\.log<\/string>/g)?.length).toBe(3); // env + StandardOutPath + StandardErrorPath
    expect(plist).toContain('<key>RunAtLoad</key>\n  <false/>');
    expect(plist.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
  });

  test('escapes XML in paths', () => {
    const p = buildPlist({ label: 'x', programArguments: ['/a & b/<c>'], workingDirectory: '/', env: {}, slots: [], logPath: '/l' });
    expect(p).toContain('<string>/a &amp; b/&lt;c&gt;</string>');
  });
});

describe('lock', () => {
  test('no lock: take it; a dead pid or garbage: stale (removed by the next run); a live pid: held', () => {
    expect(lockDecision(null, () => true).action).toBe('take');
    expect(lockDecision('not json', () => true).action).toBe('stale');
    const text = JSON.stringify({ pid: 42, job: 'partial', started: '2026-10-26T13:45:00Z' });
    expect(lockDecision(text, () => false).action).toBe('stale');
    expect(lockDecision(text, (pid) => pid === 42)).toEqual({ action: 'held', info: { pid: 42, job: 'partial', started: '2026-10-26T13:45:00Z' } });
  });
});

describe('jobs mirror their workflows', () => {
  const base = { dryRun: false, tickers: [] as string[], allTxt: 'AAPL\nMSFT\n\nNVDA\n', env: {} };

  test('partial: the hourly env, the archive and cache.json committed only on a final run, a Pages deploy every run', () => {
    const intraday = planJob('partial', { ...base, final: false });
    expect(intraday.env).toEqual({ MAX_EXPIRATIONS: '15', KEEP_EXPIRATIONS: '1', CONCURRENCY: '4', REQUEST_SLEEP: '0.1', HISTORY: '0', HISTORY_KEEP_DAYS: '14', HISTORY_KEEP_BACKUP_DAYS: '14' });
    expect(intraday.commit).toEqual(['api/options', 'api/charts', 'api/cache.json']);
    expect(intraday.deploy).toBe('always');
    const final = planJob('partial', { ...base, final: true, env: { HISTORY_KEEP_DAYS: '30' } });
    expect(final.env.HISTORY).toBe('1');
    expect(final.env.HISTORY_KEEP_DAYS).toBe('30');
    expect(final.commit).toEqual(['api/options', 'api/charts', 'api/cache.json', 'api/history']);
    expect(final.message).toBe('chore(data): archive the trading day [skip ci]');
    expect(planJob('partial', { ...base, final: false, scheduled: true }).commit).toEqual([]);
    expect(planJob('partial', { ...base, final: true, scheduled: true }).commit).toEqual(['api/history', 'api/cache.json']);
  });

  test('partial, manual: commits and pushes what it wrote, the day archive too when final', () => {
    const m = planJob('partial', { ...base, final: false, scheduled: false });
    expect(m.commit).toEqual(['api/options', 'api/charts', 'api/cache.json']);
    expect(m.message).toBe('chore(data): refresh option chains [skip ci]');
    expect(m.deploy).toBe('always');
    const mf = planJob('partial', { ...base, final: true, scheduled: false });
    expect(mf.commit).toEqual(['api/options', 'api/charts', 'api/cache.json', 'api/history']);
    expect(mf.message).toBe('chore(data): archive the trading day [skip ci]');
  });

  test('weekly: api/All.txt + ROTATE_STALE=500, all of api/ committed, deploy only after a push', () => {
    const w = planJob('weekly', { ...base, final: false });
    expect(w.env).toEqual({ TICKERS: 'AAPL MSFT NVDA', ROTATE_STALE: '500', MAX_FETCHES: '500', MAX_EXPIRATIONS: '50', REQUEST_SLEEP: '0.5' });
    expect(w.commit).toEqual(['api']);
    expect(w.deploy).toBe('pushed');
  });

  test('dry run: the fetcher gets DRY_RUN=1, the backup only prints what it would do', () => {
    expect(planJob('partial', { ...base, final: true, dryRun: true }).env.DRY_RUN).toBe('1');
    expect(planJob('weekly', { ...base, final: false, dryRun: true }).env.DRY_RUN).toBe('1');
    expect(planJob('backup', { ...base, final: false, dryRun: true, tickers: ['SPY'] }).command[0]).toBe('echo');
    expect(planJob('backup', { ...base, final: false, tickers: ['SPY', 'NDX'] }).command).toEqual(['bun', 'scripts/backtest-backup.ts', 'SPY', 'NDX']);
    expect(planJob('deps', { ...base, final: false }).commit).toEqual([]);
  });

  test('-l N (for tests): MAX_FETCHES beats the job value, nothing committed or deployed, the written paths are discarded', () => {
    const limited = planJob('partial', { ...base, final: false, limit: 3 });
    expect(limited.env.MAX_FETCHES).toBe('3');
    expect(limited.commit).toEqual([]);
    expect(limited.deploy).toBe('never');
    expect(limited.discard).toEqual(['api/options', 'api/charts', 'api/cache.json']);
    // in gex the limit caps the whole run: the chart pass and the rotation too, for every job
    expect(limited.env.CHART_MAX_FETCHES).toBe('3');
    expect(limited.env.ROTATE_STALE).toBe('0');
    // a scheduled final run commits only the archive, but a limit run throws away everything a manual run would commit
    expect(planJob('partial', { ...base, final: true, scheduled: true, limit: 3 }).discard).toEqual(['api/options', 'api/charts', 'api/cache.json', 'api/history']);
    const weekly = planJob('weekly', { ...base, final: false, limit: 2 });
    expect(weekly.env.MAX_FETCHES).toBe('2');
    expect(weekly.commit).toEqual([]);
    expect(weekly.discard).toEqual(['api']);
    const weekly3 = planJob('weekly', { ...base, final: false, limit: 3 }).env;
    expect([weekly3.MAX_FETCHES, weekly3.CHART_MAX_FETCHES, weekly3.ROTATE_STALE]).toEqual(['3', '3', '0']);
    // without a limit nothing is discarded and the workflow values stay
    expect(planJob('weekly', { ...base, final: false }).discard).toEqual([]);
    expect(planJob('weekly', { ...base, final: false }).env.MAX_FETCHES).toBe('500');
  });

  test('-p N: CONCURRENCY beats the job value, commits stay as they are', () => {
    const p = planJob('partial', { ...base, final: false, parallel: 2 });
    expect(p.env.CONCURRENCY).toBe('2');
    expect(p.commit).toEqual(['api/options', 'api/charts', 'api/cache.json']);
    expect(planJob('weekly', { ...base, final: false, parallel: 2 }).env.CONCURRENCY).toBe('2');
  });
});

describe('flags: -h, -l N, -p N (the same contract as every update-data script)', () => {
  test('every form of -l and -p, -h anywhere, other arguments kept in order', () => {
    expect(runFlags(['run', 'partial', '-l', '3', '-p', '2'])).toEqual({ limit: 3, parallel: 2, help: false, rest: ['run', 'partial'], error: null });
    expect(runFlags(['run', 'weekly', '--limit=4', '--parallel', '5'])).toMatchObject({ limit: 4, parallel: 5, rest: ['run', 'weekly'] });
    expect(runFlags(['run', 'backup', '-l7', 'SPY', '-p8', '--dry-run'])).toMatchObject({ limit: 7, parallel: 8, rest: ['run', 'backup', 'SPY', '--dry-run'] });
    expect(runFlags(['status', '-h']).help).toBe(true);
    expect(runFlags(['--help']).help).toBe(true);
    expect(runFlags(['logs', '-n', '200'])).toMatchObject({ help: false, rest: ['logs', '-n', '200'], error: null });
  });

  test('a wrong value is an error in the words of the shared block', () => {
    expect(runFlags(['run', 'partial', '-l', 'x']).error).toBe("-l needs a positive number, got 'x'");
    expect(runFlags(['run', 'partial', '-l', '0']).error).toBe("-l needs a positive number, got '0'");
    expect(runFlags(['run', 'partial', '-l']).error).toBe("-l needs a positive number, got ''");
    expect(runFlags(['run', 'partial', '--parallel=']).error).toBe("-p needs a positive number, got ''");
  });
});

describe('paths and help', () => {
  test('the runner sits next to the checkout under .worktrees/<repo>/data-runner; env overrides every path', () => {
    expect(defaultRunnerPath('/ws/gex')).toBe('/ws/.worktrees/gex/data-runner');
    const p = resolvePaths({ GEX_DATA_HOME: '/h', GEX_DATA_PLIST: '/p.plist', GEX_DATA_LOG: '/l.log', GEX_DATA_RUNNER: '/r' }, '/ws/gex');
    expect(p).toMatchObject({ home: '/h', lock: '/h/run.lock', state: '/h/state.json', plist: '/p.plist', log: '/l.log', runner: '/r', label: 'com.daggerok.gex-data' });
    expect(resolvePaths({}, '/ws/gex').plist).toMatch(/Library\/LaunchAgents\/com\.daggerok\.gex-data\.plist$/);
  });

  test('log, state and lock default to gex-data-state next to the main checkout (../gex-data-state from gex)', () => {
    expect(defaultStateDir('/ws/gex')).toBe('/ws/gex-data-state');
    // a workspace with a .claude setup keeps it in .claude/tmp-gex-data-state, nothing at its root
    expect(defaultStateDir('/ws/gex', (p) => p === '/ws/.claude')).toBe('/ws/.claude/tmp-gex-data-state');
    expect(defaultStateDir('/ws/gex', (p) => p === '/other/.claude')).toBe('/ws/gex-data-state');
    const p = resolvePaths({}, '/ws/gex');
    expect(p).toMatchObject({ home: '/ws/gex-data-state', log: '/ws/gex-data-state/gex-data.log', state: '/ws/gex-data-state/state.json', lock: '/ws/gex-data-state/run.lock' });
    // GEX_DATA_HOME alone moves the log with it; GEX_DATA_LOG still overrides the log alone
    expect(resolvePaths({ GEX_DATA_HOME: '/h' }, '/ws/gex').log).toBe('/h/gex-data.log');
    expect(resolvePaths({ GEX_DATA_HOME: '/h', GEX_DATA_LOG: '/x/y.log' }, '/ws/gex')).toMatchObject({ home: '/h', log: '/x/y.log' });
  });

  test('help lists every package.json data:* command', () => {
    const pkg = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8')) as { scripts: Record<string, string> };
    const cmds = Object.keys(pkg.scripts).filter((k) => k.startsWith('data:'));
    expect(cmds.length).toBe(8);
    for (const c of cmds) expect(HELP).toContain(`./scripts/data-local.ts ${c.slice('data:'.length)}`);
  });

  test('help lists -l and -p with their env vars, -l says for tests', () => {
    expect(HELP).toContain('-l N, --limit N');
    expect(HELP).toContain('for tests');
    expect(HELP).toContain('MAX_FETCHES=N');
    expect(HELP).toContain('-p N, --parallel N');
    expect(HELP).toContain('CONCURRENCY=N');
    expect(HELP).toContain('in gex -l and -p count tickers (options and charts)');
  });
});

describe('migration from ~/Library (first version)', () => {
  const legacy = legacyPaths('/Users/me');
  const p = resolvePaths({}, '/ws/gex');

  test('the old paths are the ones PR #240 used', () => {
    expect(legacy).toEqual({
      dir: '/Users/me/Library/Application Support/gex-data',
      log: '/Users/me/Library/Logs/gex-data.log',
      state: '/Users/me/Library/Application Support/gex-data/state.json',
      lock: '/Users/me/Library/Application Support/gex-data/run.lock',
    });
  });

  test('moves the old log and state when the new place has none; never the lock', () => {
    const plan = migrationPlan(p, legacy, (f) => f.startsWith('/Users/me/'));
    expect(plan.moves).toEqual([
      { from: legacy.log, to: '/ws/gex-data-state/gex-data.log' },
      { from: legacy.state, to: '/ws/gex-data-state/state.json' },
    ]);
    expect(plan.kept).toEqual([]);
  });

  test('nothing old -> nothing to do; a file already at the new place wins and the old one is kept', () => {
    expect(migrationPlan(p, legacy, () => false)).toEqual({ moves: [], kept: [] });
    const plan = migrationPlan(p, legacy, (f) => f === legacy.state || f === p.state || f === legacy.log);
    expect(plan.moves).toEqual([{ from: legacy.log, to: p.log }]);
    expect(plan.kept).toEqual([{ from: legacy.state, to: p.state }]);
  });

  test('env overrides that point at the old paths mean no move', () => {
    const same = resolvePaths({ GEX_DATA_HOME: legacy.dir, GEX_DATA_LOG: legacy.log }, '/ws/gex');
    expect(migrationPlan(same, legacy, () => true).moves).toEqual([]);
  });

  test('migrateLegacy moves the files on disk, drops a stale old lock and the empty old folder', () => {
    const root = join(__dirname, '..', '.temp', 'data-local-migrate');
    rmSync(root, { recursive: true, force: true });
    const old = legacyPaths(join(root, 'home'));
    mkdirSync(old.dir, { recursive: true });
    mkdirSync(join(root, 'home', 'Library', 'Logs'), { recursive: true });
    writeFileSync(old.log, 'old log\n');
    writeFileSync(old.state, '{"partial":{}}\n');
    writeFileSync(old.lock, JSON.stringify({ pid: 2 ** 22 + 12345, job: 'partial', started: 'x' })); // no such pid
    const np = resolvePaths({}, join(root, 'ws', 'gex'));
    const lines: string[] = [];
    expect(migrateLegacy(np, old, (l) => lines.push(l))).toBe(true);
    expect(readFileSync(np.log, 'utf8')).toBe('old log\n');
    expect(readFileSync(np.state, 'utf8')).toBe('{"partial":{}}\n');
    expect(existsSync(old.log) || existsSync(old.state) || existsSync(old.lock) || existsSync(old.dir)).toBe(false);
    expect(lines.length).toBe(2);
    // a second run finds nothing to move
    expect(migrateLegacy(np, old, (l) => lines.push(l))).toBe(true);
    expect(lines.length).toBe(2);
    rmSync(root, { recursive: true, force: true });
  });

  test('migrateLegacy refuses while a live process holds the old lock', () => {
    const root = join(__dirname, '..', '.temp', 'data-local-migrate-held');
    rmSync(root, { recursive: true, force: true });
    const old = legacyPaths(join(root, 'home'));
    mkdirSync(old.dir, { recursive: true });
    writeFileSync(old.state, '{}');
    writeFileSync(old.lock, JSON.stringify({ pid: process.pid, job: 'partial', started: 'x' }));
    const np = resolvePaths({}, join(root, 'ws', 'gex'));
    expect(migrateLegacy(np, old, () => {})).toBe(false);
    expect(existsSync(old.state)).toBe(true);
    expect(existsSync(np.state)).toBe(false);
    rmSync(root, { recursive: true, force: true });
  });
});

describe('unpushedCommits (the runner after a squash of main)', () => {
  const { spawnSync } = require('node:child_process') as typeof import('node:child_process');
  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: 'test', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'test', GIT_COMMITTER_EMAIL: 'test@example.com',
    GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null',
  };
  const git = (cwd: string, ...args: string[]): string => {
    const r = spawnSync('git', args, { cwd, encoding: 'utf8', env });
    if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const commit = (cwd: string, text: string, subject: string) => {
    writeFileSync(join(cwd, 'data.json'), text);
    git(cwd, 'add', '-A');
    git(cwd, 'commit', '-q', '-m', subject);
  };

  test('the old tip of a rewritten origin/main is pushed work, a commit made on top of it is not', () => {
    const root = mkdtempSync(join(tmpdir(), 'gex-runner-'));
    try {
      const remote = join(root, 'remote.git');
      const repo = join(root, 'repo');
      git(root, 'init', '-q', '--bare', '-b', 'main', remote);
      git(root, 'init', '-q', '-b', 'main', repo);
      git(repo, 'remote', 'add', 'origin', remote);
      commit(repo, '0', 'feat: code');
      commit(repo, '1', 'chore(data): 1');
      commit(repo, '2', 'chore(data): 2');
      git(repo, 'push', '-q', 'origin', 'HEAD:main');
      git(repo, 'fetch', '-q', 'origin', 'main');
      expect(unpushedCommits(repo).out).toBe('0');

      // somebody squashes the two data commits and force-pushes main
      const squashed = git(repo, 'commit-tree', 'HEAD^{tree}', '-p', 'HEAD~2', '-m', 'chore(data): squash 2 data commits');
      git(repo, 'push', '-q', '--force', 'origin', `${squashed}:refs/heads/main`);
      git(repo, 'fetch', '-q', 'origin', 'main');
      expect(git(repo, 'rev-list', '--count', 'origin/main..HEAD')).toBe('2'); // the old check would stop the runner here
      expect(unpushedCommits(repo).out).toBe('0');

      // a commit whose push failed is still reported
      commit(repo, '3', 'chore(data): not pushed');
      const left = unpushedCommits(repo);
      expect(left.out).toBe('1');
      expect(left.list).toContain('not pushed');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test('discardData after a limit run: listed paths back as committed, new files there gone, other paths untouched', () => {
    const repo = mkdtempSync(join(tmpdir(), 'gex-discard-'));
    try {
      git(repo, 'init', '-q', '-b', 'main');
      mkdirSync(join(repo, 'api', 'options'), { recursive: true });
      writeFileSync(join(repo, 'api', 'options', 'SPY.json'), 'old');
      writeFileSync(join(repo, 'api', 'cache.json'), 'old');
      writeFileSync(join(repo, 'notes.txt'), 'old');
      git(repo, 'add', '-A');
      git(repo, 'commit', '-q', '-m', 'feat: data');
      // what a limit run writes, plus a change outside the job's paths
      writeFileSync(join(repo, 'api', 'options', 'SPY.json'), 'new');
      writeFileSync(join(repo, 'api', 'options', 'NEW.json'), 'new');
      mkdirSync(join(repo, 'api', 'charts'), { recursive: true });
      writeFileSync(join(repo, 'api', 'charts', 'SPY.json'), 'new');
      writeFileSync(join(repo, 'notes.txt'), 'mine');

      discardData(repo, ['api/options', 'api/charts', 'api/cache.json']);

      expect(readFileSync(join(repo, 'api', 'options', 'SPY.json'), 'utf8')).toBe('old');
      expect(existsSync(join(repo, 'api', 'options', 'NEW.json'))).toBe(false);
      expect(existsSync(join(repo, 'api', 'charts'))).toBe(false);
      expect(readFileSync(join(repo, 'api', 'cache.json'), 'utf8')).toBe('old');
      expect(readFileSync(join(repo, 'notes.txt'), 'utf8')).toBe('mine');
      expect(git(repo, 'status', '--porcelain')).toBe('M notes.txt');
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  test('--no-push: commitAndPush commits but does not push, and says how to push', () => {
    const root = mkdtempSync(join(tmpdir(), 'gex-nopush-'));
    try {
      const remote = join(root, 'remote.git');
      const repo = join(root, 'repo');
      git(root, 'init', '-q', '--bare', '-b', 'main', remote);
      git(root, 'init', '-q', '-b', 'main', repo);
      git(repo, 'remote', 'add', 'origin', remote);
      // commitAndPush runs git without the helper's env, so the identity must be in the repo config
      git(repo, 'config', 'user.name', 'Demo');
      git(repo, 'config', 'user.email', 'demo@example.invalid');
      commit(repo, '0', 'feat: code');
      git(repo, 'push', '-q', 'origin', 'HEAD:main');
      mkdirSync(join(repo, 'api'), { recursive: true });
      writeFileSync(join(repo, 'api', 'cache.json'), 'new');
      const plan = { commit: ['api/cache.json'], message: 'chore(data): test' } as unknown as Parameters<typeof commitAndPush>[1];
      const paths = { runner: repo } as unknown as Parameters<typeof commitAndPush>[0];
      const logs: string[] = [];
      const r = commitAndPush(paths, plan, (s) => logs.push(s), { noPush: true });
      expect(r.pushed).toBe(false);
      expect(r.why).toContain('--no-push');
      expect(r.why).toContain(`git -C ${repo} push origin HEAD:main`);
      expect(git(repo, 'log', '-1', '--format=%s')).toBe('chore(data): test');
      expect(git(repo, 'rev-list', '--count', 'origin/main..HEAD')).toBe('1');
      expect(git(root, '--git-dir', remote, 'log', '-1', '--format=%s', 'main')).toBe('feat: code'); // the remote did not move
      expect(logs).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test('--no-push: no deploy and no reset (the commit stays); without it the old behaviour', () => {
    for (const deploy of ['always', 'pushed', 'never'] as const) {
      expect(afterCommit(true, deploy, true)).toEqual({ deploy: false, reset: false });
      expect(afterCommit(true, deploy, false)).toEqual({ deploy: false, reset: false });
    }
    expect(afterCommit(false, 'always', false)).toEqual({ deploy: true, reset: true });
    expect(afterCommit(false, 'pushed', true)).toEqual({ deploy: true, reset: true });
    expect(afterCommit(false, 'pushed', false)).toEqual({ deploy: false, reset: true });
    expect(afterCommit(false, 'never', true)).toEqual({ deploy: false, reset: true });
  });
});

describe('squash of the data commits at the tip after a push', () => {
  const { spawnSync } = require('node:child_process') as typeof import('node:child_process');
  const git = (cwd: string, ...args: string[]): string => {
    const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const write = (cwd: string, text: string) => {
    mkdirSync(join(cwd, 'api'), { recursive: true });
    writeFileSync(join(cwd, 'api', 'cache.json'), text);
  };
  const plan = { commit: ['api/cache.json'], message: 'chore(data): refresh option chains [skip ci]' } as unknown as Parameters<typeof commitAndPush>[1];

  /** A bare remote with a code commit and `rows` data commits, the clone on main, and the place where the runner works. */
  const place = (where: 'clone' | 'worktree', rows: number) => {
    const root = mkdtempSync(join(tmpdir(), 'gex-squash-'));
    const remote = join(root, 'remote.git');
    const clone = join(root, 'gex');
    git(root, 'init', '-q', '--bare', '-b', 'main', remote);
    git(root, 'init', '-q', '-b', 'main', clone);
    git(clone, 'remote', 'add', 'origin', remote);
    git(clone, 'config', 'user.name', 'Demo');
    git(clone, 'config', 'user.email', 'demo@example.invalid');
    git(clone, 'config', 'commit.gpgsign', 'false');
    git(clone, 'commit', '-q', '--allow-empty', '-m', 'feat: first');
    git(clone, 'commit', '-q', '--allow-empty', '-m', 'feat: code');
    for (let i = 1; i <= rows; i++) {
      write(clone, `old ${i}`);
      git(clone, 'add', '-A');
      git(clone, 'commit', '-q', '-m', 'chore(data): update data');
    }
    git(clone, 'push', '-q', 'origin', 'HEAD:main');
    const runner = where === 'clone' ? clone : join(root, 'data-runner');
    if (where === 'worktree') git(clone, 'worktree', 'add', '-q', '--detach', runner, 'origin/main');
    const logs: string[] = [];
    return {
      root, clone, runner, logs,
      code: git(clone, 'rev-parse', `HEAD~${rows}`),
      tip: () => git(remote, 'rev-parse', 'main'),
      subjects: () => git(remote, 'log', '--format=%s', 'main').split('\n'),
      show: (rev: string) => git(remote, 'show', rev),
      parent: () => git(remote, 'rev-parse', 'main~1'),
      run: (text: string, opts: Parameters<typeof commitAndPush>[3]) => {
        write(runner, text);
        return commitAndPush({ runner } as unknown as Parameters<typeof commitAndPush>[0], plan, (s) => logs.push(s), opts);
      },
      done: () => rmSync(root, { recursive: true, force: true }),
    };
  };

  for (const where of ['clone', 'worktree'] as const) {
    const name = where === 'clone' ? 'the clone on main' : 'the detached worktree';

    test(`${name}: the 10th data commit makes the row one commit with the same tree, the code commit keeps its hash`, () => {
      const t = place(where, 9);
      try {
        const r = t.run('new', { squash: { after: 10, final: false } });
        expect(r).toEqual({ pushed: true, why: 'pushed, data commits squashed' });
        expect(t.subjects()).toEqual(['chore(data): update data (squash of 10)', 'feat: code', 'feat: first']);
        expect(t.show('main:api/cache.json')).toBe('new');
        expect(git(t.runner, 'rev-parse', `${t.tip()}^{tree}`)).toBe(git(t.runner, 'rev-parse', 'HEAD^{tree}')); // HEAD is still the pushed data commit
        expect(git(t.runner, 'log', '-1', '--format=%b', t.tip())).toBe('[skip ci]');
        expect(t.parent()).toBe(t.code);
        // the runner is not stopped by its own squash, neither before nor after the reset runJob does
        expect(git(t.runner, 'rev-parse', 'origin/main')).toBe(t.tip());
        expect(unpushedCommits(t.runner).out).toBe('0');
        git(t.runner, 'reset', '-q', '--hard', 'origin/main');
        expect(unpushedCommits(t.runner).out).toBe('0');
        expect(git(t.runner, 'status', '--porcelain')).toBe('');
        // and the next run goes on top of it
        expect(t.run('newer', { squash: { after: 10, final: false } }).why).toBe('pushed');
        expect(t.subjects().slice(0, 3)).toEqual(['chore(data): refresh option chains [skip ci]', 'chore(data): update data (squash of 10)', 'feat: code']);
      } finally {
        t.done();
      }
    });

    test(`${name}: a final run squashes 2; below the limit and with SQUASH_AFTER=0 nothing is rewritten`, () => {
      const t = place(where, 1);
      try {
        expect(t.run('a', { squash: { after: 0, final: true } }).why).toBe('pushed');
        expect(t.run('b', { squash: { after: 10, final: false } }).why).toBe('pushed');
        expect(t.subjects().length).toBe(5);
        git(t.runner, 'reset', '-q', '--hard', `${t.code}`);
        git(t.runner, 'push', '-q', '--force', 'origin', 'HEAD:main');
        expect(t.run('c', { squash: { after: 10, final: true } }).why).toBe('pushed'); // one data commit: nothing to fold
        expect(t.run('d', { squash: { after: 10, final: true } }).why).toBe('pushed, data commits squashed');
        expect(t.subjects()).toEqual(['chore(data): update data (squash of 2)', 'feat: code', 'feat: first']);
        expect(t.show('main:api/cache.json')).toBe('d');
        expect(t.parent()).toBe(t.code);
      } finally {
        t.done();
      }
    });

    test(`${name}: --no-push commits, squashes nothing and does not touch the remote`, () => {
      const t = place(where, 12);
      try {
        const before = t.tip();
        expect(t.run('new', { noPush: true, squash: { after: 10, final: true } }).pushed).toBe(false);
        expect(t.tip()).toBe(before);
        expect(git(t.runner, 'rev-parse', 'HEAD~1')).toBe(before);
        expect(unpushedCommits(t.runner).out).toBe('1');
        expect(t.logs).toEqual([]);
      } finally {
        t.done();
      }
    });
  }

  test('main moved after our push: the lease refuses, nothing is rewritten', () => {
    const t = place('worktree', 12);
    try {
      git(t.clone, 'commit', '-q', '--allow-empty', '-m', 'fix: somebody else');
      git(t.clone, 'push', '-q', 'origin', 'HEAD:main');
      const moved = t.tip();
      expect(squashTip(t.runner, { after: 10, final: false }, (s) => t.logs.push(s))).toBe(false);
      expect(t.tip()).toBe(moved);
      expect(t.logs.join()).toContain('main is not rewritten');
    } finally {
      t.done();
    }
  });

  test('main moved before our push: the data commit is rebased, a code commit ends the row and keeps its hash', () => {
    const t = place('worktree', 12);
    try {
      // the worktree shares the refs of the clone, so the other commit comes from a second clone
      const other = join(t.root, 'other');
      git(t.root, 'clone', '-q', join(t.root, 'remote.git'), other);
      git(other, '-c', 'user.name=Demo', '-c', 'user.email=demo@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'fix: somebody else');
      git(other, 'push', '-q', 'origin', 'HEAD:main');
      const moved = t.tip();
      expect(t.run('new', { squash: { after: 10, final: true } })).toEqual({ pushed: true, why: 'pushed after a rebase' });
      expect(t.parent()).toBe(moved);
      expect(t.subjects().length).toBe(16); // 2 code, 12 data, the other one, ours
    } finally {
      t.done();
    }
  });

  // finding G-5: another run squashes main and a pull request is merged while this run works
  const xy = (x: number, y: number) => JSON.stringify({ x, gap: Array.from({ length: 12 }, (_, i) => i), y }, null, 2);
  const otherRun = (t: ReturnType<typeof place>, squash: number) => {
    const other = join(t.root, 'other');
    git(t.root, 'clone', '-q', join(t.root, 'remote.git'), other);
    git(other, 'config', 'user.name', 'Demo');
    git(other, 'config', 'user.email', 'demo@example.invalid');
    if (squash) {
      git(other, 'reset', '-q', '--soft', `HEAD~${squash}`);
      git(other, 'commit', '-q', '-m', `chore(data): update data (squash of ${squash})`);
    }
    write(other, xy(11, 0));
    git(other, 'commit', '-q', '-am', 'chore(data): update data');
    writeFileSync(join(other, 'app.ts'), 'merged');
    git(other, 'add', '-A');
    git(other, 'commit', '-q', '-m', 'feat: merged');
    git(other, 'push', '-q', '--force', 'origin', 'HEAD:main');
  };

  for (const squash of [0, 4]) {
    test(`main moved ${squash ? 'and was squashed' : 'without a squash'} before our push: its fresh data and code stay, only our commit is replayed`, () => {
      const t = place('worktree', 3);
      try {
        expect(t.run(xy(3, 0), {}).why).toBe('pushed'); // the 4th data commit, readable JSON
        otherRun(t, squash);
        expect(t.run(xy(3, 7), {}).why).toBe('pushed after a rebase');
        expect(JSON.parse(t.show('main:api/cache.json'))).toMatchObject({ x: 11, y: 7 });
        expect(t.show('main:app.ts')).toBe('merged');
        expect(t.subjects().length).toBe(squash ? 6 : 9); // 2 code, the old row or its squash, the other run, the merge, ours
      } finally {
        t.done();
      }
    });
  }

  test('a refused push on top of an earlier commit that was never pushed stops: nothing is dropped, nothing is pushed', () => {
    const t = place('worktree', 3);
    try {
      expect(t.run(xy(3, 0), { noPush: true }).pushed).toBe(false);
      otherRun(t, 0);
      const moved = t.tip();
      expect(() => t.run(xy(3, 7), {})).toThrow('never pushed');
      expect(t.tip()).toBe(moved);
      expect(unpushedCommits(t.runner).out).toBe('2');
    } finally {
      t.done();
    }
  });
});
