/// <reference types="node" />
/// <reference types="bun" />
import { strict as assert } from 'node:assert';
import { chromium } from 'playwright';
import { freezeClock, noProxy, startTestSite } from './e2e-site';

// ============================================================================
// Browser check of dragging the axes of the GEX chart (TradingView way): both value axes stretch and squeeze the bars, the
// strike axis changes how many strikes are in view, a double click resets only its axis, Escape cancels, a finger works too,
// and Move Up / Move Down say why they are off. Run: `bun run test:e2e axis-drag`.
// ============================================================================

async function main(): Promise<void> {
    const site = await startTestSite();
    const browser = await chromium.launch({ args: ['--mute-audio'] });
    try {
        const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, hasTouch: true });
        const page = await context.newPage();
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
        await page.waitForTimeout(1000);

        const settle = () => page.waitForTimeout(600);
        const width = async () => {
            const [a, b] = (await page.locator('[data-x-domain]').getAttribute('data-x-domain'))!.split(',').map(Number);
            return b - a;
        };
        // the drawn height of a middling bar, one that is not cut at the plot edge after a stretch
        const bars = () => page.locator('.recharts-bar-rectangle path').evaluateAll((els) => els.map((e) => {
            const r = e.getBoundingClientRect();
            return [Math.round(r.x + r.width / 2), r.height] as [number, number];
        }));
        const start = await bars();
        const probe = start.filter(([, h]) => h > 4).sort((a, b) => a[1] - b[1])[0];
        assert.ok(probe, 'a bar to measure');
        const barH = async () => (await bars()).find(([x]) => x === probe[0])?.[1] ?? 0;
        const center = async (name: string) => {
            const b = (await page.locator(`[data-axis-drag="${name}"]`).boundingBox())!;
            return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
        };
        const drag = async (name: string, dx: number, dy: number, escape = false) => {
            const c = await center(name);
            await page.mouse.move(c.x, c.y);
            await page.mouse.down();
            for (let i = 1; i <= 5; i++) await page.mouse.move(c.x + (dx * i) / 5, c.y + (dy * i) / 5);
            if (escape) { await page.waitForTimeout(50); await page.keyboard.press('Escape'); await page.mouse.move(c.x + dx * 1.2, c.y + dy * 1.2); }
            await page.mouse.up();
            await settle();
        };
        const near = (x: number, y: number, what: string) => assert.ok(Math.abs(x - y) / y < 0.05, `${what}: ${x}, expected ${y}`);
        const w0 = await width();
        const up = page.locator('[data-y-pan="up"]');
        assert.ok(await up.isDisabled(), 'Move Up is off before the chart is stretched');
        await up.locator('xpath=..').hover();
        await page.getByText('first drag the value axis up').first().waitFor({ timeout: 3000 });

        for (const side of ['y-left', 'y-right']) {
            await drag(side, 0, -100);
            near(await barH(), probe[1] * Math.SQRT2, `${side} dragged up stretches`);
            assert.ok(await up.isEnabled() || await page.locator('[data-y-pan="down"]').isEnabled(), 'the chart can be moved now');
            near(await width(), w0, `${side}: the strikes stay`);
            const c = await center(side);
            await page.mouse.dblclick(c.x, c.y);
            await settle();
            near(await barH(), probe[1], `${side} double click resets`);
            await drag(side, 0, 100);
            near(await barH(), probe[1] / Math.SQRT2, `${side} dragged down squeezes`);
            await drag(side, 0, -100);
            near(await barH(), probe[1], `${side} dragged back`);
            await drag(side, 0, -80, true);
            near(await barH(), probe[1], `${side}: Escape cancels`);
        }

        await drag('x', -100, 0);
        near(await width(), w0 / Math.SQRT2, 'strike axis dragged left shows fewer strikes');
        await drag('x', 60, 0, true);
        near(await width(), w0 / Math.SQRT2, 'strike axis: Escape cancels');
        await drag('y-left', 0, -100);
        const c = await center('x');
        await page.mouse.dblclick(c.x, c.y);
        await settle();
        near(await width(), w0, 'strike axis double click resets the strikes');
        near(await barH(), probe[1] * Math.SQRT2, 'and leaves the vertical zoom alone');
        await drag('x', 100, 0);
        assert.ok(await width() > w0 * 1.3, 'strike axis dragged right shows more strikes');
        await page.getByRole('button', { name: 'Reset Horizontal Zoom', exact: true }).click();
        await page.waitForTimeout(1000);
        near(await width(), w0, 'Reset: strikes');
        near(await barH(), probe[1], 'Reset: height');

        const cdp = await context.newCDPSession(page);
        const finger = async (name: string, dx: number, dy: number) => {
            const p = await center(name);
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...p, id: 0 }] });
            for (let i = 1; i <= 5; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: p.x + (dx * i) / 5, y: p.y + (dy * i) / 5, id: 0 }] });
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
            await settle();
        };
        await finger('x', -100, 0);
        near(await width(), w0 / Math.SQRT2, 'a finger on the strike axis');
        await finger('x', 100, 0);
        await finger('y-left', 0, -100);
        near(await barH(), probe[1] * Math.SQRT2, 'a finger on the value axis');
        assert.deepEqual(errors, [], 'no page errors');
        console.log('    axis-drag e2e: both value axes, strike axis, double click, Escape, finger');
    } finally {
        await browser.close();
        await site.close();
    }
}

main().catch((e) => { console.error(e); process.exit(1); });
