/// <reference types="node" />
/// <reference types="bun" />
import { strict as assert } from 'node:assert';
import { chromium, type Browser, type Page } from 'playwright';
import { BAR_GAP_SHARE } from './bar-width';
import { freezeClock, noProxy, startTestSite, zoomSettled } from './e2e-site';
import { WHEEL_EXP_PER_PX, ZOOM_STEP_FACTOR } from './zoom-smooth';

// ============================================================================
// Browser check of the smooth GEX zoom and the bar width. The QQQ fixture has adjusted strikes 0.22 below every 5-point
// strike (204.78, 209.78, ...), the case where recharts made every bar a sliver. Checks: bars fill 0.9 of the regular
// strike step and change continuously with the zoom, a step multiplies the width by 1.12 and glides, fast clicks build
// on the target, the trackpad and a wheel notch zoom around the cursor, the arrows move a tenth of the view, the zoom is
// saved and the reset glides back, prefers-reduced-motion jumps. Run: `bun run test:e2e zoom-smooth`.
// ============================================================================

const BAR_SHARE = 1 - BAR_GAP_SHARE; // the share of a strike step a bar fills
const rel = (x: number, y: number) => Math.abs(x - y) / Math.max(Math.abs(y), 1e-12);

async function openQqq(browser: Browser, url: string, reducedMotion: 'reduce' | 'no-preference'): Promise<{ page: Page; errors: string[] }> {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, reducedMotion });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await noProxy(page);
    await freezeClock(page);
    await page.goto(url);
    const ticker = page.locator('input[role=combobox]');
    await ticker.fill('QQQ');
    await page.waitForTimeout(300);
    await ticker.press('Escape'); // close the suggestions so Enter loads exactly QQQ
    await ticker.press('Enter');
    await page.waitForTimeout(2500);
    await page.getByRole('button', { name: 'GEX' }).first().click();
    await page.locator('[data-bar-px]').first().waitFor({ timeout: 15000 });
    await zoomSettled(page);
    return { page, errors };
}

