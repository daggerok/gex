/// <reference types="node" />
/// <reference types="bun" />
import { strict as assert } from 'node:assert';
import { chromium } from 'playwright';
import { freezeClock, noProxy, startTestSite } from './e2e-site';
import { Y_ZOOM_STEP } from './y-zoom';

// ============================================================================
// Browser check of the vertical zoom buttons of the GEX chart: the arrow up (Vertical Zoom In) grows every bar by the
// same factor 1.25, the arrow down (Vertical Zoom Out) shrinks them, bars keep their proportions, Reset brings the
// default height back, and a drag moves the vertically zoomed chart up and down. Run: `bun run test:e2e y-zoom`.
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
        const click = (name: string, shift = false) => page.getByRole('button', { name, exact: true }).click({ modifiers: shift ? ['Shift'] : [] });
        const settle = () => page.waitForTimeout(50);

        // the spot view (the default view and the Reset target): Y fitted to the bars of the window
        await page.waitForTimeout(700);
        const spotBase = await heights();
        // wider than the spot view the Y axes are fitted to all strikes (spot-view.ts fitRows), as the bars below assume
        await click('Horizontal Zoom Out');
        await click('Horizontal Zoom Out');
        await page.waitForTimeout(700);
        const base = await heights();
        assert.ok(base.size > 10, 'the chart has bars');
        const big = Array.from(base).filter(([, h]) => h > 4);
        assert.ok(big.length > 5, 'enough bars with a visible height');
        const check = (now: Map<number, number>, factor: number, what: string, from: Array<[number, number]> = big) => {
            let seen = 0;
            for (const [x, h] of from) {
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

        await click('Horizontal Zoom In', true);
        await settle();
        check(await heights(), Y_ZOOM_STEP, 'zoom in');

        // Zoomed in vertically, a plain drag up or down moves every bar by the same pixels (owner 2026-12-16), Escape during
        // a drag puts it back
        const tops = () => page.locator('.recharts-bar-rectangle path').evaluateAll((els) => els.map((e) => {
            const r = e.getBoundingClientRect();
            return [Math.round(r.x + r.width / 2), r.y] as [number, number];
        })).then((a) => new Map(a));
        const grid = await page.locator('.recharts-cartesian-grid').first().boundingBox();
        assert.ok(grid, 'the plot is on the page');
        const before = await tops();
        const dragBy = async (dy: number, escape = false) => {
            const x = grid.x + grid.width / 2;
            const y = grid.y + grid.height / 2;
            await page.mouse.move(x, y);
            await page.mouse.down();
            for (let i = 1; i <= 5; i++) await page.mouse.move(x, y + (dy * i) / 5);
            if (escape) await page.keyboard.press('Escape');
            await page.mouse.up();
            await settle();
        };
        const moved = (now: Map<number, number>, dy: number, what: string) => {
            let seen = 0;
            before.forEach((y, x) => {
                const n = now.get(x);
                if (n === undefined || y < grid.y + 2 || n < grid.y + 2) return; // left the plot or cut at its top
                seen++;
                assert.ok(Math.abs(n - y - dy) < 2, `${what}: bar at x=${x} top ${y} -> ${n}, expected ${dy} px`);
            });
            assert.ok(seen > 5, `${what}: enough bars compared (${seen})`);
        };
        await dragBy(-30);
        moved(await tops(), -30, 'drag up');
        await dragBy(30);
        moved(await tops(), 0, 'drag back down');
        await dragBy(-30, true);
        moved(await tops(), 0, 'Escape during a drag');

        // the Down button moves the chart down by at most a fifth of the plot (less where the data range ends), every bar by the
        // same pixels, and Shift + Up puts it back (Up and Shift + Up move it the other way)
        await click('Move Down');
        await settle();
        const afterDown = await tops();
        let seenDown = 0;
        let shift0: number | null = null;
        before.forEach((y, x) => {
            const n = afterDown.get(x);
            if (n === undefined || y < grid.y + 2 || n < grid.y + 2) return;
            seenDown++;
            const d = n - y;
            shift0 ??= d;
            assert.ok(Math.abs(d - shift0) < 2, `Move Down: bar at x=${x} moved ${d} px, the first moved ${shift0}`);
        });
        assert.ok(seenDown > 5, `Move Down: enough bars compared (${seenDown})`);
        assert.ok(shift0 !== null && shift0 > 0 && shift0 <= grid.height * 0.2 + 2, `Move Down: moved ${shift0} px down`);
        await page.keyboard.press('Shift+ArrowUp');
        await settle();
        moved(await tops(), 0, 'Shift + Up puts it back');

        await click('Horizontal Zoom Out', true);
        await click('Horizontal Zoom Out', true);
        await settle();
        check(await heights(), 1 / Y_ZOOM_STEP, 'zoom out');

        await click('Reset Horizontal Zoom');
        await page.waitForTimeout(1000); // Reset glides back to the spot view
        // Reset goes back to the spot view with Y at 1, the bars are those of the first read
        check(await heights(), 1, 'reset', Array.from(spotBase).filter(([, h]) => h > 4));
        assert.deepEqual(errors, [], 'no page errors');
        console.log(`    y-zoom e2e: ${big.length} bars, in x${Y_ZOOM_STEP}, out x${(1 / Y_ZOOM_STEP).toFixed(2)}, reset back`);
    } finally {
        await browser.close();
        await site.close();
    }
}

main().catch((e) => { console.error(e); process.exit(1); });
