/// <reference types="node" />
/// <reference types="bun" />
import { strict as assert } from 'node:assert';
import { chromium, type Page } from 'playwright';
import { freezeClock, noProxy, startTestSite } from './e2e-site';

// ============================================================================
// Browser check of the GEX tab's Levels card (sidebar) and Values table (under the chart), src/use-levels-values-sync.ts.
// Owner 2026-12-07: "levels should not go inside values table, all should be like it was before, but levels must be
// scrolled up if we open values table, so they will be in agreement with values". QQQ fixtures with every level on (Sigma
// and both OPEX rows too), so the sidebar overflows:
// - 1440x900 and 2056x1170: Cursor is the first card of the sidebar, Levels the last. Values closed: the sidebar starts at
//   its top. Values opened: the sidebar Levels card stays, the sidebar slides to its bottom, the Values table has only its
//   value columns, and every Levels row whose Values row is in view shares its top (1 px). Still so after the sidebar
//   scrolls up and down (wheel and scrollbar), after a wheel over Values (it scrolls the sidebar) and after a resize (the
//   sidebar stays at its bottom). The page never scrolls. Values closed again: the sidebar stays where it is, Levels shown
// - 390 px: the Levels card and the Values table side by side, the i-th rows share one top, nothing shifted
// Run: `bun run test:e2e values-levels`.
// ============================================================================

const ALL_LEVELS = JSON.stringify(Object.fromEntries(['netGexPlus', 'netGexMinus', 'sumNetGexPlus', 'sumNetGexMinus', 'maxNetGex', 'minNetGex', 'gammaFlip', 'zeroGex', 'spot', 'maxPain', 'maxAbsGamma', 'sigma', 'opexLow', 'opexHigh'].map((k) => [k, true])));
/** the value columns of the Values table, nothing else */
const VALUE_COLUMNS = 8;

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

interface Pair { id: string; level: number; values: number }
/** Levels rows (and the header) with their Values row, both in view (inside the sidebar and inside the Values box). */
const pairs = (page: Page) => page.evaluate((): Pair[] => {
    const aside = (document.querySelector('[data-gex-sidebar]') as HTMLElement).getBoundingClientRect();
    const box = (document.querySelector('[data-values-box]') as HTMLElement).getBoundingClientRect();
    const inside = (r: DOMRect, b: DOMRect) => r.top >= b.top - 0.5 && r.bottom <= b.bottom + 0.5 && r.height > 0;
    const out: Pair[] = [];
    const head = (document.querySelector('[data-levels-head]') as HTMLElement).getBoundingClientRect();
    const vhead = (document.querySelector('[data-values-box] thead tr') as HTMLElement).getBoundingClientRect();
    // a header kept at the top of a short box (the table shifted up past it) is not in its row, only the rows count then
    const stuck = (document.querySelector('[data-values-box] thead') as HTMLElement).style.transform !== '';
    if (!stuck && inside(head, aside) && inside(vhead, box)) out.push({ id: 'header', level: head.top, values: vhead.top });
    document.querySelectorAll('[data-levels-card] [data-level-row]').forEach((row) => {
        const id = row.getAttribute('data-level-row') ?? '';
        const v = document.querySelector(`[data-values-row="${CSS.escape(id)}"]`);
        if (!v) return;
        const l = row.getBoundingClientRect(), r = v.getBoundingClientRect();
        if (inside(l, aside) && inside(r, box)) out.push({ id, level: l.top, values: r.top });
    });
    return out;
});

async function aligned(page: Page, where: string, minPairs: number): Promise<void> {
    await page.waitForTimeout(250);
    const p = await pairs(page);
    assert.ok(p.length >= minPairs, `${where}: at least ${minPairs} rows in view in both tables (${p.length})`);
    for (const x of p) assert.ok(Math.abs(x.level - x.values) <= 1, `${where}: Levels row ${x.id} and its Values row share one top (${x.level.toFixed(1)} vs ${x.values.toFixed(1)})`);
}