async function main(): Promise<void> {
    const site = await startTestSite();
    const browser = await chromium.launch({ args: ['--mute-audio'] });
    try {
        const { page, errors } = await openQqq(browser, site.url, 'no-preference');
        const dom = () => zoomSettled(page);
        // the same measure as the app (getBoundingClientRect); Playwright's boundingBox of this SVG line reads 1 px wider (837 against 836)
        const plotPx = () => page.locator('.recharts-xAxis .recharts-cartesian-axis-line').first().evaluate((el) => el.getBoundingClientRect().width);
        const barPx = async () => Number(await page.locator('[data-bar-px]').first().getAttribute('data-bar-px'));
        const barWidths = () => page.locator('.recharts-bar-rectangle path').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width));
        const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
        // Records every new data-x-domain value with its time, and the time of the last click or wheel event
        const record = () => page.evaluate(() => {
            const w = window as unknown as { __zoomSeen: Array<[number, string]>; __zoomInput: number; __zoomHooked?: boolean; __zoomLoop?: number };
            w.__zoomSeen = [];
            w.__zoomInput = 0;
            if (!w.__zoomHooked) {
                w.__zoomHooked = true;
                const mark = () => { w.__zoomInput = performance.now(); };
                document.addEventListener('click', mark, true);
                document.addEventListener('wheel', mark, true);
            }
            if (w.__zoomLoop) cancelAnimationFrame(w.__zoomLoop);
            let last = '';
            const loop = () => {
                const v = document.querySelector('[data-x-domain]')?.getAttribute('data-x-domain') ?? '';
                if (v !== last) { last = v; w.__zoomSeen.push([performance.now(), v]); }
                w.__zoomLoop = requestAnimationFrame(loop);
            };
            loop();
        });
        const seen = () => page.evaluate(() => {
            const w = window as unknown as { __zoomSeen: Array<[number, string]>; __zoomInput: number };
            const widths = w.__zoomSeen.map(([, v]) => { const [a, b] = v.split(',').map(Number); return b - a; });
            const glideMs = w.__zoomSeen.length ? w.__zoomSeen[w.__zoomSeen.length - 1][0] - w.__zoomInput : 0;
            return { widths, glideMs, count: w.__zoomSeen.length };
        });

        // 1. Bars: 0.9 of the regular strike step (1 for QQQ), not of the 0.22 gap of the adjusted strikes
        for (let i = 0; i < 6; i++) await click('Horizontal Zoom In');
        let [a, b] = await dom();
        let px = await plotPx();
        const expected = (BAR_SHARE * px) / (b - a);
        assert.ok(Math.abs((await barPx()) - expected) < 0.01, `bar width ${await barPx()} is 0.9 of a strike step (${expected})`);
        const widths = (await barWidths()).filter((w) => w > 0).sort((x, y) => x - y);
        assert.ok(widths.length > 10, `bars are drawn (${widths.length})`);
        const median = widths[Math.floor(widths.length / 2)];
        assert.ok(Math.abs(median - expected) < 0.6, `drawn bars are ${median} px wide, expected ${expected}`);
        assert.ok(median >= 3 * ((BAR_SHARE * 0.22 * px) / (b - a)), 'bars are much wider than the old width from the 0.22 gap');

        // 2. No jump: each zoom step makes the bars 1.12 times wider
        let prevBar = await barPx();
        for (let i = 0; i < 3; i++) {
            await click('Horizontal Zoom In');
            await dom();
            const now = await barPx();
            assert.ok(rel(now / prevBar, ZOOM_STEP_FACTOR) < 0.01, `step ${i + 1}: bars ${prevBar} -> ${now} px, ${ZOOM_STEP_FACTOR} times wider`);
            prevBar = now;
        }

        // 3. A step glides: the width grows frame by frame to 1.12 times, around the middle
        [a, b] = await dom();
        await record();
        await click('Horizontal Zoom Out');
        let [a2, b2] = await dom();
        let s = await seen();
        assert.ok(s.glideMs >= 150, `zoom out glides (${Math.round(s.glideMs)} ms, ${s.count} frames)`);
        for (let i = 1; i < s.widths.length; i++) assert.ok(s.widths[i] >= s.widths[i - 1] - 1e-9, 'the width never shrinks while zooming out');
        assert.ok(rel(b2 - a2, ZOOM_STEP_FACTOR * (b - a)) < 1e-6, `zoom out is ${ZOOM_STEP_FACTOR} x (${b2 - a2} vs ${b - a})`);
        assert.ok(Math.abs((a2 + b2) / 2 - (a + b) / 2) < 1e-6 * (b - a), 'around the middle');

        // 4. Three fast clicks build on the target: (1 / factor)^3
        [a, b] = [a2, b2];
        for (let i = 0; i < 3; i++) await click('Horizontal Zoom In');
        [a2, b2] = await dom();
        assert.ok(rel(b2 - a2, (b - a) / ZOOM_STEP_FACTOR ** 3) < 1e-6, `three fast clicks leave 1/factor^3 of the width (${(b2 - a2) / (b - a)})`);

        // 5. Trackpad: a small wheel delta zooms at once around the cursor
        // measured like the app does (getBoundingClientRect): Playwright's boundingBox of the SVG line differs by a fraction of a px
        const axis = await page.locator('.recharts-xAxis .recharts-cartesian-axis-line').first().evaluate((el) => { const r = el.getBoundingClientRect(); return { x: r.left, width: r.width }; });
        assert.ok(axis.width > 0, 'axis line');
        const box = await page.locator('.recharts-wrapper').first().boundingBox();
        assert.ok(box, 'chart box');
        // a whole pixel: the browser hands the wheel event an integer clientX
        const mx = Math.round(axis.x + 0.25 * axis.width);
        const f = (mx - axis.x) / axis.width;
        const my = box.y + box.height / 3;
        await page.mouse.move(mx, my);
        [a, b] = await dom();
        await page.mouse.wheel(0, 10);
        [a2, b2] = await dom();
        assert.ok(rel(b2 - a2, (b - a) * 2 ** (-10 * WHEEL_EXP_PER_PX)) < 1e-6, `trackpad zoom factor (${(b2 - a2) / (b - a)})`);
        const fa = (a2 - a) / ((b - a) - (b2 - a2)); // the share of the range that stayed put
        assert.ok(Math.abs(a2 + f * (b2 - a2) - (a + f * (b - a))) < 1e-6 * (b - a), `the strike under the cursor stays put (anchor at ${fa}, mouse at ${f})`);

        // 6. A wheel notch glides, around the cursor
        [a, b] = [a2, b2];
        await record();
        await page.mouse.wheel(0, 100);
        [a2, b2] = await dom();
        s = await seen();
        assert.ok(rel(b2 - a2, (b - a) * 2 ** (-100 * WHEEL_EXP_PER_PX)) < 1e-6, `wheel notch factor (${(b2 - a2) / (b - a)})`);
        assert.ok(Math.abs(a2 + f * (b2 - a2) - (a + f * (b - a))) < 1e-6 * (b - a), 'a notch keeps the strike under the cursor');
        assert.ok(s.glideMs >= 150, `a wheel notch glides (${Math.round(s.glideMs)} ms)`);

        // 7. Move Right: the chart moves right by a tenth of the view, the window to lower strikes
        [a, b] = [a2, b2];
        await click('Move Right');
        [a2, b2] = await dom();
        assert.ok(Math.abs(a - a2 - 0.1 * (b - a)) < 1e-6 * (b - a), `a pan step is a tenth of the view (${(a - a2) / (b - a)})`);
        assert.ok(rel(b2 - a2, b - a) < 1e-9, 'a pan keeps the width');

        // 8. Saved: the target lands in the browser storage (only this key is read, nothing is cleared)
        await page.waitForTimeout(400);
        const saved = await page.evaluate(() => (JSON.parse(localStorage.getItem('gex.chartZoom.v2') ?? '{}') as Record<string, [number, number]>).QQQ);
        assert.ok(saved && Math.abs(saved[0] - a2) < 1e-9 && Math.abs(saved[1] - b2) < 1e-9, `saved zoom ${JSON.stringify(saved)} equals the view ${a2},${b2}`);

        // 9. Reset glides back to the full range and forgets the zoom
        await record();
        await click('Reset Horizontal Zoom');
        await dom();
        s = await seen();
        assert.ok(s.glideMs >= 250, `the reset glides (${Math.round(s.glideMs)} ms)`);
        assert.ok(await page.getByRole('button', { name: 'Reset Horizontal Zoom', exact: true }).isDisabled(), 'reset is disabled at the full range');
        await page.waitForTimeout(400);
        const afterReset = await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('gex.chartZoom.v2') ?? '{}') as Record<string, unknown>));
        assert.ok(!afterReset.includes('QQQ'), 'the reset forgets the saved QQQ zoom');
        assert.deepEqual(errors, [], 'no page errors');
        await page.close();

        // 10. prefers-reduced-motion: a step jumps, no frame in between
        const reduced = await openQqq(browser, site.url, 'reduce');
        const rp = reduced.page;
        await rp.evaluate(() => {
            const w = window as unknown as { __seen: string[] };
            w.__seen = [];
            let last = '';
            const loop = () => {
                const v = document.querySelector('[data-x-domain]')?.getAttribute('data-x-domain') ?? '';
                if (v !== last) { last = v; w.__seen.push(v); }
                requestAnimationFrame(loop);
            };
            loop();
        });
        await rp.getByRole('button', { name: 'Horizontal Zoom In', exact: true }).click();
        await zoomSettled(rp);
        const values = await rp.evaluate(() => (window as unknown as { __seen: string[] }).__seen);
        assert.equal(values.length, 2, `reduced motion: the range before and the final one only (${values.length} values)`);
        assert.deepEqual(reduced.errors, [], 'no page errors with reduced motion');
        console.log('zoom smooth e2e: ok');
    } finally {
        await browser.close();
        site.close();
    }
}

main().catch((err: unknown) => {
    console.error(err);
    process.exitCode = 1;
});
