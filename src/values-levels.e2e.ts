/// <reference types="node" />
/// <reference types="bun" />
import { strict as assert } from 'node:assert';
import { chromium, type Page } from 'playwright';
import { freezeClock, noProxy, startTestSite } from './e2e-site';

// ============================================================================
// Browser check of the GEX tab's Levels and Values tables (src/level-rows.ts, owner 2026-12-07: "these two (Levels and
// Values) must be in agreement in this desktop view"). QQQ fixtures with every level on (Sigma and OPEX rows too):
// - 1440x900 and 2056x1100, Values open: no sidebar Levels card, every Values row carries its label, strike and values;
//   after the table body scrolls, a row's Level cell and Net GEX cell still share one top (one table, one scroller); the
//   page does not scroll. Values closed: the sidebar card is back
// - 390 px: the Levels card and the Values table are both there and the i-th rows share one top
// Run: `bun run test:e2e values-levels`.
// ============================================================================

const ALL_LEVELS = JSON.stringify(Object.fromEntries(['netGexPlus', 'netGexMinus', 'sumNetGexPlus', 'sumNetGexMinus', 'maxNetGex', 'minNetGex', 'gammaFlip', 'zeroGex', 'spot', 'maxPain', 'maxAbsGamma', 'sigma', 'opexLow', 'opexHigh'].map((k) => [k, true])));

async function open(page: Page, url: string, valuesOpen: boolean): Promise<void> {
    await noProxy(page);
    await freezeClock(page);
    await page.addInitScript(([v, levels]) => {
        if (localStorage.getItem('gex.valuesOpen.v1') === null) localStorage.setItem('gex.valuesOpen.v1', v);
        if (localStorage.getItem('gex.selectedLevels.v1') === null) localStorage.setItem('gex.selectedLevels.v1', levels);
    }, [valuesOpen ? '1' : '0', ALL_LEVELS] as const);
    await page.goto(url);
    const ticker = page.locator('input[role=combobox]');
    await ticker.fill('QQQ');
    await ticker.press('Enter');
    await page.waitForTimeout(2000);
    await page.getByRole('button', { name: 'GEX', exact: true }).first().click();
    await page.waitForSelector('[data-values-row]', { state: 'attached', timeout: 15_000 });
    await page.waitForTimeout(800);
}

const visible = (page: Page, sel: string) => page.evaluate((s) => Array.from(document.querySelectorAll(s)).filter((e) => (e as HTMLElement).offsetParent !== null).length, sel);

