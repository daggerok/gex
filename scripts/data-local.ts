#!/usr/bin/env -S bun --no-env-file
/**
 * Local data runner (owner, 2026-10-26): the frequent data work runs on the owner's Mac, GitHub keeps only rare schedules.
 *
 * WHY: the hourly refresh of GitHub Actions fires 2 or 3 of its 9 weekday slots, late; the laptop runs every slot (launchd
 * also runs a slot missed during sleep once after wake), and its pushes keep the repository active, so GitHub never disables
 * the remaining schedules (60 days without activity). All fetch logic stays in scripts/options-data.ts; this module only
 * schedules it, commits the same files the workflows commit and pushes them.
 *
 * WHERE IT RUNS: a dedicated worktree on origin/main (default `<parent of the checkout>/.worktrees/<repo>/data-runner`, a
 * detached HEAD), never the owner's checkout. Every run resets it to origin/main first (only when it holds no unpushed commit).
 *
 * COMMANDS (package.json `data:*`, `./scripts/data-local.ts help`):
 *   setup                 first time and repair: checks bun, git, gh and the network, creates or repairs the runner worktree,
 *                         writes and loads the launchd agent, runs a dry check of the partial job, prints the status
 *   status                schedule, next and last run per job, last pushed data commit, lock, log size
 *   logs [-n N]           follow the log (with -n N: print the last N lines and stop)
 *   run <job> [--dry-run] run a job now in the foreground (jobs: partial, weekly, backup [tickers], deps); --no-push commits what a
 *                         manual run commits but pushes nothing, requests no deploy and keeps the commit in the runner; -l N / --limit N
 *                         (for tests: MAX_FETCHES, CHART_MAX_FETCHES = N, ROTATE_STALE=0) commits and deploys nothing and discards the data it wrote, -p N /
 *                         --parallel N sets CONCURRENCY=N; a flag beats the job's own value, a wrong value exits 2
 *   pause | resume        unload or load the launchd agent, the plist stays
 *   uninstall             unload the agent and delete its plist
 *   advanced: install, unlock, runner, migrate (each also part of setup or of a run); --no-load and --dry-run never touch launchd
 *
 * JOBS (the same work as the workflows):
 *   partial  update-partial-data.yml: the default tickers; from 16:30 New York time a FINAL run that writes and commits the
 *            day zip (api/history) and api/cache.json; every run then asks GitHub for a Pages deploy (the deploy refreshes
 *            the default tickers itself). A MANUAL run commits and pushes the data it wrote (api/options, api/charts,
 *            api/cache.json, plus api/history when final); a SCHEDULED one never commits the hourly JSON. Scheduled by launchd at the old New York slots
 *   weekly   update-data.yml: defaults + api/All.txt + ROTATE_STALE=500, commits api/, starts the Pages deploy. Manual here
 *            (GitHub runs it on Saturday)
 *   backup   backtest-backup.yml: one backup zip of the given tickers (default the preset), commits api/history. Manual here
 *   deps     npm-check-updates.yml: lists the newer dependency versions, changes nothing. Manual here
 *
 * SAFETY: one run at a time (lock file with the pid; a lock whose pid is dead is removed by the next run), a run skips
 * quietly when offline, a rejected push is retried once after a rebase on origin/main (the fresh data wins), a second
 * failure marks the run failed in the status and leaves the commit in the runner (the next run stops and says so).
 *
 * SQUASH: after its push a run folds the row of `chore(data):` commits at the tip of main into one when there are
 * SQUASH_AFTER of them (default 10, 0 = never) or, from 16:30 New York time (a final run), 2 or more: the rules of
 * scripts/data-commit.ts, used by the intensive mode of the workflow. Other commits keep their hashes; --no-push never squashes.
 *
 * STATE (owner, 2026-10-26): log, state and lock live in `gex-data-state/` next to the main checkout, outside every repo:
 * if the checkout is `<workspace>/gex`, then `<workspace>/gex-data-state` (`../gex-data-state` from the gex folder), or
 * `<workspace>/.claude/tmp-gex-data-state` when the workspace has a `.claude` folder (owner 2026-12-14), with
 * `gex-data.log`, `state.json` and `run.lock` inside. It is resolved from the main checkout (`git rev-parse --git-common-dir`),
 * never from the runner worktree, which is reset every run. `data:status` prints the resolved absolute path. `data:setup`
 * moves the files of the first version (~/Library/Logs/gex-data.log, ~/Library/Application Support/gex-data/) there once.
 *
 * ENV: GEX_DATA_RUNNER (worktree path), GEX_DATA_HOME (lock and state, default `../.claude/tmp-gex-data-state` or `../gex-data-state` next to the checkout),
 * GEX_DATA_LOG (default `<GEX_DATA_HOME>/gex-data.log`), GEX_DATA_PLIST (default ~/Library/LaunchAgents/<label>.plist),
 * GEX_DATA_LABEL (default com.daggerok.gex-data), SQUASH_AFTER (see SQUASH), HISTORY_KEEP_DAYS / HISTORY_KEEP_BACKUP_DAYS (passed to the fetcher).
 */

/// <reference types="bun" />
/// <reference types="node" />

import { spawn, spawnSync } from "node:child_process";
import { lookup } from "node:dns/promises";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { messageArgs, parseSquashAfter, scanDepth, squashDecision, squashSubject, tipRun } from "./data-commit";
import { columnWriter, OUTPUT_REPO_COLUMN, outputPrefixConsole, outputWithColumn, wantsColumn } from "./output-column";

export const NY_TZ = "America/New_York";
export type Job = "partial" | "weekly" | "backup" | "deps";
export const JOBS: Job[] = ["partial", "weekly", "backup", "deps"];
export type Env = Record<string, string | undefined>;

// ---- Slots and time zones (pure) -------------------------------------------------------------

/** A launchd calendar slot: weekday 0 = Sunday .. 6 = Saturday, hour and minute of the wall clock. */
export interface Slot {
    weekday: number;
    hour: number;
    minute: number;
}

/**
 * The New York slots of the partial job, the old hourly GitHub schedule: Monday to Friday 8:45, 9:45 ... 16:45 (before the
 * open, then every hour) and 17:15, 18:15, 19:15 after the close (final runs).
 */
export function partialSlotsNy(): Slot[] {
    const out: Slot[] = [];
    for (let weekday = 1; weekday <= 5; weekday++) {
        for (let hour = 8; hour <= 16; hour++) out.push({ weekday, hour, minute: 45 });
        for (let hour = 17; hour <= 19; hour++) out.push({ weekday, hour, minute: 15 });
    }
    return out;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Wall clock of `date` in `tz`. */
export function wallClock(date: Date, tz: string): { year: number; month: number; day: number; weekday: number; hour: number; minute: number } {
    const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: tz,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        weekday: "short",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
    }).formatToParts(date);
    const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
    return {
        year: Number(get("year")),
        month: Number(get("month")),
        day: Number(get("day")),
        weekday: WEEKDAYS.indexOf(get("weekday")),
        hour: Number(get("hour")) % 24,
        minute: Number(get("minute")),
    };
}

/** Minutes `tz` is ahead of UTC at `date` (New York: -240 in summer, -300 in winter). */
export function tzOffsetMinutes(date: Date, tz: string): number {
    const w = wallClock(date, tz);
    const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute);
    return Math.round((asUtc - Math.floor(date.getTime() / 60000) * 60000) / 60000);
}

/** The instant of a wall clock time in `tz` (two passes settle the offset around a DST switch). */
export function zonedInstant(year: number, month: number, day: number, hour: number, minute: number, tz: string): Date {
    const guess = Date.UTC(year, month - 1, day, hour, minute);
    let t = guess - tzOffsetMinutes(new Date(guess), tz) * 60000;
    t = guess - tzOffsetMinutes(new Date(t), tz) * 60000;
    return new Date(t);
}

