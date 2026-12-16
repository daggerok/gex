/// <reference types="bun" />
/// <reference types="node" />
import { describe, expect, test } from "bun:test";
import { columnWriter, OUTPUT_REPO_COLUMN, outputColumns, outputWithColumn, wantsColumn } from "./output-column";

const sp = (n: number) => " ".repeat(n);
const C = `gex${sp(13)}`;

describe("repo column", () => {
    test("the column is gex padded to 14 and two spaces, no brackets, like the ETF brands and Stocks", () => {
        expect(OUTPUT_REPO_COLUMN).toBe(C);
    });

    test("every line gets the column once, an empty line the bare column", () => {
        expect(outputWithColumn("[ done      ] ok\n\nnext")).toBe(`${C}${sp(18)}done      ok\ngex\n${C}${sp(28)}next`);
        expect(outputWithColumn(`${C}   3/25    SPY    updated`)).toBe(`${C}   3/25    SPY    updated`);
        expect(outputWithColumn("plain", "")).toBe("plain");
    });

    test("outputColumns: brackets go, counter keeps its slash column, word tags become status, no tag gets blank columns", () => {
        expect(outputColumns("[   25/51   ] TROW   updated   cap")).toBe("  25/51    TROW   updated   cap");
        expect(outputColumns("[ 3053/7118 ] X")).toBe("3053/7118  X");
        expect(outputColumns("[           ]        x")).toBe(`${sp(18)}x`);
        expect(outputColumns("[ done      ] 10 funds")).toBe(`${sp(18)}done      10 funds`);
        expect(outputColumns("hello")).toBe(`${sp(28)}hello`);
        expect(outputColumns("[main 1a2b3c4] msg")).toBe(`${sp(28)}[main 1a2b3c4] msg`);
    });

    test("a child's chunks are written as whole lines with the column", () => {
        const out: string[] = [];
        const w = columnWriter((t) => out.push(t));
        w.write("[    1/2    ] SPY  ");
        expect(out).toEqual([]);
        w.write("  updated\n[    2/2  ");
        w.write("  ] QQQ    unchanged\ntail");
        w.end();
        expect(out.join("")).toBe(`${C}   1/2     SPY    updated\n${C}   2/2     QQQ    unchanged\n${C}${sp(28)}tail\n`);
    });

    test("no column: chunks pass through untouched", () => {
        const out: string[] = [];
        const w = columnWriter((t) => out.push(t), "");
        w.write("a");
        w.write("b\n");
        w.end();
        expect(out.join("")).toBe("ab\n");
    });

    test("help gets no column", () => {
        expect(wantsColumn(["run", "partial"])).toBe(true);
        expect(wantsColumn(["--help"])).toBe(false);
        expect(wantsColumn(["help"])).toBe(false);
    });
});