async function main(): Promise<void> {
    const site = await startTestSite();
    const browser = await chromium.launch({ args: ['--mute-audio'] });
    const errors: string[] = [];
    try {
        for (const [width, height] of [[1440, 900], [2056, 1100]] as const) {
            const size = `${width}x${height}`;
            const page = await (await browser.newContext({ viewport: { width, height } })).newPage();
            page.on('pageerror', (e) => errors.push(`${size}: ${e.message}`));
            await open(page, site.url, true);

            assert.equal(await visible(page, '[data-levels-card]'), 0, `${size}: Values open, no sidebar Levels card`);
            const rows = await page.evaluate(() => Array.from(document.querySelectorAll('[data-values-row]')).map((tr) => ({
                id: tr.getAttribute('data-values-row'),
                level: (tr.querySelector('[data-cell=level]') as HTMLElement).innerText.trim(),
                strike: (tr.querySelector('[data-cell=strike]') as HTMLElement).innerText.trim(),
                net: (tr.querySelector('[data-cell=net]') as HTMLElement).innerText.trim(),
                levelShown: (tr.querySelector('[data-cell=level]') as HTMLElement).getBoundingClientRect().width > 0,
            })));
            assert.ok(rows.length >= 15, `${size}: a row per level, Sigma and OPEX included (${rows.length})`);
            for (const r of rows) {
                assert.ok(r.levelShown && r.level.length > 0, `${size}: row ${r.id} shows its label`);
                assert.match(r.strike, /^[\d,]+\.\d\d|^-$/, `${size}: row ${r.id} shows its strike (${r.strike})`);
                assert.ok(r.net.length > 0, `${size}: row ${r.id} shows its Net GEX`);
            }
            assert.ok(rows.some((r) => r.id === 'opex:low' && /^OPEX Low /.test(r.level)), `${size}: the OPEX low row`);
            assert.ok(rows.some((r) => /^Sigma/.test(r.level)), `${size}: Sigma rows`);
            const strikes = rows.map((r) => Number(r.strike.split(' ')[0].replace(/,/g, ''))).filter((n) => Number.isFinite(n));
            assert.deepEqual(strikes, [...strikes].sort((a, b) => b - a), `${size}: highest strike first`);

            // the body scrolls inside (one scroller, sticky header and level columns): cells of a row keep one top
            const scroll = await page.evaluate(() => {
                const box = document.querySelector('[data-values-scroll]') as HTMLElement;
                const before = box.scrollTop;
                box.scrollTop = box.scrollHeight;
                return { scrolls: box.scrollHeight > box.clientHeight + 1, moved: box.scrollTop - before };
            });
            assert.ok(scroll.scrolls && scroll.moved > 0, `${size}: the Values body scrolls inside (${JSON.stringify(scroll)})`);
            await page.waitForTimeout(150);
            const tops = await page.evaluate(() => {
                const box = (document.querySelector('[data-values-scroll]') as HTMLElement).getBoundingClientRect();
                return Array.from(document.querySelectorAll('[data-values-row]')).map((tr) => {
                    const l = (tr.querySelector('[data-cell=level]') as HTMLElement).getBoundingClientRect();
                    const n = (tr.querySelector('[data-cell=net]') as HTMLElement).getBoundingClientRect();
                    return { id: tr.getAttribute('data-values-row'), level: Math.round(l.top), net: Math.round(n.top), inView: l.bottom > box.top && l.top < box.bottom };
                }).filter((r) => r.inView);
            });
            for (const t of tops) assert.ok(Math.abs(t.level - t.net) <= 1, `${size}: row ${t.id} label and Net GEX share one top after the scroll (${t.level} vs ${t.net})`);
            // the header stays on top of the scrolled body
            const head = await page.evaluate(() => {
                const box = (document.querySelector('[data-values-scroll]') as HTMLElement).getBoundingClientRect();
                const th = (document.querySelector('[data-values-scroll] thead th') as HTMLElement).getBoundingClientRect();
                return Math.round(th.top - box.top);
            });
            assert.ok(Math.abs(head) <= 1, `${size}: the header row stays at the top of the scrolled table (${head})`);
            const page2 = await page.evaluate(() => ({ h: document.documentElement.scrollHeight, inner: window.innerHeight }));
            assert.ok(page2.h <= page2.inner + 1, `${size}: the page does not scroll (${page2.h} > ${page2.inner})`);

            // Values closed: the sidebar card is back
            await page.getByRole('button', { name: /Values/ }).first().click();
            await page.waitForTimeout(500);
            assert.equal(await visible(page, '[data-levels-card]'), 1, `${size}: Values closed, the sidebar Levels card is back`);
            await page.context().close();
        }

        // ---- phone: both tables, row by row ----
        for (const scheme of ['light', 'dark'] as const) {
            const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: scheme })).newPage();
            page.on('pageerror', (e) => errors.push(`390 ${scheme}: ${e.message}`));
            await open(page, site.url, false);
            assert.equal(await visible(page, '[data-levels-card]'), 1, `390 ${scheme}: the Levels card`);
            assert.equal(await visible(page, '[data-values-card]'), 1, `390 ${scheme}: the Values table`);
            const pairs = await page.evaluate(() => {
                const card = Array.from(document.querySelectorAll('[data-levels-card] [data-level-row]')).map((e) => Math.round(e.getBoundingClientRect().top));
                const vals = Array.from(document.querySelectorAll('[data-values-row]')).map((e) => Math.round((e.querySelector('[data-cell=net]') as HTMLElement).getBoundingClientRect().top));
                const levelCols = Array.from(document.querySelectorAll('[data-values-row] [data-cell=level]')).filter((e) => (e as HTMLElement).getBoundingClientRect().width > 0).length;
                return { card, vals, levelCols };
            });
            assert.equal(pairs.levelCols, 0, `390 ${scheme}: the Level column of Values is hidden on a phone`);
            assert.equal(pairs.card.length, pairs.vals.length, `390 ${scheme}: as many rows in both`);
            pairs.card.forEach((top, i) => assert.ok(Math.abs(top - pairs.vals[i]) <= 1, `390 ${scheme}: row ${i} shares one top (${top} vs ${pairs.vals[i]})`));
            await page.context().close();
        }
        assert.deepEqual(errors, [], 'no page errors');
        console.log('values-levels e2e: ok');
    } finally {
        await browser.close();
        site.close();
    }
}

main().catch((err: unknown) => {
    console.error(err);
    process.exitCode = 1;
});
