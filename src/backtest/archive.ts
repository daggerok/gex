/// <reference lib="esnext" />
import { parseCustomLevelsFile, type CustomLevel } from '../custom-levels';
import { customLevelsEntryName, isSnapshotId, snapshotDate, snapshotLabel, symbolOfFileName } from './snapshot';
import {
    ZIP_LIMITS,
    ZipError,
    buildZipFromRaw,
    entrySnapshotId,
    parseZipDirectory,
    rawEntries,
    rawEntryData,
    splitBySnapshot,
    verifyEntry,
    type ZipEntry,
    type ZipLimits,
} from '../history-zip';

// ============================================================================
// BACKTEST ARCHIVE - reading and writing the backtest zips in the browser
// (agentic-workspace docs/repos/gex/spec-backtest.md). A snapshot zip holds
// `<id>/<SYM>.json` entries (cache files as they were at that moment) and
// `<id>/manifest.json`. The id is `YYYY-MM-DD` for the automatic end-of-day
// archive and `YYYY-MM-DD-HH-mm` (market time) for a backup made on demand with
// scripts/backtest-backup.ts, so several backups of the same date never overwrite each other. Nothing here is
// uploaded anywhere: files are read, checked and unpacked in memory, only the
// entries that are opened.
// ============================================================================

export { isSnapshotId, snapshotDate, snapshotLabel };

/** Raw-deflate unpack with the browser's DecompressionStream. */
/** Raw-deflate unpack that stops as soon as the output passes `maxBytes` (a zip whose entry inflates past its declared size). */
export async function inflateRawAsync(data: Uint8Array, maxBytes: number = Number.MAX_SAFE_INTEGER): Promise<Uint8Array> {
    const reader = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > maxBytes) {
            void reader.cancel().catch(() => undefined);
            throw new ZipError('damaged zip (an entry unpacks past its declared size)');
        }
        chunks.push(value);
    }
    const out = new Uint8Array(total);
    let at = 0;
    for (const c of chunks) { out.set(c, at); at += c.length; }
    return out;
}

/** Unpacks one entry and checks it against the size and CRC the zip declares. */
export async function readEntry(bytes: Uint8Array, entry: ZipEntry): Promise<Uint8Array> {
    const raw = rawEntryData(bytes, entry);
    return verifyEntry(entry, entry.method === 0 ? raw : await inflateRawAsync(raw, entry.size));
}

/** One snapshot: its zip bytes and the tickers inside, entries are unpacked only when asked for. */
export interface Snapshot {
    id: string;
    bytes: Uint8Array;
    tickers: string[];
    /** The cache file text of a ticker in that snapshot, or null when it is not in it. */
    read(symbol: string): Promise<string | null>;
    /** The custom levels saved with the snapshot (only backups made in the app have them), by ticker; empty when none. */
    customLevels(): Promise<Record<string, CustomLevel[]>>;
}

export function openSnapshot(id: string, bytes: Uint8Array, limits: ZipLimits = ZIP_LIMITS): Snapshot {
    const prefix = `${id}/`;
    const byTicker = new Map<string, ZipEntry>();
    let levelsEntry: ZipEntry | null = null;
    for (const e of parseZipDirectory(bytes, limits)) {
        if (e.name === customLevelsEntryName(id)) levelsEntry = e;
        if (!e.name.startsWith(prefix) || !e.name.endsWith('.json')) continue;
        const name = e.name.slice(prefix.length, -'.json'.length);
        const symbol = name === 'manifest' ? null : symbolOfFileName(name);
        if (symbol) byTicker.set(symbol, e);
    }
    const decoder = new TextDecoder();
    return {
        id,
        bytes,
        tickers: Array.from(byTicker.keys()).sort(),
        async read(symbol) {
            const e = byTicker.get(symbol.toUpperCase());
            return e ? decoder.decode(await readEntry(bytes, e)) : null;
        },
        async customLevels() {
            return levelsEntry ? parseCustomLevelsFile(decoder.decode(await readEntry(bytes, levelsEntry))) : {};
        },
    };
}

/** What an imported file turned into: one zip per snapshot found in it. */
export interface ImportedSnapshot {
    id: string;
    bytes: Uint8Array;
    tickers: string[];
}

/**
 * Reads an archive picked by the user (a snapshot zip, a bundle of several, or any zip with `<id>/<SYM>.json` entries)
 * and cuts it into one zip per snapshot, copying the compressed entries as they are. Everything is validated before
 * anything is kept: size limits, safe names, ticker names, and that every `<SYM>.json` is a JSON object with a `quotes`
 * array (checked by unpacking it). Throws ZipError with a readable reason otherwise.
 */
export async function importArchive(bytes: Uint8Array, limits: ZipLimits = ZIP_LIMITS): Promise<ImportedSnapshot[]> {
    const snapshots = splitBySnapshot(rawEntries(bytes, limits));
    if (!snapshots.size) throw new ZipError('no <date>/<ticker>.json entries found in this file');
    const out: ImportedSnapshot[] = [];
    for (const [id, entries] of Array.from(snapshots).sort(([a], [b]) => (a < b ? -1 : 1))) {
        const snapshotBytes = buildZipFromRaw(entries, id);
        const snapshot = openSnapshot(id, snapshotBytes, limits);
        if (!snapshot.tickers.length) continue;
        for (const symbol of snapshot.tickers) {
            let parsed: unknown;
            try {
                parsed = JSON.parse((await snapshot.read(symbol)) ?? '');
            } catch {
                throw new ZipError(`${id}/${symbol}.json is not valid`);
            }
            const quotes = (parsed as { quotes?: unknown } | null)?.quotes;
            if (!parsed || typeof parsed !== 'object' || !Array.isArray(quotes)) throw new ZipError(`${id}/${symbol}.json is not an options chain`);
        }
        out.push({ id, bytes: snapshotBytes, tickers: snapshot.tickers });
    }
    if (!out.length) throw new ZipError('no tickers found in this file');
    return out;
}
