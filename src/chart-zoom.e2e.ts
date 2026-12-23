/// <reference types="node" />
/// <reference types="bun" />
import { strict as assert } from 'node:assert';
import { chromium, type Page } from 'playwright';
import { noProxy, startTestSite, zoomSettled } from './e2e-site';

// ============================================================================
// Browser check that the GEX chart remembers its zoom and position PER TICKER: zoom SPY, zoom QQQ
// differently, go back to SPY and find it as it was left (it used to be reset, because one entry
// held one ticker). Also after a reload. Run: `bun run test:e2e`.
// ============================================================================

async function main(): Promise<void> {
    const site = await startTestSite();
    const browser = await chromium.launch();

    /** The strike labels of the X axis (recharts puts the tick texts next to the tick marks, not inside them): whole strikes or one decimal. */
    const ticks = async (page: Page) => (await page.locator('.recharts-wrapper svg text').allTextContents()).filter((t) => /^\d{2,5}(\.\d)?$/.test(t));
    /** Zooms in step by step until the strike labels change (how many steps that takes depends on the cached chain), at most 6 steps. */
    const zoomInUntilTicksChange = async (page: Page, full: string[]) => {
        for (let i = 0; i < 6; i++) {
            await page.getByRole('button', { name: 'Horizontal Zoom In' }).click();
            await zoomSettled(page);
            const now = await ticks(page);
            if (JSON.stringify(now) !== JSON.stringify(full)) return now;
        }
        return ticks(page);
    };
    /** The tick labels settle a moment after a load (longer on a busy machine): retry for a few seconds before judging them. */
    async function ticksBecome(page: Page, expected: unknown, message: string) {
        let last: unknown;
        for (let i = 0; i < 40; i++) {
            last = await ticks(page);
            if (JSON.stringify(last) === JSON.stringify(expected)) return;
            await page.waitForTimeout(200);
        }
        assert.deepEqual(last, expected, message);
    }

    async function load(page: Page, symbol: string) {
        const ticker = page.locator('input[role=combobox]');
        await ticker.fill(symbol);
        // close the suggestions first: on a slow machine they open under the resting mouse pointer, the hover highlights
        // one (SPYD, QQQE) and Enter loads it instead of the typed ticker (the CI failures "after a reload the other ticker
        // keeps its zoom too", reproduced with a 5x CPU throttle)
        await page.waitForTimeout(300);
        await ticker.press('Escape');
        await ticker.press('Enter');
        await page.waitForTimeout(2500);
    }

    try {
        // reduced motion: this check is about remembering the zoom, and it also proves that a step is then instant
        const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, reducedMotion: 'reduce' });
        const errors: string[] = [];
        page.on('pageerror', (e) => errors.push(String(e)));
        await noProxy(page); // no local proxy: the app uses the CACHE provider by itself
        await page.goto(site.url);
        await load(page, 'SPY');
        await page.getByRole('button', { name: 'GEX' }).first().click();
        await page.waitForTimeout(2000);

        const spyFull = await ticks(page);
        const spyZoomed = await zoomInUntilTicksChange(page, spyFull);
        assert.notDeepEqual(spyZoomed, spyFull, 'zooming SPY changes the strike axis');

        // another ticker: its own zoom, different from SPY's
        await load(page, 'QQQ');
        await page.waitForTimeout(1000);
        const qqqFull = await ticks(page);
        const qqqZoomed = await zoomInUntilTicksChange(page, qqqFull);
        assert.notDeepEqual(qqqZoomed, qqqFull, 'zooming QQQ changes its axis');

        // back to SPY: its zoom is still there (the reported bug: it was reset to the full view)
        await load(page, 'SPY');
        await page.waitForTimeout(1000);
        await ticksBecome(page, spyZoomed, 'SPY comes back zoomed exactly as it was left');

        // and QQQ too
        await load(page, 'QQQ');
        await page.waitForTimeout(1000);
        await ticksBecome(page, qqqZoomed, 'QQQ comes back zoomed as it was left');

        // both are remembered in the browser, so a reload keeps them
        const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('gex.chartZoom.v2') ?? '{}') as Record<string, number[]>);
        assert.deepEqual(Object.keys(saved).sort(), ['QQQ', 'SPY'], 'one entry per ticker');
        await page.reload();
        await page.waitForTimeout(3000);
        await page.getByRole('button', { name: 'GEX' }).first().click();
        await page.waitForTimeout(2000);
        await ticksBecome(page, qqqZoomed, 'after a reload the last ticker keeps its zoom');
        await load(page, 'SPY');
        await page.waitForTimeout(1000);
        await ticksBecome(page, spyZoomed, 'after a reload the other ticker keeps its zoom too');

        assert.deepEqual(errors, [], 'no page errors');
        console.log('chart zoom per ticker e2e: ok');
    } finally {
        await browser.close();
        site.close();
    }
}

main().catch((err: unknown) => {
    console.error(err);
    process.exitCode = 1;
});
