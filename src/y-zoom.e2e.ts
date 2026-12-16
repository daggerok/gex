/// <reference types="node" />
/// <reference types="bun" />
import { strict as assert } from 'node:assert';
import { chromium } from 'playwright';
import { freezeClock, noProxy, startTestSite } from './e2e-site';
import { Y_ZOOM_STEP } from './y-zoom';

// ============================================================================
// Browser check of the vertical zoom buttons of the GEX chart: the arrow up (Vertical Zoom In) grows every bar by the
// same factor 1.25, the arrow down (Vertical Zoom Out) shrinks them, bars keep their proportions, Reset brings the
// default height back. Run: `bun run test:e2e y-zoom`.
// ============================================================================

// bars taller than this after a zoom in can touch the plot edge (the plot above the zero line is about 60 px at 1400 x 900)
const MAX_FITS_PX = 45;
const rel = (x: number, y: number) => Math.abs(x - y) / Math.max(Math.abs(y), 1e-12);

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
        // A bar is identified by its centre x on screen, not by its place in the DOM: bars that get too small can leave the
        // DOM and shift every index after them
        const read = () => page.locator('.recharts-bar-rectangle path').evaluateAll((els) => els.map((e) => {
            const r = e.getBoundingClientRect();
            return [Math.round(r.x + r.width / 2), r.height] as [number, number];
        }));
        const heights = async (): Promise<Map<number, number>> => new Map(await read());
        const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
        const settle = () => page.waitForTimeout(50);

        const base = await heights();
        assert.ok(base.size > 10, 'the chart has bars');
        const big = [...base].filter(([, h]) => h > 4);
        assert.ok(big.length > 5, 'enough bars with a visible height');
        const check = (now: Map<number, number>, factor: number, what: string) => {
            let seen = 0;
            for (const [x, h] of big) {
                const n = now.get(x);
                if (n === undefined) continue; // this bar left the plot
                // the tallest bars reach the edge of the plot when zoomed in and are cut there (the 5% headroom of the
                // axis: 56.2 px -> 59.0 px), so only bars that still fit are compared
                if (factor > 1 && h * factor > MAX_FITS_PX) continue;
                seen++;
                assert.ok(rel(n, h * factor) < 0.03, `${what}: bar at x=${x} ${h} -> ${n}, expected x${factor}`);
            }
            assert.ok(seen > 5, `${what}: enough bars compared (${seen})`);
        };

        await click('Vertical Zoom In');
        await settle();
        check(await heights(), Y_ZOOM_STEP, 'zoom in');

        await click('Vertical Zoom Out');
        await click('Vertical Zoom Out');
        await settle();
        check(await heights(), 1 / Y_ZOOM_STEP, 'zoom out');

        await click('Reset Horizontal Zoom');
        await settle();
        check(await heights(), 1, 'reset');
        assert.deepEqual(errors, [], 'no page errors');
        console.log(`    y-zoom e2e: ${big.length} bars, in x${Y_ZOOM_STEP}, out x${(1 / Y_ZOOM_STEP).toFixed(2)}, reset back`);
    } finally {
        await browser.close();
        await site.close();
    }
}

main().catch((e) => { console.error(e); process.exit(1); });
