/// <reference types="node" />
/// <reference types="bun" />
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { noProxy, startTestSite } from './e2e-site';

// ============================================================================
// Browser check (owner 2026-12-23): /NQ with a file of October, every expiration over, showed "Enter a ticker and press
// Enter" on the GEX tab. Every tab says why nothing is shown, once, and a ticker that loads takes the message away.
// Run: `bun run test:e2e load-error`.
// ============================================================================

async function main(): Promise<void> {
    const file = JSON.parse(readFileSync(join(__dirname, 'e2e-fixtures', 'options', 'SPY.json'), 'utf8')) as { symbol: string; date: string; updated: string; expirations: string[]; quotes: { expiration: string }[] };
    file.quotes = file.quotes.filter((q) => q.expiration === file.expirations[0]);
    file.quotes.forEach((q) => { q.expiration = '2025-01-17'; });
    Object.assign(file, { symbol: 'NQ', date: '2025-01-10', updated: '2025-01-10T16:00:00-05:00', expirations: ['2025-01-17'] });
    const site = await startTestSite({ futures: { NQ: JSON.stringify(file) } });
    const browser = await chromium.launch({ args: ['--mute-audio'] });
    try {
        const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
        await noProxy(page);
        await page.goto(site.url);
        const ticker = page.locator('input[role=combobox]');
        await ticker.fill('/NQ');
        await ticker.press('Enter');
        const alert = page.locator('[role=alert]:visible');
        for (const tab of ['GEX', 'Board', 'Chart', 'Desk']) {
            await page.getByText(tab, { exact: true }).first().click();
            await alert.first().waitFor({ timeout: 10_000 });
            assert.equal(await alert.count(), 1, `${tab}: one message`);
            assert.match(await alert.innerText(), /\/NQ.*2025-01-10.*(expired|истекли)/s, `${tab}: the message names the ticker and the day`);
            assert.ok(!/Enter a ticker and press Enter/.test(await page.locator('body').innerText()), `${tab}: no "enter a ticker" under a ticker`);
        }
        await page.getByText('GEX', { exact: true }).first().click();
        await ticker.fill('SPY');
        await ticker.press('Enter');
        await page.getByText('Total Net GEX').first().waitFor({ timeout: 15_000 });
        assert.equal(await alert.count(), 0, 'a ticker that loads takes the message away');
        console.log('load error e2e: ok');
    } finally {
        await browser.close();
        site.close();
    }
}

main().catch((err: unknown) => {
    console.error(err);
    process.exitCode = 1;
});
