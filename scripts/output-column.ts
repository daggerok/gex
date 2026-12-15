/// <reference types="node" />
// The repo column of the console output (owner 2026-12-14): a gex run alone prints the same columns as the workspace
// scripts/update-data.sh, where only `[gex         ]` comes in front, and the same as the ETF brands and Stocks:
// `[gex           ] [   11/27   ] GOOG   updated   expirations=12 ...`. Presentation only.
import { format } from "node:util";

/** The longest repo name of the hub updaters (Northern-Trust), the width the ETF brands and Stocks use. */
export const OUTPUT_REPO_WIDTH = 14;
export const OUTPUT_REPO_COLUMN = `[${"gex".padEnd(OUTPUT_REPO_WIDTH)}] `;

/** Every line has the same columns after the repo column (owner 2026-12-14): a 13-wide tag (`[   25/51   ]`, blank when the line
 *  has none), TICKER (7), status (10), then the text. A word tag (`[ done      ]`) is a status and moves into the status
 *  column; counter lines and blank-tagged lines pass unchanged. Same rules as outputColumns of the ETF brands and repo_column of the hub scripts. */
export function outputColumns(line: string): string {
    const tag = /^\[[^\]]*\]/.exec(line);
    if (tag && tag[0].length === 13) {
        if (/^\[ *\d+\/\d+ *\]$/.test(tag[0]) || /^\[ +\]$/.test(tag[0])) return line;
        return `[${" ".repeat(11)}] ${" ".repeat(7)}${tag[0].slice(1, -1).trim().padEnd(10)}${line.slice(13).replace(/^ /, "")}`;
    }
    return `[${" ".repeat(11)}] ${" ".repeat(17)}${line}`;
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
