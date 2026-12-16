/// <reference types="node" />
// The repo column of the console output (owner 2026-12-14), without brackets (owner 2026-12-15): a gex run alone prints the
// same columns as the workspace scripts/update-data.sh, where only the aggregator columns come in front, and the same as
// the ETF brands and Stocks: `gex               11/27   GOOG   updated   expirations=12 ...`. Presentation only.
import { format } from "node:util";

/** The longest repo name of the hub updaters (Northern-Trust), the width the ETF brands and Stocks use. */
export const OUTPUT_REPO_WIDTH = 14;
export const OUTPUT_REPO_COLUMN = `${"gex".padEnd(OUTPUT_REPO_WIDTH)}  `;

/** Every line has the same columns after the repo column (owner 2026-12-14), printed without brackets (owner 2026-12-15): the
 *  progress `n/N` (n right-aligned to 4, N left-aligned to 4, so the slash keeps its column; blank when the line has none) and
 *  two spaces, TICKER (7), status (10), then the text. The fetcher keeps its 13-wide tags (`[   25/51   ]`, `[ done      ]`);
 *  only here the brackets go: a word tag is a status and moves into the status column, a line without a tag gets blank
 *  columns. Same rules as outputColumns of the ETF brands (etf-std output-block.ts) and repo_column of the hub scripts. */
export function outputColumns(line: string): string {
    const tag = /^\[[^\]]*\]/.exec(line);
    if (tag && tag[0].length === 13) {
        const inner = tag[0].slice(1, -1).trim();
        const rest = line.slice(13).replace(/^ /, "");
        const count = /^(\d+)\/(\d+)$/.exec(inner);
        if (count) return `${count[1].padStart(4)}/${count[2].padEnd(4)}  ${rest}`;
        return `${" ".repeat(11)}${inner ? `${" ".repeat(7)}${inner.padEnd(10)}` : ""}${rest}`;
    }
    return `${" ".repeat(28)}${line}`;
}

/** The column in front of every line that does not start with it yet, the other columns normalized; an empty line gets the bare column. */
export function outputWithColumn(text: string, column = OUTPUT_REPO_COLUMN): string {
    if (!column) return text;
    return text
        .split("\n")
        .map((line) => (line.startsWith(column) ? line : line ? column + outputColumns(line) : column.trimEnd()))
        .join("\n");
}

/** Every console.log, info, warn and error line starts with the column from now on. */
export function outputPrefixConsole(column = OUTPUT_REPO_COLUMN): void {
    (["log", "info", "warn", "error"] as const).forEach((level) => {
        const write = console[level].bind(console);
        console[level] = (...args: unknown[]) => write(outputWithColumn(format(...args), column));
    });
}

/** A writer for a child's output that arrives in chunks: whole lines get the column, a cut line waits for its end. */
export function columnWriter(write: (text: string) => void, column = OUTPUT_REPO_COLUMN): { write: (chunk: string) => void; end: () => void } {
    let carry = "";
    return {
        write(chunk: string) {
            if (!column) return write(chunk);
            const text = carry + chunk;
            const cut = text.lastIndexOf("\n");
            if (cut < 0) {
                carry = text;
                return;
            }
            carry = text.slice(cut + 1);
            write(outputWithColumn(text.slice(0, cut), column) + "\n");
        },
        end() {
            if (carry) write(outputWithColumn(carry, column) + "\n");
            carry = "";
        },
    };
}

/** Run as the main script and not asked for help: the column goes on. */
export function wantsColumn(argv: string[] = process.argv.slice(2)): boolean {
    return !argv.some((arg) => ["-h", "--help", "help"].includes(arg));
}
