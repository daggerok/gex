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
        const read = () => page.locator('.recharts-bar-rectangle path').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
        // recharts animates the bars after a domain change: read again until two reads 150 ms apart agree
        const heights = async () => {
            let prev = await read();
            for (let i = 0; i < 40; i++) {
                await page.waitForTimeout(150);
                const cur = await read();
                if (cur.length === prev.length && cur.every((h, j) => Math.abs(h - prev[j]) < 0.5)) return cur;
                prev = cur;
            }
            throw new Error('the bars never stopped moving');
        };
        const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
        const settle = () => page.waitForTimeout(50);

        const base = await heights();
        assert.ok(base.length > 10, 'the chart has bars');
        const big = base.map((h, i) => [h, i] as const).filter(([h]) => h > 4);
        assert.ok(big.length > 5, 'enough bars with a visible height');

        await click('Vertical Zoom In');
        await settle();
        const zin = await heights();
        for (const [h, i] of big) assert.ok(rel(zin[i], h * Y_ZOOM_STEP) < 0.03, `bar ${i} grows by ${Y_ZOOM_STEP}: ${h} -> ${zin[i]}`);
        const [a, b] = [big[0], big[big.length - 1]];
        assert.ok(rel(zin[a[1]] / zin[b[1]], a[0] / b[0]) < 0.03, 'two bars keep their proportion');

        await click('Vertical Zoom Out');
        await click('Vertical Zoom Out');
        await settle();
        const zout = await heights();
        for (const [h, i] of big) assert.ok(rel(zout[i], h / Y_ZOOM_STEP) < 0.03, `bar ${i} shrinks by ${Y_ZOOM_STEP}: ${h} -> ${zout[i]}`);

        await click('Reset Horizontal Zoom');
        await settle();
        const reset = await heights();
        for (const [h, i] of big) assert.ok(rel(reset[i], h) < 0.03, `bar ${i} is back at ${h}: ${reset[i]}`);
        assert.deepEqual(errors, [], 'no page errors');
        console.log(`    y-zoom e2e: ${big.length} bars, in x${Y_ZOOM_STEP}, out x${(1 / Y_ZOOM_STEP).toFixed(2)}, reset back`);
    } finally {
        await browser.close();
        await site.close();
    }
}

main().catch((e) => { console.error(e); process.exit(1); });
