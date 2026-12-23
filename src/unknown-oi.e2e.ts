/// <reference types="node" />
/// <reference types="bun" />
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { noProxy, startTestSite } from './e2e-site';

// ============================================================================
// Browser check (owner 2026-12-23, QQQ 2027-01-15): strikes that the source quotes without an open interest and a volume
// are not zeros. They have no row on the Board; when no strike has them, every GEX tab says it in words.
// Run: `bun run test:e2e unknown-oi`.
// ============================================================================

interface Quote { expiration: string; strike: number; openInterest: number | null; volume: number | null }
interface ChainFile { symbol: string; date: string; updated: string; expirations: string[]; quotes: Quote[] }

/** SPY's first expiration as a futures file, `unknown` strikes without an open interest and a volume. */
function chainFile(symbol: string, unknown: (strikeIndex: number) => boolean): { json: string; known: number[]; unknown: number[] } {
    const file = JSON.parse(readFileSync(join(__dirname, 'e2e-fixtures', 'options', 'SPY.json'), 'utf8')) as ChainFile;
    file.quotes = file.quotes.filter((q) => q.expiration === file.expirations[0]);
    const strikes = Array.from(new Set(file.quotes.map((q) => q.strike))).sort((a, b) => a - b);
    const gone = new Set(strikes.filter((_, i) => unknown(i)));
    file.quotes.forEach((q) => {
        q.expiration = '2099-01-16';
        if (gone.has(q.strike)) Object.assign(q, { openInterest: null, volume: null });
    });
    Object.assign(file, { symbol, expirations: ['2099-01-16'] });
    return { json: JSON.stringify(file), known: strikes.filter((k) => !gone.has(k)), unknown: [...gone] };
}

async function main(): Promise<void> {
    const some = chainFile('NQ', (i) => i % 5 !== 0);
    const none = chainFile('ES', () => true);
    const site = await startTestSite({ futures: { NQ: some.json, ES: none.json } });
    const browser = await chromium.launch({ args: ['--mute-audio'] });
    try {
        const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
        await noProxy(page);
        await page.goto(site.url);
        const open = async (tab: string) => page.getByText(tab, { exact: true }).first().click();
        const ticker = page.locator('input[role=combobox]');
        await ticker.fill('/NQ');
        await ticker.press('Enter');
        await open('Board');
        await page.locator('[data-board-row]').first().waitFor({ timeout: 15_000 });
        const rows = await page.locator('[data-board-row]').evaluateAll((els) => els.map((e) => Number(e.getAttribute('data-board-row'))));
        assert.ok(some.unknown.length > 0 && rows.length > 0, 'the fixture has both kinds of strikes');
        assert.deepEqual([...rows].sort((a, b) => a - b), some.known, 'Board: exactly the strikes with a known count');
        await open('GEX');
        await page.getByText('Total Net GEX').first().waitFor({ timeout: 15_000 });
        const message = page.getByText(/has no open interest for the selected expirations/).filter({ visible: true });
        assert.equal(await message.count(), 0, 'no message while some strikes are known');

        await ticker.fill('/ES');
        await ticker.press('Enter');
        for (const tab of ['GEX', 'Board', 'Chart']) {
            await open(tab);
            await message.first().waitFor({ timeout: 15_000 });
            assert.equal(await message.count(), 1, `${tab}: says once that the open interest is unknown`);
        }
        console.log('unknown open interest e2e: ok');
    } finally {
        await browser.close();
        site.close();
    }
}

main().catch((err: unknown) => {
    console.error(err);
    process.exitCode = 1;
});