const aside = (page: Page) => page.evaluate(() => {
    const a = document.querySelector('[data-gex-sidebar]') as HTMLElement;
    return { top: a.scrollTop, max: a.scrollHeight - a.clientHeight };
});

async function main(): Promise<void> {
    const site = await startTestSite();
    const browser = await chromium.launch({ args: ['--mute-audio'] });
    const errors: string[] = [];
    try {
        for (const [width, height] of [[1440, 900], [2056, 1170]] as const) {
            const size = `${width}x${height}`;
            const page = await (await browser.newContext({ viewport: { width, height } })).newPage();
            page.on('pageerror', (e) => errors.push(`${size}: ${e.message}`));
            await open(page, site.url, false);

            // ---- Values closed: the sidebar as before, Cursor first, Levels last ----
            const order = await page.evaluate(() => Array.from((document.querySelector('[data-gex-sidebar]') as HTMLElement).children).map((c) =>
                c.querySelector('[data-cursor-list]') ? 'cursor' : c.hasAttribute('data-levels-card') ? 'levels' : 'metrics'));
            assert.deepEqual(order, ['cursor', 'metrics', 'levels'], `${size}: sidebar order`);
            assert.equal(await visible(page, '[data-levels-card]'), 1, `${size}: Values closed, the Levels card`);
            const closed = await aside(page);
            assert.equal(closed.top, 0, `${size}: Values closed, the sidebar starts at its top`);
            assert.ok(closed.max > 26, `${size}: the sidebar overflows with every level on, so the scroll checks mean something (${closed.max} px)`);

            // ---- open Values: the sidebar slides to its bottom, the rows agree ----
            await page.getByRole('button', { name: /Values/ }).first().click();
            await page.waitForTimeout(900);
            assert.equal(await visible(page, '[data-levels-card]'), 1, `${size}: Values open, the sidebar Levels card stays`);
            const opened = await aside(page);
            assert.ok(Math.abs(opened.top - opened.max) <= 1, `${size}: Values open, the sidebar is at its bottom (${opened.top} of ${opened.max})`);
            const cols = await page.evaluate(() => ({
                th: document.querySelectorAll('[data-values-box] thead th').length,
                levelCells: document.querySelectorAll('[data-values-row] [data-cell=level], [data-values-row] [data-cell=strike]').length,
                levelRows: document.querySelectorAll('[data-levels-card] [data-level-row]').length,
                valueRows: document.querySelectorAll('[data-values-row]').length,
            }));
            assert.equal(cols.th, VALUE_COLUMNS, `${size}: the Values table has only its value columns`);
            assert.equal(cols.levelCells, 0, `${size}: no Level or Strike cells in Values`);
            assert.ok(cols.levelRows >= 15 && cols.levelRows === cols.valueRows, `${size}: one Values row per level, Sigma and OPEX included (${cols.levelRows} / ${cols.valueRows})`);
            const labels: Record<string, string> = await page.evaluate(() => {
                const out: Record<string, string> = {};
                document.querySelectorAll('[data-levels-card] [data-level-row]').forEach((e) => { out[e.getAttribute('data-level-row') ?? ''] = (e as HTMLElement).innerText.trim(); });
                return out;
            });
            assert.match(labels['opex:low'] ?? '', /^OPEX Low /, `${size}: the OPEX Low row`);
            assert.ok(Object.keys(labels).some((k) => /^Sigma/.test(labels[k])), `${size}: Sigma rows`);
            await aligned(page, `${size} opened`, 8);

            // ---- the user scrolls the sidebar up and down (wheel), and drags its scrollbar (scrollTop) ----
            const box = await page.locator('[data-gex-sidebar]').boundingBox();
            assert.ok(box, `${size}: the sidebar box`);
            await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
            await page.mouse.wheel(0, -Math.min(120, opened.max));
            await aligned(page, `${size} sidebar wheel up`, 3);
            assert.ok((await aside(page)).top < opened.top, `${size}: the wheel scrolled the sidebar up`);
            await page.mouse.wheel(0, 400);
            await aligned(page, `${size} sidebar wheel down`, 8);
            await page.evaluate(() => { (document.querySelector('[data-gex-sidebar]') as HTMLElement).scrollTop = 0; });
            await aligned(page, `${size} sidebar at its top`, 1);
            await page.evaluate(() => { const a = document.querySelector('[data-gex-sidebar]') as HTMLElement; a.scrollTop = a.scrollHeight; });
            await aligned(page, `${size} sidebar at its bottom again`, 8);

            // ---- a wheel over Values scrolls the sidebar, both follow ----
            const vbox = await page.locator('[data-values-box]').boundingBox();
            assert.ok(vbox, `${size}: the Values box`);
            const beforeWheel = (await aside(page)).top;
            await page.mouse.move(vbox.x + vbox.width / 2, vbox.y + vbox.height / 2);
            await page.mouse.wheel(0, -60);
            await page.waitForTimeout(150);
            assert.ok((await aside(page)).top < beforeWheel, `${size}: a wheel over Values scrolls the sidebar`);
            await aligned(page, `${size} wheel over Values`, 3);
            await page.mouse.wheel(0, 400);

            // ---- resize: still in agreement, the sidebar stays at its bottom ----
            await page.setViewportSize({ width: width - 120, height: height - 80 });
            await page.waitForTimeout(400);
            const shrunk = await aside(page);
            assert.ok(Math.abs(shrunk.top - shrunk.max) <= 1, `${size} resized: the sidebar stays at its bottom (${shrunk.top} of ${shrunk.max})`);
            await aligned(page, `${size} resized`, 3);
            await page.setViewportSize({ width, height });
            await page.waitForTimeout(400);
            await aligned(page, `${size} resized back`, 8);
            const doc = await page.evaluate(() => ({ h: document.documentElement.scrollHeight, inner: window.innerHeight }));
            assert.ok(doc.h <= doc.inner + 1, `${size}: the page does not scroll (${doc.h} > ${doc.inner})`);

            // ---- Values closed: the sidebar stays where it is, Levels shown ----
            const beforeClose = (await aside(page)).top;
            await page.getByRole('button', { name: /Values/ }).first().click();
            await page.waitForTimeout(600);
            assert.equal(await visible(page, '[data-levels-card]'), 1, `${size}: Values closed, the Levels card`);
            assert.ok(Math.abs((await aside(page)).top - beforeClose) <= 1, `${size}: closing Values leaves the sidebar where it was`);
            await page.context().close();
        }

        // ---- phone: both tables, row by row, nothing shifted ----
        for (const scheme of ['light', 'dark'] as const) {
            const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: scheme })).newPage();
            page.on('pageerror', (e) => errors.push(`390 ${scheme}: ${e.message}`));
            await open(page, site.url, false);
            assert.equal(await visible(page, '[data-levels-card]'), 1, `390 ${scheme}: the Levels card`);
            assert.equal(await visible(page, '[data-values-card]'), 1, `390 ${scheme}: the Values table`);
            const rows = await page.evaluate(() => ({
                card: Array.from(document.querySelectorAll('[data-levels-card] [data-level-row]')).map((e) => Math.round(e.getBoundingClientRect().top)),
                vals: Array.from(document.querySelectorAll('[data-values-row]')).map((e) => Math.round(e.getBoundingClientRect().top)),
                shift: (document.querySelector('[data-values-box] table') as HTMLElement).style.transform,
            }));
            assert.equal(rows.shift, '', `390 ${scheme}: the Values table is not shifted on a phone`);
            assert.equal(rows.card.length, rows.vals.length, `390 ${scheme}: as many rows in both`);
            rows.card.forEach((top, i) => assert.ok(Math.abs(top - rows.vals[i]) <= 1, `390 ${scheme}: row ${i} shares one top (${top} vs ${rows.vals[i]})`));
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