/** The next instant (strictly after `now`) of a New York slot. */
export function nextNyInstant(slot: Slot, now: Date): Date {
    const ny = wallClock(now, NY_TZ);
    for (let add = 0; add <= 7; add++) {
        const base = new Date(Date.UTC(ny.year, ny.month - 1, ny.day + add));
        if (base.getUTCDay() !== slot.weekday) continue;
        const at = zonedInstant(base.getUTCFullYear(), base.getUTCMonth() + 1, base.getUTCDate(), slot.hour, slot.minute, NY_TZ);
        if (at.getTime() > now.getTime()) return at;
    }
    const base = new Date(Date.UTC(ny.year, ny.month - 1, ny.day + 7));
    return zonedInstant(base.getUTCFullYear(), base.getUTCMonth() + 1, base.getUTCDate(), slot.hour, slot.minute, NY_TZ);
}

/**
 * The local wall clock slot launchd needs for a New York slot (launchd reads StartCalendarInterval in the Mac's own time zone).
 * Identity when the Mac is on New York time. In another zone it is right for the DST state at `ref`; in the weeks when the two
 * zones switch on different dates it is an hour off, and the partial job's own New York window guard catches that (setup
 * again after a switch rewrites the plist).
 */
export function nySlotToLocal(slot: Slot, localTz: string, ref: Date): Slot {
    if (localTz === NY_TZ) return { ...slot };
    const w = wallClock(nextNyInstant(slot, ref), localTz);
    return { weekday: w.weekday, hour: w.hour, minute: w.minute };
}

/** Next run of the earliest slot after `now`. */
export function nextRun(slots: Slot[], now: Date): Date | null {
    let best: Date | null = null;
    for (const s of slots) {
        const t = nextNyInstant(s, now);
        if (!best || t.getTime() < best.getTime()) best = t;
    }
    return best;
}

/**
 * The partial job's New York window (the same rule as the workflow's "Market window" step): a scheduled run on a weekday
 * from 8:40 to 23:59 runs, one from 16:30 is final (writes and commits the day zip). A manual run always runs.
 */
export function partialWindow(ny: { weekday: number; hour: number; minute: number }, scheduled: boolean): { run: boolean; final: boolean; why: string } {
    const mins = ny.hour * 60 + ny.minute;
    const final = mins >= 16 * 60 + 30;
    if (!scheduled) return { run: true, final, why: "manual run" };
    if (ny.weekday === 0 || ny.weekday === 6) return { run: false, final, why: "weekend in New York" };
    if (mins < 8 * 60 + 40) return { run: false, final, why: "before 8:40 New York time" };
    return { run: true, final, why: "inside the market window" };
}

// ---- launchd plist (pure) --------------------------------------------------------------------

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export interface PlistSpec {
    label: string;
    programArguments: string[];
    workingDirectory: string;
    env: Record<string, string>;
    slots: Slot[];
    logPath: string;
}

/** The launchd agent: StartCalendarInterval with one dict per slot (local time), stdout and stderr to the log, no RunAtLoad. */
export function buildPlist(p: PlistSpec): string {
    const lines: string[] = [
        `<?xml version="1.0" encoding="UTF-8"?>`,
        `<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">`,
        `<plist version="1.0">`,
        `<dict>`,
        `  <key>Label</key>`,
        `  <string>${xml(p.label)}</string>`,
        `  <key>ProgramArguments</key>`,
        `  <array>`,
    ];
    for (const a of p.programArguments) lines.push(`    <string>${xml(a)}</string>`);
    lines.push(`  </array>`, `  <key>WorkingDirectory</key>`, `  <string>${xml(p.workingDirectory)}</string>`);
    lines.push(`  <key>EnvironmentVariables</key>`, `  <dict>`);
    Object.keys(p.env)
        .sort()
        .forEach((k) => lines.push(`    <key>${xml(k)}</key>`, `    <string>${xml(p.env[k])}</string>`));
    lines.push(`  </dict>`, `  <key>StartCalendarInterval</key>`, `  <array>`);
    for (const s of p.slots) {
        lines.push(
            `    <dict><key>Weekday</key><integer>${s.weekday}</integer><key>Hour</key><integer>${s.hour}</integer><key>Minute</key><integer>${s.minute}</integer></dict>`,
        );
    }
    lines.push(
        `  </array>`,
        `  <key>RunAtLoad</key>`,
        `  <false/>`,
        `  <key>StandardOutPath</key>`,
        `  <string>${xml(p.logPath)}</string>`,
        `  <key>StandardErrorPath</key>`,
        `  <string>${xml(p.logPath)}</string>`,
        `</dict>`,
        `</plist>`,
        ``,
    );
    return lines.join("\n");
}

// ---- Paths and settings ----------------------------------------------------------------------

export interface Paths {
    label: string;
    plist: string;
    log: string;
    home: string;
    lock: string;
    state: string;
    runner: string;
    checkout: string;
}

/** The runner worktree next to the owner's checkout: <parent>/.worktrees/<repo>/data-runner. */
export function defaultRunnerPath(checkout: string): string {
    return join(dirname(checkout), ".worktrees", basename(checkout), "data-runner");
}

function git(cwd: string, args: string[], quiet = true): { ok: boolean; out: string; err: string } {
    const r = spawnSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    if (!quiet && r.stderr) process.stderr.write(r.stderr);
    return { ok: r.status === 0, out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim() };
}

