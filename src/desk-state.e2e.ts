/// <reference types="node" />
/// <reference types="bun" />
import { strict as assert } from 'node:assert';
import { chromium, type Page } from 'playwright';
import { eventually, noProxy, startTestSite } from './e2e-site';

// ============================================================================
// Browser check of what the tabs keep on screen when the state changes under them (review G-15, G-16, G-17, G-21, G-22):
//  - a search cancelled while it loads brings the previous ticker's rows back
//  - with no expiration selected the Desk has no rows
//  - two tabs: a tab that only changes its view does not save its old ticker over the other tab's
//  - Enter on the colour square of a chip does not switch the chip
//  - a page left open past 16:00 New York drops the expiration that is over
// Run: `bun run test:e2e desk-state`.
// ============================================================================

const rows = (page: Page) => page.locator('[data-desk-row]').count();
const savedTicker = (page: Page) => page.evaluate(() => (JSON.parse(localStorage.getItem('gex.settings.v5') ?? '{}') as { lastTicker?: string }).lastTicker);

async function load(page: Page, symbol: string): Promise<void> {
    const ticker = page.locator('input[role=combobox]');
    await ticker.fill(symbol);
    await ticker.press('Enter');
}

async function main(): Promise<void> {
    const site = await startTestSite();
    const browser = await chromium.launch({ args: ['--mute-audio'] });
    try {
        const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
        const page = await context.newPage();
        await noProxy(page);
        // Monday 2026-11-02 15:50 New York: the first expiration of the fixtures is that day
        await page.clock.setFixedTime(new Date('2026-11-02T15:50:00-05:00'));
        await page.goto(site.url);
        await load(page, 'SPY');
        assert.ok(await eventually(async () => (await rows(page)) > 0, 10_000), 'SPY rows are shown');
        const spyRows = await rows(page);

        // G-15: QQQ is held back, the search is cancelled
        let release: () => void = () => {};
        const held = new Promise<void>((r) => { release = r; });
        await page.route('**/api/options/QQQ.json', async (route) => { await held; await route.continue().catch(() => undefined); });
        await load(page, 'QQQ');
        assert.ok(await eventually(async () => (await rows(page)) === 0), 'the search empties the Desk');
        await page.getByRole('button', { name: 'Cancel' }).first().click();
        assert.ok(await eventually(async () => (await rows(page)) === spyRows), 'the cancelled search brings the SPY rows back');
        await page.waitForTimeout(300);
        assert.match(await page.locator('body').innerText(), /cancelled/i, 'the notice says that the request was cancelled');
        release();
        await page.unroute('**/api/options/QQQ.json');

        // G-16: the only selected chip off
        const chip = page.locator('[data-exp-chip="2026-11-02"]');
        assert.equal(await page.locator('[data-exp-chip][aria-pressed="true"]').count(), 1, 'one expiration is selected');
        await chip.click();
        assert.ok(await eventually(async () => (await rows(page)) === 0), 'no expiration selected: no rows');
        await chip.click();
        assert.ok(await eventually(async () => (await rows(page)) === spyRows), 'selected again: the rows are back');

        // G-17: another tab loads QQQ, this one only changes its view
        const other = await context.newPage();
        await noProxy(other);
        await other.clock.setFixedTime(new Date('2026-11-02T15:50:00-05:00'));
        await other.goto(site.url);
        await load(other, 'QQQ');
        assert.ok(await eventually(async () => (await savedTicker(other)) === 'QQQ', 10_000), 'the other tab saved QQQ');
        await page.bringToFront();
        await page.getByRole('button', { name: 'GEX' }).first().click();
        await page.waitForTimeout(300);
        assert.equal(await savedTicker(page), 'QQQ', 'the view change of the SPY tab leaves the saved ticker alone');
        await other.close();

        // G-21: Enter on the colour square
        const swatch = page.locator('[role="button"][aria-pressed="true"] input[type="color"]').first();
        // the element itself: a locator of "the first chip that is on" would move to the next chip once this one is off
        const owner = await swatch.locator('xpath=ancestor::*[@role="button"][1]').elementHandle();
        assert.ok(owner, 'a chip with a colour square is on');
        await swatch.focus();
        await page.keyboard.press('Enter');
        assert.equal(await owner.getAttribute('aria-pressed'), 'true', 'Enter on the colour square leaves the chip on');
        await page.keyboard.press('Escape');
        await owner.focus();
        await page.keyboard.press('Enter');
        assert.equal(await owner.getAttribute('aria-pressed'), 'false', 'Enter on the chip itself switches it');
        await page.keyboard.press('Enter');

        // G-22: the clock passes the close, nothing else happens (the check runs every 15 s)
        assert.equal(await chip.count(), 1, 'the expiration of the day is listed before the close');
        await page.clock.setFixedTime(new Date('2026-11-02T16:10:00-05:00'));
        assert.ok(await eventually(async () => (await chip.count()) === 0, 25_000), 'after the close it is gone without a reload');
        assert.equal(await page.locator('[data-exp-chip="2026-11-03"][aria-pressed="true"]').count(), 1, 'the next expiration is selected');
        console.log('desk state e2e: ok');
    } finally {
        await browser.close();
        site.close();
    }
}

main().catch((err: unknown) => {
    console.error(err);
    process.exitCode = 1;
});
