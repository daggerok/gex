/// <reference types="bun" />
/// <reference types="node" />
import { describe, expect, test } from "bun:test";
import { columnWriter, OUTPUT_REPO_COLUMN, outputColumns, outputWithColumn, wantsColumn } from "./output-column";

describe("repo column", () => {
    test("the column is [gex] padded to 14, like the ETF brands and Stocks", () => {
        expect(OUTPUT_REPO_COLUMN).toBe("[gex           ] ");
    });

    test("every line gets the column once, an empty line the bare column", () => {
        expect(outputWithColumn("[ done      ] ok\n\nnext")).toBe("[gex           ] [           ]        done      ok\n[gex           ]\n[gex           ] [           ]                  next");
        expect(outputWithColumn("[gex           ] [    3/25   ] SPY    updated")).toBe("[gex           ] [    3/25   ] SPY    updated");
        expect(outputWithColumn("plain", "")).toBe("plain");
    });

    test("outputColumns: counter and blank tag pass, word tag becomes status, plain text gets a blank tag", () => {
        expect(outputColumns("[   25/51   ] TROW   updated   cap")).toBe("[   25/51   ] TROW   updated   cap");
        expect(outputColumns("[           ]        done      x")).toBe("[           ]        done      x");
        expect(outputColumns("[ done      ] 10 funds")).toBe("[           ]        done      10 funds");
        expect(outputColumns("hello")).toBe("[           ]                  hello");
        const once = outputColumns("[ catalog   ] a");
        expect(outputColumns(once)).toBe(once);
    });

    test("a child's chunks are written as whole lines with the column", () => {
        const out: string[] = [];
        const w = columnWriter((t) => out.push(t));
        w.write("[    1/2    ] SPY  ");
        expect(out).toEqual([]);
        w.write("  updated\n[    2/2  ");
        w.write("  ] QQQ    unchanged\ntail");
        w.end();
        expect(out.join("")).toBe(
            "[gex           ] [    1/2    ] SPY    updated\n[gex           ] [    2/2    ] QQQ    unchanged\n[gex           ] [           ]                  tail\n",
        );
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