/** The owner's main checkout (the folder holding the shared .git), from any worktree of the repo. */
export function mainCheckout(): string {
    const here = join(__dirname, "..");
    const common = git(here, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
    return common.ok ? dirname(common.out) : here;
}

/** Log, state and lock next to the main checkout, outside every repo: <workspace>/gex -> <workspace>/gex-data-state, or
 * <workspace>/.claude/tmp-gex-data-state when the workspace has a `.claude` setup (owner 2026-12-14: nothing but repo
 * clones at the workspace root, scratch only in `.claude/tmp-*`). */
export const STATE_DIR = "gex-data-state";
export const SETUP_STATE_DIR = join(".claude", "tmp-gex-data-state");
export const LOG_NAME = "gex-data.log";

export function defaultStateDir(checkout: string, isDir: (path: string) => boolean = (p) => existsSync(p) && statSync(p).isDirectory()): string {
    const parent = dirname(checkout);
    return isDir(join(parent, ".claude")) ? join(parent, SETUP_STATE_DIR) : join(parent, STATE_DIR);
}

export function resolvePaths(env: Env, checkout: string): Paths {
    const label = env.GEX_DATA_LABEL || "com.daggerok.gex-data";
    const home = resolve(env.GEX_DATA_HOME || defaultStateDir(checkout));
    return {
        label,
        plist: env.GEX_DATA_PLIST || join(homedir(), "Library", "LaunchAgents", `${label}.plist`),
        log: resolve(env.GEX_DATA_LOG || join(home, LOG_NAME)),
        home,
        lock: join(home, "run.lock"),
        state: join(home, "state.json"),
        runner: env.GEX_DATA_RUNNER || defaultRunnerPath(checkout),
        checkout,
    };
}

// ---- Lock and state --------------------------------------------------------------------------

export interface LockInfo {
    pid: number;
    job: string;
    started: string;
}

export function pidAlive(pid: number): boolean {
    try {
        process.kill(pid, 0);
        return true;
    } catch (e) {
        // EPERM: the process exists but belongs to someone else
        return (e as { code?: string }).code === "EPERM";
    }
}

/** What to do with an existing lock: take it (no lock or an unreadable one), remove a stale one (dead pid), or wait. */
export function lockDecision(text: string | null, alive: (pid: number) => boolean): { action: "take" | "stale" | "held"; info: LockInfo | null } {
    if (text === null) return { action: "take", info: null };
    let info: LockInfo | null = null;
    try {
        info = JSON.parse(text) as LockInfo;
    } catch {
        return { action: "stale", info: null };
    }
    if (!info || typeof info.pid !== "number") return { action: "stale", info: null };
    return { action: alive(info.pid) ? "held" : "stale", info };
}

function readText(path: string): string | null {
    try {
        return readFileSync(path, "utf8");
    } catch {
        return null;
    }
}

export type Result = "ok" | "failed" | "skipped";
export interface RunRecord {
    started: string;
    seconds: number;
    result: Result;
    why: string;
}
export type State = Partial<Record<Job, RunRecord>>;

export function readState(p: Paths): State {
    try {
        return JSON.parse(readFileSync(p.state, "utf8")) as State;
    } catch {
        return {};
    }
}

function writeState(p: Paths, job: Job, rec: RunRecord): void {
    const s = readState(p);
    s[job] = rec;
    mkdirSync(p.home, { recursive: true });
    writeFileSync(`${p.state}.tmp`, `${JSON.stringify(s, null, 2)}\n`);
    renameSync(`${p.state}.tmp`, p.state);
}

/** Removes a lock whose pid is dead. Returns what it found, for the messages. */
export function unlockStale(p: Paths): { removed: boolean; held: LockInfo | null } {
    const d = lockDecision(readText(p.lock), pidAlive);
    if (d.action === "stale") {
        try {
            unlinkSync(p.lock);
        } catch {
            /* already gone */
        }
        return { removed: true, held: null };
    }
    return { removed: false, held: d.action === "held" ? d.info : null };
}

// ---- Migration from the first version (PR #240 kept the files under ~/Library) -----------------

/** Where the first version kept the log, state and lock. */
export function legacyPaths(userHome: string): { dir: string; log: string; state: string; lock: string } {
    const dir = join(userHome, "Library", "Application Support", "gex-data");
    return { dir, log: join(userHome, "Library", "Logs", LOG_NAME), state: join(dir, "state.json"), lock: join(dir, "run.lock") };
}

export interface MigrationPlan {
    moves: { from: string; to: string }[];
    /** Old files left in place because the new place already has one (the new one wins). */
    kept: { from: string; to: string }[];
}

/** Which old files move: each that exists, unless it is already the new path or the new path exists. The lock never moves. */
export function migrationPlan(p: Paths, legacy: ReturnType<typeof legacyPaths>, exists: (path: string) => boolean): MigrationPlan {
    const plan: MigrationPlan = { moves: [], kept: [] };
    for (const [from, to] of [
        [legacy.log, p.log],
        [legacy.state, p.state],
    ] as const) {
        if (from === to || !exists(from)) continue;
        (exists(to) ? plan.kept : plan.moves).push({ from, to });
    }
    return plan;
}

function moveFile(from: string, to: string): void {
    mkdirSync(dirname(to), { recursive: true });
    try {
        renameSync(from, to);
    } catch (e) {
        if ((e as { code?: string }).code !== "EXDEV") throw e;
        copyFileSync(from, to);
        unlinkSync(from);
    }
}

/** Moves the old files once (data:setup and `migrate`); refuses while an old run still holds the old lock. */
export function migrateLegacy(p: Paths, legacy: ReturnType<typeof legacyPaths>, log: (s: string) => void): boolean {
    const lock = lockDecision(readText(legacy.lock), pidAlive);
    if (lock.action === "held") {
        log(`migrate: a run of the old setup is going on (pid ${lock.info?.pid}); run ./scripts/data-local.ts setup again when it ends`);
        return false;
    }
    const plan = migrationPlan(p, legacy, existsSync);
    for (const m of plan.moves) {
        moveFile(m.from, m.to);
        log(`migrate: moved ${m.from} -> ${m.to}`);
    }
    for (const k of plan.kept) log(`migrate: kept ${k.to}; the old ${k.from} stays, delete it by hand if you do not need it`);
    if (lock.action === "stale") unlinkSync(legacy.lock);
    try {
        if (existsSync(legacy.dir) && readdirSync(legacy.dir).length === 0) rmdirSync(legacy.dir);
    } catch {
        /* not empty or not ours: leave it */
    }
    return true;
}

// ---- Runner worktree -------------------------------------------------------------------------

/**
 * The commits of `repo`'s HEAD that were never on origin/main. A commit that WAS the tip of origin/main earlier (it is in
 * the reflog of the remote branch) is not counted: after the intensive mode squashed the data commits of main
 * (scripts/data-commit.ts force-pushes the branch) the runner still sits on the old tip, which is pushed work, not lost work.
 */
export function unpushedCommits(repo: string): { ok: boolean; out: string; list: string } {
    const seen = git(repo, ["reflog", "show", "-n", "500", "--format=%H", "refs/remotes/origin/main"]);
    const was = seen.ok ? Array.from(new Set(seen.out.split("\n").filter(Boolean))) : [];
    const range = ["--ignore-missing", "HEAD", "--not", "origin/main", ...was];
    const count = git(repo, ["rev-list", "--count", ...range]);
    const list = count.ok && Number(count.out) > 0 ? git(repo, ["log", "--oneline", ...range]).out : "";
    return { ok: count.ok, out: count.out, list };
}

/**
 * Creates or repairs the runner worktree and puts it on the newest origin/main. Throws with a readable message (and the next
 * step) when it holds commits that are not on origin/main: those are never thrown away.
 */
/** The updaters import app code from src/, which needs the packages of package.json, and a worktree has none of its own. */
export function installRunnerDeps(dir: string): void {
    if (!existsSync(join(dir, "package.json"))) return;
    const r = spawnSync(process.execPath, ["install", "--frozen-lockfile"], { cwd: dir, encoding: "utf8" });
    if (r.status !== 0) throw new Error(`bun install failed in the runner ${dir}: ${(r.stderr || "").trim()}`);
}

export function ensureRunner(p: Paths, log: (s: string) => void): void {
    if (!git(p.checkout, ["fetch", "-q", "origin", "main"]).ok) throw new Error(`git fetch origin main failed in ${p.checkout}; check the network and \`git -C ${p.checkout} remote -v\``);
    if (!existsSync(p.runner)) {
        mkdirSync(dirname(p.runner), { recursive: true });
        // -f: the path may still be registered from a worktree folder that was deleted by hand
        const r = git(p.checkout, ["worktree", "add", "-f", "--detach", p.runner, "origin/main"]);
        if (!r.ok) throw new Error(`could not create the runner worktree ${p.runner}: ${r.err}`);
        log(`runner: created ${p.runner} on origin/main`);
        installRunnerDeps(p.runner);
        return;
    }
    const top = git(p.runner, ["rev-parse", "--show-toplevel"]);
    if (!top.ok || top.out !== p.runner.replace(/\/$/, "")) {
        const repaired = git(p.checkout, ["worktree", "repair", p.runner]);
        if (!repaired.ok || !git(p.runner, ["rev-parse", "--show-toplevel"]).ok) {
            throw new Error(`${p.runner} exists but is not a worktree of ${p.checkout}. Move it away (it is not deleted for you) and run \`./scripts/data-local.ts setup\` again`);
        }
        log(`runner: repaired the worktree link of ${p.runner}`);
    }
    git(p.runner, ["fetch", "-q", "origin", "main"]);
    const ahead = unpushedCommits(p.runner);
    if (ahead.ok && Number(ahead.out) > 0) {
        const list = ahead.list;
        throw new Error(
            `the runner holds ${ahead.out} commit(s) that are not on origin/main (a push failed earlier):\n${list}\n` +
                `push them: git -C ${p.runner} push origin HEAD:main  (or drop them: git -C ${p.runner} reset --hard origin/main), then run again`,
        );
    }
    // only data the runner itself wrote can be here: put it back on origin/main
    git(p.runner, ["reset", "-q", "--hard", "origin/main"]);
    git(p.runner, ["clean", "-fdq", "--", "api"]);
    installRunnerDeps(p.runner);
}

// ---- Jobs -----------------------------------------------------------------------------------

export interface JobPlan {
    /** Command and arguments, run in the runner. */
    command: string[];
    env: Record<string, string>;
    /** Paths to stage after the run (none = commit nothing). */
    commit: string[];
    message: string;
    /** Ask GitHub for a Pages deploy after the run (only when not a dry run). */
    deploy: "always" | "pushed" | "never";
    /** A limit run (-l N, for tests): the paths it writes, thrown away after the run instead of committed. */
    discard: string[];
}

export interface PlanOptions {
    final: boolean;
    scheduled?: boolean;
    dryRun: boolean;
    tickers: string[];
    allTxt: string;
    env: Env;
    /** -l N: MAX_FETCHES=N for the job (beats the plan's own value); the run then commits and deploys nothing. */
    limit?: number;
    /** -p N: CONCURRENCY=N for the job (beats the plan's own value). */
    parallel?: number;
}

/**
 * What a job runs, mirroring its workflow, with the -l and -p flags on top. Pure, for tests. A limit run is for tests: it
 * commits nothing, deploys nothing, and `discard` holds every path a manual run of the job would commit.
 */
export function planJob(job: Job, o: PlanOptions): JobPlan {
    const plan = workflowPlan(job, o);
    if (o.parallel) plan.env = { ...plan.env, CONCURRENCY: String(o.parallel) };
    if (!o.limit) return plan;
    const written = workflowPlan(job, { ...o, scheduled: false }).commit;
    return { ...plan, env: { ...plan.env, ...limitEnv(o.limit) }, commit: [], deploy: "never", discard: written };
}

/** In gex -l N caps the whole run at N tickers (owner 2026-12-15): N option chains, N charts and no rotation, for every job. */
export function limitEnv(limit: number): Record<string, string> {
    return { MAX_FETCHES: String(limit), CHART_MAX_FETCHES: String(limit), ROTATE_STALE: "0" };
}

/** The flags of every update-data script, read the same way as the cli-flags block in scripts/options-data.ts (not imported
 *  from there: loading options-data reads and checks its env at import). -h, --help: help; -l N, --limit N, --limit=N, -lN:
 *  the limit (MAX_FETCHES); -p N, --parallel N, --parallel=N, -pN: the parallel (CONCURRENCY). Pure; `rest` keeps every other
 *  argument in order. A missing or non-positive value is an error in the words of the block. */
export function runFlags(argv: readonly string[]): { limit?: number; parallel?: number; help: boolean; rest: string[]; error: string | null } {
    const out: { limit?: number; parallel?: number; help: boolean; rest: string[]; error: string | null } = { help: false, rest: [], error: null };
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === "-h" || arg === "--help") {
            out.help = true;
            continue;
        }
        const m = /^(?:-(l|p)(.*)|--(limit|parallel)(?:=(.*))?)$/.exec(arg);
        if (!m) {
            out.rest.push(arg);
            continue;
        }
        const flag = m[1] === "l" || m[3] === "limit" ? "-l" : "-p";
        const inline = m[1] ? m[2] : m[4];
        const value = inline !== undefined && inline !== "" ? inline : m[3] !== undefined && m[4] !== undefined ? "" : argv[++i] ?? "";
        if (!/^[1-9][0-9]*$/.test(value)) return { ...out, error: `${flag} needs a positive number, got '${value}'` };
        if (flag === "-l") out.limit = Number(value);
        else out.parallel = Number(value);
    }
    return out;
}

