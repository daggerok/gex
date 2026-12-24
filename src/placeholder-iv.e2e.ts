/// <reference types="node" />
/// <reference types="bun" />
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { noProxy, startTestSite } from './e2e-site';

// ============================================================================
// Browser check (review G-1): when the source sends failed solves instead of volatilities for much of the open interest
// near spot, the GEX, Board and Chart tabs say that Net GEX and the walls can be wrong; a good chain and the Desk do not.
// Run: `bun run test:e2e placeholder-iv`.
// ============================================================================

interface Quote { expiration: string; strike: number }
interface ChainFile { symbol: string; underlyingPrice: number; expirations: string[]; quotes: Quote[] }

/** SPY's first expiration as a futures file; `broken` = every strike from spot up has a failed-solve IV and no greeks. */
function chainFile(symbol: string, broken: boolean): string {
    const file = JSON.parse(readFileSync(join(__dirname, 'e2e-fixtures', 'options', 'SPY.json'), 'utf8')) as ChainFile;
    file.quotes = file.quotes.filter((q) => q.expiration === file.expirations[0]);
    file.quotes.forEach((q) => {
        q.expiration = '2099-01-16';
        if (broken && q.strike >= file.underlyingPrice) {
            Object.assign(q, { iv: 0.062509375, bid: 0, ask: 0, mid: null, delta: null, gamma: null, theta: null, vega: null, rho: null, greeksSource: null, greeksMissingReason: 'cboe_unavailable' });
        }
    });
    Object.assign(file, { symbol, expirations: ['2099-01-16'] });
    return JSON.stringify(file);
}

async function main(): Promise<void> {
    const site = await startTestSite({ futures: { NQ: chainFile('NQ', true), ES: chainFile('ES', false) } });
    const browser = await chromium.launch({ args: ['--mute-audio'] });
    try {
        const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
        await noProxy(page);
        await page.goto(site.url);
        const open = async (tab: string) => page.getByText(tab, { exact: true }).first().click();
        const ticker = page.locator('input[role=combobox]');
        const notice = page.locator('[data-placeholder-iv]').filter({ visible: true });
        await ticker.fill('/NQ');
        await ticker.press('Enter');
        for (const tab of ['GEX', 'Board', 'Chart']) {
            await open(tab);
            await notice.first().waitFor({ timeout: 15_000 });
            assert.equal(await notice.count(), 1, `${tab}: says it once`);
            assert.match(await notice.innerText(), /[1-9]\d*% of the open interest within 10% of spot has no gamma.*Net GEX and the walls can be wrong/, `${tab}: the text`);
        }
        await open('Desk');
        await notice.first().waitFor({ state: 'hidden', timeout: 15_000 });

        await ticker.fill('/ES');
        await ticker.press('Enter');
        await open('GEX');
        await page.getByText('Total Net GEX').first().waitFor({ timeout: 15_000 });
        await notice.first().waitFor({ state: 'hidden', timeout: 15_000 });
        for (const tab of ['Board', 'Chart', 'GEX']) {
            await open(tab);
            await page.locator('[data-toolbar-row]').filter({ visible: true }).first().waitFor({ timeout: 15_000 });
            assert.equal(await notice.count(), 0, `${tab}: nothing to say about a good chain`);
        }
        console.log('placeholder iv e2e: ok');
    } finally {
        await browser.close();
        site.close();
    }
}

main().catch((err: unknown) => {
    console.error(err);
    process.exitCode = 1;
});
