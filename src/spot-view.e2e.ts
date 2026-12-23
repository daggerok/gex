/// <reference types="node" />
/// <reference types="bun" />
import { strict as assert } from 'node:assert';
import { chromium } from 'playwright';
import { freezeClock, noProxy, startTestSite, zoomSettled } from './e2e-site';
import { SPOT_VIEW_HALF_PCT } from './spot-view';

// ============================================================================
// Browser check of the spot view of the GEX chart: it opens with the spot in the middle of the plot, +-2.3% of the
// spot around it, and the Reset button returns to exactly that view (and is disabled while there). Run: `bun run test:e2e spot-view`.
// ============================================================================

async function main(): Promise<void> {
    const site = await startTestSite();
    const browser = await chromium.launch({ args: ['--mute-audio'] });
    try {
        const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
        const errors: string[] = [];
        page.on('pageerror', (e) => errors.push(String(e)));
        await noProxy(page);
        await freezeClock(page);
        await page.goto(site.url);
        const ticker = page.locator('input[role=combobox]');
        await ticker.fill('QQQ');
        await page.waitForTimeout(300);
        await ticker.press('Escape');
        await ticker.press('Enter');
        await page.waitForTimeout(2500);
        await page.getByRole('button', { name: 'GEX' }).first().click();
        await page.locator('.recharts-bar-rectangle path').first().waitFor({ timeout: 15000 });
        const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
        const reset = page.getByRole('button', { name: 'Reset Horizontal Zoom', exact: true });
        const tallest = async () => Math.max(...(await page.locator('.recharts-bar-rectangle path').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))));

        const [lo, hi] = await zoomSettled(page);
        const spotMid = (lo + hi) / 2;
        assert.ok(Math.abs((hi - lo) / spotMid - 2 * SPOT_VIEW_HALF_PCT) < 0.001, `the view is +-${SPOT_VIEW_HALF_PCT * 100}% of the spot around its middle (${lo}..${hi})`);
        assert.ok(await reset.isDisabled(), 'Reset is disabled on the spot view');
        const h0 = await tallest();

        // zoomed in and panned away: Reset returns to the very same view, and disables itself again
        for (let i = 0; i < 3; i++) await click('Horizontal Zoom In');
        await click('Move Right');
        await zoomSettled(page);
        assert.ok(await reset.isEnabled(), 'Reset is enabled once the view changed');
        await reset.click();
        const [lo2, hi2] = await zoomSettled(page);
        assert.ok(Math.abs(lo2 - lo) < 1e-6 * hi && Math.abs(hi2 - hi) < 1e-6 * hi, `Reset returns to the spot view (${lo2}..${hi2} vs ${lo}..${hi})`);
        assert.ok(await reset.isDisabled(), 'Reset is disabled again');

        // wider than the view the Y axes take all strikes: the same bars cannot be taller than on the spot view
        for (let i = 0; i < 3; i++) await click('Horizontal Zoom Out');
        await zoomSettled(page);
        await page.waitForTimeout(300);
        assert.ok((await tallest()) <= h0 + 1, 'zoomed out, the tallest bar is not taller than the spot view one');
        await reset.click();
        await zoomSettled(page);
        await page.waitForTimeout(300);
        assert.ok(Math.abs((await tallest()) - h0) < 1, 'Reset brings the bar height back too');

        assert.deepEqual(errors, [], 'no page errors');
        console.log('spot-view: ok');
    } finally {
        await browser.close();
        site.close();
    }
}

main().catch((err: unknown) => { console.error(err); process.exitCode = 1; });