/**
 * `run partial --tradingview` (owner 2026-12-22): the chains from the owner's TradingView session for the local app only.
 * The script writes into the gitignored dist/ of this checkout; the plan commits nothing and deploys nothing, whatever the
 * other flags say. An error text for a job it does not fit. Pure.
 */
export function tradingViewPlan(job: Job, limit?: number): JobPlan | string {
    if (job !== "partial") return `--tradingview works with the partial job only, not ${job}`;
    return { command: ["bun", "scripts/tv/stocks.ts"], env: limit ? { MAX_FETCHES: String(limit) } : {}, commit: [], message: "", deploy: "never", discard: [] };
}

/** Why `--publish` does not fit the other flags, null when it does. Pure. */
export function publishError(o: { tradingView: boolean; limit?: number; noPush: boolean }): string | null {
    if (!o.tradingView) return "--publish works with --tradingview only (a run without it commits and pushes by itself)";
    if (o.limit) return "--publish does not go with -l: a limit run is a test and publishes nothing; name the tickers with DEFAULT_TICKERS";
    if (o.noPush) return "--publish does not go with --no-push";
    return null;
}

/** Exit code of a watched run that did nothing (offline, another run holds the lock): the loop waits instead of spinning. */
export const WATCH_SKIPPED = 75;

/** `--watch` repeats the run, `--interval=N` is the pause after each one in minutes (default 0); `rest` keeps every other argument. Pure. */
export function watchFlags(argv: readonly string[]): { watch: boolean; interval: number; rest: string[]; error: string | null } {
    const out: { watch: boolean; interval: number; rest: string[]; error: string | null } = { watch: false, interval: 0, rest: [], error: null };
    let interval: string | undefined;
    for (const arg of argv) {
        if (arg === "--watch") out.watch = true;
        else if (arg.startsWith("--watch=")) return { ...out, error: "--watch takes no value; the pause is --interval=N (minutes)" };
        else if (arg === "--interval" || arg.startsWith("--interval=")) interval = arg.slice("--interval=".length);
        else out.rest.push(arg);
    }
    if (interval === undefined) return out;
    if (!/^[0-9]+$/.test(interval)) return { ...out, error: `--interval=N needs a whole number of minutes, got '${interval}'` };
    if (!out.watch) return { ...out, error: "--interval=N works with --watch only" };
    out.interval = Number(interval);
    return out;
}

/** The pause after a watched run: the interval; with interval 0 the next run starts at once after a good one and after 30 s
 *  when it failed or was skipped (so a broken network or a rate limit does not spin). Pure. */
export function watchPauseMs(o: { interval: number; ok: boolean }): number {
    if (o.interval > 0) return o.interval * 60_000;
    return o.ok ? 0 : 30_000;
}

/** Runs this script again and again with the same arguments, one run after the other, until Ctrl-C. Every run is a new
 *  process, so a failed one does not stop the loop. */
async function watchRuns(argv: string[], interval: number): Promise<void> {
    let stopped = false;
    let child: ReturnType<typeof spawn> | null = null;
    let wake = () => {};
    const stop = (signal: "SIGINT" | "SIGTERM") => {
        stopped = true;
        child?.kill(signal);
        wake();
    };
    process.on("SIGINT", () => stop("SIGINT"));
    process.on("SIGTERM", () => stop("SIGTERM"));
    for (let n = 1; !stopped; n++) {
        console.log(`watch: run ${n} starts at ${new Date().toLocaleString()}`);
        const code = await new Promise<number>((done) => {
            child = spawn(process.execPath, ["--no-env-file", __filename, ...argv], { stdio: "inherit", env: { ...process.env, DATA_WATCH: "1" } });
            child.on("error", () => done(1));
            child.on("close", (c) => done(c ?? 1));
        });
        child = null;
        if (stopped) break;
        const pause = watchPauseMs({ interval, ok: code === 0 });
        const wait = pause === 0 ? "now" : pause < 60_000 ? `in ${pause / 1000} s` : `in ${pause / 60_000} min`;
        console.log(`watch: run ${n} ${code === WATCH_SKIPPED ? "was skipped" : `ended with exit ${code}`}; next run ${wait} (Ctrl-C stops)`);
        if (pause > 0) {
            await new Promise<void>((done) => {
                const timer = setTimeout(done, pause);
                wake = () => {
                    clearTimeout(timer);
                    done();
                };
            });
        }
    }
    console.log("watch: stopped");
}

/**
 * One TradingView round in this checkout: no runner, no git, no lock or record of the partial job. With `publish` the tickers
 * that came are then committed and pushed from the runner worktree, also when another ticker of the round failed.
 */
