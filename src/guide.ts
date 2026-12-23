/// <reference lib="esnext" />
// The search of the Guide (owner 2026-12-04: "similarly to Stocks or investments we must add a guide for fundamentals ...
// and we will be doing the same everywhere"; workspace pattern in-app-guide): a topic or a reference entry is shown when its
// words hold every word typed, in any order and case, also inside words. Pure rules, drawn by components/Guide.tsx
// copied from fundamentals src/app/guide.ts

/** the words of a query, lower case; an empty query has none and matches everything */
export const queryWords = (query: string): string[] => query.toLowerCase().split(/\s+/).filter(Boolean);

/** the texts hold every word of the query */
export function matches(words: readonly string[], texts: ReadonlyArray<string | null | undefined>): boolean {
    if (!words.length) return true;
    const hay = texts.filter(Boolean).join(' ').toLowerCase();
    return words.every((w) => hay.includes(w));
}