async function runTradingView(p: Paths, plan: JobPlan, o: { dryRun: boolean; publish: boolean }): Promise<Result> {
    const say = (s: string) => console.log(`[ ${new Date().toISOString()} ] partial: ${s}`);
    const where = o.publish ? "TradingView, published to the public site after the round" : "TradingView, local only: nothing committed, pushed or deployed";
    say(`start (${where})${o.dryRun ? " (dry run)" : ""}: ${plan.command.join(" ")}`);
    if (o.dryRun) {
        say("ok - dry run, nothing fetched");
        return "ok";
    }
    const since = new Date();
    // a round to publish takes no candles, volume or last from TradingView, and open interest only when it is newer than Yahoo's can be
    const code = await runLive(plan.command, dirname(__dirname), o.publish ? { ...plan.env, TV_PUBLISH: "1" } : plan.env, null);
    let published = "";
    if (o.publish) {
        try {
            published = await publishTradingView(p, since, say);
            say(`publish: ${published}`);
        } catch (e) {
            say(`publish failed - ${e instanceof Error ? e.message : String(e)}`);
            say("failed - the round is in dist/, not on the site");
            return "failed";
        }
    }
    if (code === 0) say(`ok - ${published || "TradingView data in dist/api/options, local only"}`);
    else say(`failed - ${plan.command.join(" ")} exited with ${code}`);
    return code === 0 ? "ok" : "failed";
}

/** The round that started at `since` -> api/ of the runner on the newest origin/main -> commit, push, squash, Pages deploy. */
export async function publishTradingView(p: Paths, since: Date, say: (s: string) => void, deploy: typeof requestDeploy = requestDeploy, dist?: string): Promise<string> {
    // imported here: loading options-data reads and checks its env, which the other commands do not need
    const { publishRound } = await import("./tv/publish");
    const squash = { after: parseSquashAfter(process.env.SQUASH_AFTER), final: partialWindow(nowNy(), false).final };
    const held = takeLock(p, "partial", say);
    if (held) throw new Error(held);
    try {
        ensureRunner(p, say);
        const round = publishRound({ api: join(p.runner, "api"), since, dist });
        if (!round.tickers.length) return "no ticker came in this round, nothing to publish";
        const plan: JobPlan = { command: [], env: {}, commit: ["api/options", "api/charts", "api/futures", "api/cache.json", "api/tradingview.json"], message: "chore(data): refresh option chains [skip ci]", deploy: "pushed", discard: [] };
        let pushed: ReturnType<typeof commitAndPush>;
        try {
            pushed = commitAndPush(p, plan, say, { squash });
        } catch (e) {
            // the round is still in dist/ and the next one brings newer data: a commit left in the runner would only stop that one
            git(p.runner, ["reset", "-q", "--hard", "origin/main"]);
            throw new Error(`not pushed, the next round publishes again (${(e instanceof Error ? e.message : String(e)).split(";")[0]})`);
        }
        // stamps alone change nothing on the site
        if (pushed.pushed && round.files) deploy(p, say);
        if (pushed.pushed) git(p.runner, ["fetch", "-q", "origin", "main"]);
        git(p.runner, ["reset", "-q", "--hard", "origin/main"]);
        return `${round.tickers.length} ticker(s), ${round.files} changed file(s): ${pushed.why}`;
    } finally {
        releaseLock(p);
    }
}

/** What a job runs, mirroring its workflow. Pure. */
function workflowPlan(job: Job, o: PlanOptions): JobPlan {
    const keep = (k: string) => o.env[k] || "14";
    const dry: Record<string, string> = o.dryRun ? { DRY_RUN: "1" } : {};
    if (job === "partial") {
        return {
            command: ["bun", "scripts/options-data.ts"],
            env: {
                MAX_EXPIRATIONS: "15",
                KEEP_EXPIRATIONS: "1",
                CONCURRENCY: "4",
                REQUEST_SLEEP: "0.1",
                HISTORY: o.final ? "1" : "0",
                HISTORY_KEEP_DAYS: keep("HISTORY_KEEP_DAYS"),
                HISTORY_KEEP_BACKUP_DAYS: keep("HISTORY_KEEP_BACKUP_DAYS"),
                ...dry,
            },
            // a MANUAL run commits and pushes everything it wrote; a SCHEDULED one (launchd) only the day archive and cache.json
            commit: o.scheduled
                ? o.final ? ["api/history", "api/cache.json"] : []
                : o.final ? ["api/options", "api/charts", "api/cache.json", "api/history"] : ["api/options", "api/charts", "api/cache.json"],
            message: o.final ? "chore(data): archive the trading day [skip ci]" : "chore(data): refresh option chains [skip ci]",
            deploy: "always",
            discard: [],
        };
    }
    if (job === "weekly") {
        return {
            command: ["bun", "scripts/options-data.ts"],
            env: { TICKERS: o.allTxt.split(/\s+/).filter(Boolean).join(" "), ROTATE_STALE: "500", MAX_FETCHES: "500", MAX_EXPIRATIONS: "50", REQUEST_SLEEP: "0.5", ...dry },
            commit: ["api"],
            message: "chore(data): refresh option chains [skip ci]",
            deploy: "pushed",
            discard: [],
        };
    }
    if (job === "backup") {
        return {
            command: o.dryRun ? ["echo", "dry run: would run bun scripts/backtest-backup.ts", ...o.tickers] : ["bun", "scripts/backtest-backup.ts", ...o.tickers],
            env: {},
            commit: ["api/history"],
            message: "chore(data): backtest backup [skip ci]",
            deploy: "never",
            discard: [],
        };
    }
    return { command: ["bunx", "npm-check-updates"], env: {}, commit: [], message: "", deploy: "never", discard: [] };
}

async function online(): Promise<boolean> {
    try {
        await Promise.all([lookup("github.com"), lookup("query2.finance.yahoo.com")]);
        return true;
    } catch {
        return false;
    }
}

function nowNy(): ReturnType<typeof wallClock> {
    return wallClock(new Date(), NY_TZ);
}

/** The repo column on the console lines of `run` (owner 2026-12-14, scripts/output-column.ts); empty for the other commands. */
let consoleColumn = "";

/** Runs a command in the runner with live output; also appends it to the log when not started by launchd. */
function runLive(cmd: string[], cwd: string, env: Record<string, string>, tee: string | null): Promise<number> {
    return new Promise((resolve) => {
        const child = spawn(cmd[0], cmd.slice(1), { cwd, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
        const outs = {
            stdout: columnWriter((t) => process.stdout.write(t), consoleColumn),
            stderr: columnWriter((t) => process.stderr.write(t), consoleColumn),
        };
        const out = (chunk: Buffer, to: "stdout" | "stderr") => {
            outs[to].write(chunk.toString("utf8"));
            if (tee) appendFileSync(tee, chunk);
        };
        child.stdout.on("data", (c: Buffer) => out(c, "stdout"));
        child.stderr.on("data", (c: Buffer) => out(c, "stderr"));
        child.on("error", (e) => {
            process.stderr.write(`${outputWithColumn(e.message, consoleColumn)}\n`);
            resolve(127);
        });
        child.on("close", (code) => {
            outs.stdout.end();
            outs.stderr.end();
            resolve(code ?? 1);
        });
    });
}

/**
 * What follows the commit of a manual run: a --no-push run keeps the commit in the runner, so it requests no deploy and
 * does not reset the runner to origin/main (the reset would drop the commit).
 */
export function afterCommit(noPush: boolean, deploy: JobPlan["deploy"], pushed: boolean): { deploy: boolean; reset: boolean } {
    if (noPush) return { deploy: false, reset: false };
    return { deploy: deploy === "always" || (deploy === "pushed" && pushed), reset: true };
}

/**
 * Folds the row of data commits at the tip of origin/main into one commit with the same tree. Call it right after a push:
 * HEAD of `repo` is then the tip this run saw. The rules (what a data commit is, when to squash, the subject) are those of
 * scripts/data-commit.ts; its dataCommit() itself needs `main` checked out, which the detached runner worktree cannot have
 * (the owner's checkout holds it), so the two git writes are here and work the same in both places. HEAD and the files are
 * not touched: the caller resets to origin/main. The data is already pushed, so a squash that does not work out is only logged.
 */
export function squashTip(repo: string, rule: { after: number; final: boolean }, log: (s: string) => void): boolean {
    const history = git(repo, ["log", "--first-parent", `-n${scanDepth(rule.after)}`, "--format=%H %s", "HEAD"]);
    if (!history.ok) {
        log(`squash: no, git log failed (${history.err.split("\n")[0]})`);
        return false;
    }
    const lines = history.out.split("\n");
    const hashes = lines.map((l) => l.slice(0, l.indexOf(" ")));
    // the commit below the row must be known: a row as long as the history read keeps its oldest commit
    const run = Math.min(tipRun(lines.map((l) => l.slice(l.indexOf(" ") + 1))), lines.length - 1);
    const decision = squashDecision({ run, ...rule });
    if (!decision.squash) {
        log(`squash: no, ${decision.why}`);
        return false;
    }
    const tip = hashes[0];
    const squash = git(repo, ["commit-tree", `${tip}^{tree}`, "-p", hashes[run], ...messageArgs(squashSubject(run), true)]);
    // the lease: when main moved after our push, nothing is rewritten and a later run squashes
    const pushed = squash.ok ? git(repo, ["push", "-q", `--force-with-lease=refs/heads/main:${tip}`, "origin", `${squash.out}:refs/heads/main`]) : squash;
    if (!pushed.ok) {
        log(`squash: failed, main is not rewritten, the data is pushed and a later run squashes (${pushed.err.split("\n")[0]})`);
        return false;
    }
    log(`squash: ${decision.why}; now one commit ${squash.out.slice(0, 8)}`);
    return true;
}

/**
 * Commit and push with one retry after a rebase on origin/main (-X theirs: the commit being replayed, the fresh data, wins).
 * Only our own commit is replayed (--onto): when another run squashed main meanwhile, a plain rebase would replay the old data
 * commits too and bring the old data back. Then the squash of the data commits at the tip (`squash`, see squashTip).
 */
export function commitAndPush(
    p: Paths,
    plan: JobPlan,
    log: (s: string) => void,
    opts: { noPush?: boolean; squash?: { after: number; final: boolean } } = {},
): { pushed: boolean; why: string } {
    const done = (why: string) => ({ pushed: true, why: opts.squash && squashTip(p.runner, opts.squash, log) ? `${why}, data commits squashed` : why });
    const paths = plan.commit.filter((x) => existsSync(join(p.runner, x)));
    if (!paths.length) return { pushed: false, why: "nothing to commit" };
    // read before the push and the fetch: what HEAD holds now is the base of our commit
    const base = git(p.runner, ["rev-parse", "HEAD"]);
    const earlier = unpushedCommits(p.runner);
    git(p.runner, ["add", "--", ...paths]);
    if (git(p.runner, ["diff", "--staged", "--quiet"]).ok) return { pushed: false, why: "nothing changed" };
    const commit = git(p.runner, ["commit", "-q", "-m", plan.message]);
    if (!commit.ok) throw new Error(`git commit failed: ${commit.err}`);
    if (opts.noPush) return { pushed: false, why: `committed, not pushed (--no-push); push it with: git -C ${p.runner} push origin HEAD:main` };
    if (git(p.runner, ["push", "-q", "origin", "HEAD:main"]).ok) return done("pushed");
    // ensureRunner lets no run start on top of such commits; replaying only ours would drop them
    if (!base.ok || !earlier.ok || earlier.out !== "0") {
        throw new Error(`push rejected and ${p.runner} holds earlier commits that were never pushed; the commit stays there, the next run stops until they are pushed or dropped`);
    }
    log("push rejected, rebasing on origin/main and retrying once");
    git(p.runner, ["fetch", "-q", "origin", "main"]);
    if (!git(p.runner, ["rebase", "-q", "-X", "theirs", "--onto", "origin/main", base.out]).ok) {
        git(p.runner, ["rebase", "--abort"]);
        throw new Error(`rebase on origin/main failed; the commit stays in ${p.runner}, the next run stops until it is pushed or dropped`);
    }
    const again = git(p.runner, ["push", "-q", "origin", "HEAD:main"]);
    if (!again.ok) throw new Error(`push failed twice (${again.err}); the commit stays in ${p.runner}, the next run stops until it is pushed or dropped`);
    return done("pushed after a rebase");
}

function requestDeploy(p: Paths, log: (s: string) => void): void {
    const r = spawnSync("gh", ["workflow", "run", "github-pages.yml", "--ref", "main"], { cwd: p.runner, encoding: "utf8" });
    if (r.status === 0) log("pages: deploy requested (github-pages.yml refreshes the default tickers and publishes)");
    else log(`pages: WARNING the deploy request failed (${(r.stderr || r.error?.message || "").trim()}); check \`gh auth status\``);
}

/**
 * Throws away what a limit run wrote in the runner checkout (`repo`): `git checkout` of each path that git knows, then
 * `git clean -fd` on the paths, so the tracked files are back as committed and the new ones are gone. Paths outside the list
 * stay as they are.
 */
export function discardData(repo: string, paths: string[]): void {
    if (!paths.length) return;
    for (const path of paths) git(repo, ["checkout", "-q", "--", path]);
    git(repo, ["clean", "-fdq", "--", ...paths]);
}

/** Takes the lock of the runner; the reason when another run holds it. */
function takeLock(p: Paths, job: Job, say: (s: string) => void, started: Date = new Date()): string | null {
    mkdirSync(p.home, { recursive: true });
    const stale = unlockStale(p);
    if (stale.removed) say("removed a stale lock (its process is gone)");
    if (stale.held) return `locked by pid ${stale.held.pid} (${stale.held.job} since ${stale.held.started})`;
    writeFileSync(p.lock, JSON.stringify({ pid: process.pid, job, started: started.toISOString() }));
    return null;
}

function releaseLock(p: Paths): void {
    try {
        const held = lockDecision(readText(p.lock), pidAlive);
        if (held.info?.pid === process.pid) unlinkSync(p.lock);
    } catch {
        /* lock already gone */
    }
}

export async function runJob(
    p: Paths,
    job: Job,
    opts: { dryRun: boolean; scheduled: boolean; tickers: string[]; limit?: number; parallel?: number; noPush?: boolean },
): Promise<Result> {
    const started = new Date();
    const tee = opts.scheduled ? null : p.log;
    const say = (s: string) => {
        const line = `[ ${new Date().toISOString()} ] ${job}: ${s}\n`;
        process.stdout.write(consoleColumn ? `${outputWithColumn(line.slice(0, -1), consoleColumn)}\n` : line);
        if (tee) {
            mkdirSync(dirname(tee), { recursive: true });
            appendFileSync(tee, line);
        }
    };
    const finish = (result: Result, why: string): Result => {
        say(`${result} - ${why}`);
        writeState(p, job, { started: started.toISOString(), seconds: Math.round((Date.now() - started.getTime()) / 1000), result, why });
        return result;
    };
    const window = partialWindow(nowNy(), opts.scheduled);
    if (job === "partial" && !window.run) return finish("skipped", window.why);

    const held = takeLock(p, job, say, started);
    if (held) return finish("skipped", held);
    try {
        const squash = { after: parseSquashAfter(process.env.SQUASH_AFTER), final: window.final }; // a wrong value stops before the fetch
        if (!(await online())) return finish("skipped", "offline");
        ensureRunner(p, say);
        const allTxt = readText(join(p.runner, "api", "All.txt")) ?? "";
        const plan = planJob(job, {
            final: window.final,
            scheduled: opts.scheduled,
            dryRun: opts.dryRun,
            tickers: opts.tickers,
            allTxt,
            env: process.env,
            limit: opts.limit,
            parallel: opts.parallel,
        });
        const kind = `${opts.dryRun ? " (dry run)" : ""}${opts.limit ? ` (limit run: MAX_FETCHES=${opts.limit}, nothing committed)` : ""}`;
        say(`start${kind}${job === "partial" ? (window.final ? " final run" : " intraday run") : ""}: ${plan.command.join(" ")}`);
        const code = await runLive(plan.command, p.runner, plan.env, tee);
        if (opts.limit) discardData(p.runner, plan.discard);
        if (code !== 0) return finish("failed", `${plan.command.join(" ")} exited with ${code}`);
        if (opts.dryRun) return finish("ok", "dry run, nothing committed or pushed");
        if (opts.limit) return finish("ok", "limit run: data discarded");
        const pushed = commitAndPush(p, plan, say, { noPush: opts.noPush, squash });
        const after = afterCommit(!!opts.noPush, plan.deploy, pushed.pushed);
        if (after.deploy) requestDeploy(p, say);
        if (after.reset) {
            git(p.runner, ["reset", "-q", "--hard", "origin/main"]);
            git(p.runner, ["clean", "-fdq", "--", "api"]);
        }
        return finish("ok", pushed.why);
    } catch (e) {
        return finish("failed", e instanceof Error ? e.message : String(e));
    } finally {
        releaseLock(p);
    }
}

// ---- launchd ---------------------------------------------------------------------------------

function which(cmd: string): string | null {
    const r = spawnSync("/usr/bin/which", [cmd], { encoding: "utf8" });
    return r.status === 0 ? r.stdout.trim() : null;
}

export function localTimeZone(): string {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

function plistSpec(p: Paths): PlistSpec {
    const tools = [which("git"), which("gh")].filter((x): x is string => !!x).map((x) => dirname(x));
    const dirs = [dirname(process.execPath), ...tools];
    const path = Array.from(new Set([...dirs, "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"])).join(":");
    const tz = localTimeZone();
    const now = new Date();
    return {
        label: p.label,
        programArguments: [process.execPath, join(p.runner, "scripts", "data-local.ts"), "run", "partial", "--scheduled"],
        workingDirectory: p.runner,
        env: {
            PATH: path,
            GEX_DATA_RUNNER: p.runner,
            GEX_DATA_HOME: p.home,
            GEX_DATA_LOG: p.log,
        },
        slots: partialSlotsNy().map((s) => nySlotToLocal(s, tz, now)),
        logPath: p.log,
    };
}

function launchctl(args: string[], dry: boolean): boolean {
    if (dry) {
        console.log(`(dry run) launchctl ${args.join(" ")}`);
        return true;
    }
    const r = spawnSync("launchctl", args, { encoding: "utf8" });
    return r.status === 0;
}

const domain = () => `gui/${process.getuid ? process.getuid() : 501}`;

export function agentLoaded(p: Paths): boolean {
    return spawnSync("launchctl", ["print", `${domain()}/${p.label}`], { stdio: "ignore" }).status === 0;
}

function install(p: Paths, noLoad: boolean): boolean {
    mkdirSync(dirname(p.plist), { recursive: true });
    mkdirSync(dirname(p.log), { recursive: true });
    writeFileSync(p.plist, buildPlist(plistSpec(p)));
    const lint = spawnSync("plutil", ["-lint", p.plist], { encoding: "utf8" });
    console.log(`plist: ${p.plist} (${(lint.stdout || lint.stderr).trim()})`);
    if (lint.status !== 0) {
        console.log("next: the plist is invalid, report it; nothing was loaded");
        return false;
    }
    if (noLoad) {
        console.log("(--no-load) launchd not touched");
        return true;
    }
    if (agentLoaded(p)) launchctl(["bootout", `${domain()}/${p.label}`], false);
    if (!launchctl(["bootstrap", domain(), p.plist], false)) {
        console.log(`next: launchctl bootstrap failed; try \`launchctl bootstrap ${domain()} "${p.plist}"\` by hand and check Console.app`);
        return false;
    }
    console.log(`launchd: ${p.label} loaded`);
    return true;
}

// ---- Status, logs, help ----------------------------------------------------------------------

const fmt = (d: Date, tz: string) =>
    new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZoneName: "short" }).format(d);

function status(p: Paths): void {
    const tz = localTimeZone();
    const installed = existsSync(p.plist);
    const loaded = installed && agentLoaded(p);
    console.log(`schedule   ${installed ? (loaded ? "installed and running" : "installed but PAUSED (./scripts/data-local.ts resume)") : "not installed (./scripts/data-local.ts setup)"}`);
    console.log(`           plist ${p.plist}`);
    console.log(`runner     ${existsSync(p.runner) ? p.runner : `${p.runner} (missing, ./scripts/data-local.ts setup creates it)`}`);
    console.log(`state dir  ${p.home}${existsSync(p.home) ? "" : " (created by the first run)"}`);
    const old = migrationPlan(p, legacyPaths(homedir()), existsSync);
    if (old.moves.length) console.log(`           old files to move: ${old.moves.map((m) => m.from).join(", ")} (./scripts/data-local.ts setup moves them)`);
    const next = nextRun(partialSlotsNy(), new Date());
    const state = readState(p);
    console.log("jobs");
    JOBS.forEach((job) => {
        const when =
            job === "partial" && next
                ? `next ${fmt(next, NY_TZ)}${tz === NY_TZ ? "" : ` = ${fmt(next, tz)} local`}${loaded ? "" : " (if the schedule were running)"}`
                : job === "weekly"
                  ? "manual here (GitHub: Saturday 10:00 New York)"
                  : job === "backup"
                    ? "manual here (GitHub: Saturday 12:00 New York)"
                    : "manual here (GitHub check: Sunday 10:00 New York)";
        const r = state[job];
        const last = r ? `last ${fmt(new Date(r.started), tz)}, ${r.seconds}s, ${r.result}: ${r.why}` : "last: never";
        console.log(`  ${job.padEnd(8)} ${when}`);
        console.log(`  ${"".padEnd(8)} ${last}`);
    });
    const commitDir = existsSync(p.runner) ? p.runner : p.checkout;
    const c = git(commitDir, ["log", "-1", "--format=%h %ci %s", "origin/main", "--", "api/history", "api/cache.json", "api/options", "api/charts"]);
    console.log(`last data  ${c.ok && c.out ? c.out : "unknown"} (origin/main as of the last fetch)`);
    const lock = lockDecision(readText(p.lock), pidAlive);
    console.log(
        `lock       ${lock.action === "take" ? "free" : lock.action === "held" ? `held by pid ${lock.info?.pid} (${lock.info?.job} since ${lock.info?.started})` : "stale (removed by the next run)"}`,
    );
    let size = "no log yet";
    try {
        size = `${(statSync(p.log).size / 1024).toFixed(0)} KB`;
    } catch {
        /* no log */
    }
    console.log(`log        ${p.log} (${size}; ./scripts/data-local.ts logs)`);
}

export const HELP = `gex local data runner (scripts/data-local.ts)

  ./scripts/data-local.ts setup              first time and repair: checks, runner worktree, schedule, dry check, status
  ./scripts/data-local.ts status             schedule, next and last run per job, last data commit, lock, log size
  ./scripts/data-local.ts logs [-n 200]      follow the log (-n N: the last N lines)
  ./scripts/data-local.ts run <job>          run a job now with live output: partial | weekly | backup [tickers] | deps  (--dry-run: fetch nothing, commit nothing)
      -l N, --limit N             for tests: at most N tickers (MAX_FETCHES=N, CHART_MAX_FETCHES=N, ROTATE_STALE=0, beat the job's own values); commits and deploys nothing, then discards the data it wrote
      --no-push                   a manual run commits what it commits but pushes nothing, requests no deploy and keeps the commit in the runner (push it: git -C <runner> push origin HEAD:main); the next run refuses until it is pushed or dropped
      --tradingview               partial only: the chains from your TradingView session (greeks, IV, bid, ask, price; candles, open interest, volume, last first, else Yahoo), no Cboe,
                                  for the local app only: written to dist/ of this checkout, never committed, pushed or deployed; fails when TradingView is not signed in
                                  (DEFAULT_TICKERS="TSLA PLTR": only these tickers; TICKERS="TSLA PLTR": these on top of the default list)
                                  the futures /ES /NQ /YM /RTY are in the default list of this mode only (all values from TradingView); a run without it never asks for or changes them
      --publish                   with --tradingview only: after the round commit and push the tickers that came to the PUBLIC repository and deploy the site; for an hour after a
                                  ticker was last checked GitHub's own refreshes leave it alone (api/tradingview.json), then they take it back
      -p N, --parallel N          N tickers at the same time (CONCURRENCY=N, beats the job's own value)
      --watch                     run again and again until Ctrl-C, never two at once; a failed run does not stop the loop
      --interval=N                with --watch only: N minutes of pause after each run ends (default 0: the next one starts at once,
                                  30 s after a failed or skipped one)
      in gex -l and -p count tickers (options and charts)
      SQUASH_AFTER=N              env: after a push, N data commits in a row at the tip of main become one (default 10, 0 = never; from 16:30 New York time 2 are enough)
  ./scripts/data-local.ts pause              stop the schedule, keep it installed (resume starts it again)
  ./scripts/data-local.ts resume             load the schedule again
  ./scripts/data-local.ts uninstall          remove the schedule
  ./scripts/data-local.ts help               this list (-h or --help anywhere does the same)
  ./scripts/status.ts                        the whole local stack on one screen (app, proxy, TradingView, pm2, this runner)

  advanced: ./scripts/data-local.ts install [--no-load] | unlock | runner | migrate   (setup does all four)
`;

async function main(argv: string[]): Promise<void> {
    const shared = runFlags(argv);
    if (shared.error) {
        console.error(`update-data: ${shared.error}`);
        process.exitCode = 2;
        return;
    }
    const [cmd = "help", ...rest] = shared.rest;
    const flags = rest.filter((a) => a.startsWith("--"));
    const args = rest.filter((a) => !a.startsWith("--"));
    const has = (f: string) => flags.includes(f);
    const p = resolvePaths(process.env, mainCheckout());
    const fail = (msg: string) => {
        console.error(`error: ${msg}`);
        process.exitCode = 1;
    };
    if (shared.help || cmd === "help") {
        console.log(HELP);
    } else if (cmd === "status") {
        status(p);
    } else if (cmd === "logs") {
        if (!existsSync(p.log)) return fail(`no log yet at ${p.log}; it appears after the first run (./scripts/data-local.ts run partial --dry-run)`);
        const n = rest.indexOf("-n") >= 0 ? rest[rest.indexOf("-n") + 1] : null;
        spawnSync("tail", n ? ["-n", n, p.log] : ["-n", "50", "-f", p.log], { stdio: "inherit" });
    } else if (cmd === "run") {
        if (wantsColumn(argv)) {
            consoleColumn = OUTPUT_REPO_COLUMN;
            outputPrefixConsole();
        }
        const job = args[0] as Job;
        if (!JOBS.includes(job)) return fail(`unknown job '${args[0] ?? ""}'; one of ${JOBS.join(", ")} (./scripts/data-local.ts help)`);
        const publish = has("--publish");
        const wrong = publish ? publishError({ tradingView: has("--tradingview"), limit: shared.limit, noPush: has("--no-push") }) : null;
        if (wrong) return fail(wrong);
        const watch = watchFlags(argv);
        if (watch.error) return fail(watch.error);
        if (watch.watch) {
            // checked here, so wrong flags stop at once instead of failing in every run
            const plan = has("--tradingview") ? tradingViewPlan(job, shared.limit) : null;
            if (typeof plan === "string") return fail(plan);
            return watchRuns(watch.rest, watch.interval);
        }
        if (has("--tradingview")) {
            const plan = tradingViewPlan(job, shared.limit);
            if (typeof plan === "string") return fail(plan);
            if ((await runTradingView(p, plan, { dryRun: has("--dry-run"), publish })) === "failed") process.exitCode = 1;
            return;
        }
        const r = await runJob(p, job, {
            dryRun: has("--dry-run"),
            scheduled: has("--scheduled"),
            tickers: args.slice(1),
            limit: shared.limit,
            parallel: shared.parallel,
            noPush: has("--no-push"),
        });
        if (r === "failed") {
            console.error(`next: see the lines above or ./scripts/data-local.ts logs -n 200; ./scripts/data-local.ts status shows the reason`);
            process.exitCode = 1;
        } else if (r === "skipped" && process.env.DATA_WATCH) {
            process.exitCode = WATCH_SKIPPED;
        }
    } else if (cmd === "install") {
        if (!install(p, has("--no-load"))) process.exitCode = 1;
    } else if (cmd === "pause" || cmd === "resume" || cmd === "uninstall") {
        const dry = has("--dry-run");
        if (!existsSync(p.plist)) return fail(`no schedule at ${p.plist}; install it with ./scripts/data-local.ts setup`);
        if (cmd === "resume") {
            if (!dry && agentLoaded(p)) return console.log("already running");
            if (!launchctl(["bootstrap", domain(), p.plist], dry)) return fail(`launchctl bootstrap failed; run ./scripts/data-local.ts setup to rewrite and load the plist`);
            console.log("schedule running again");
        } else {
            if (dry || agentLoaded(p)) launchctl(["bootout", `${domain()}/${p.label}`], dry);
            if (cmd === "uninstall" && !dry) unlinkSync(p.plist);
            console.log(cmd === "pause" ? "schedule paused (./scripts/data-local.ts resume to start it again)" : `schedule removed${dry ? " (dry run, plist kept)" : ""}`);
        }
    } else if (cmd === "migrate") {
        if (!migrateLegacy(p, legacyPaths(homedir()), (s) => console.log(s))) process.exitCode = 1;
        else console.log(`state dir  ${p.home}`);
    } else if (cmd === "unlock") {
        const r = unlockStale(p);
        console.log(r.removed ? "removed a stale lock" : r.held ? `the lock is held by a live process (pid ${r.held.pid}, ${r.held.job}); not removed` : "no lock");
    } else if (cmd === "runner") {
        try {
            ensureRunner(p, (s) => console.log(s));
            console.log(`runner ready: ${p.runner} at ${git(p.runner, ["log", "-1", "--format=%h %s"]).out}`);
        } catch (e) {
            fail(e instanceof Error ? e.message : String(e));
        }
    } else if (cmd === "setup") {
        console.log(`bun        ${process.versions.bun ?? "?"} (${process.execPath})`);
        const g = spawnSync("git", ["--version"], { encoding: "utf8" });
        if (g.status !== 0) return fail("git not found; install the Xcode command line tools (xcode-select --install)");
        console.log(`git        ${g.stdout.trim()}`);
        const gh = spawnSync("gh", ["auth", "status"], { encoding: "utf8" });
        console.log(`gh         ${gh.status === 0 ? "logged in" : "NOT logged in or missing: the Pages deploy after a run needs it (brew install gh && gh auth login)"}`);
        if (!(await online())) return fail("offline: github.com or Yahoo cannot be resolved; run setup again when online");
        console.log("network    ok");
        try {
            ensureRunner(p, (s) => console.log(s));
        } catch (e) {
            return fail(e instanceof Error ? e.message : String(e));
        }
        console.log(`runner     ${p.runner}`);
        if (!migrateLegacy(p, legacyPaths(homedir()), (s) => console.log(s))) return fail("the old files were not moved (see above)");
        console.log(`state dir  ${p.home}`);
        if (!install(p, has("--no-load"))) return fail("the schedule was not installed (see above)");
        console.log("dry check of the partial job:");
        const r = await runJob(p, "partial", { dryRun: true, scheduled: false, tickers: [] });
        if (r !== "ok") return fail("the dry check failed (see above); the schedule is installed, fix the cause and run setup again");
        console.log("");
        status(p);
    } else {
        fail(`unknown command '${cmd}'`);
        console.log(HELP);
    }
}

// `require.main === module` and `.catch` instead of `import.meta.main` and a top-level await (ts-ide-errors.md)
if (require.main === module) {
    main(process.argv.slice(2)).catch((err: unknown) => {
        console.error(err);
        process.exitCode = 1;
    });
}
