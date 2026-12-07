/// <reference types="node" />
/// <reference types="bun" />
import { strict as assert } from 'node:assert';
import { chromium } from 'playwright';
import { freezeClock, noProxy, startTestSite } from './e2e-site';

// ============================================================================
// Browser check of the OPEX level (src/opex.ts, owner 2026-12-07) on the frozen SPY fixtures (candles up to 2026-10-30,
// the last OPEX day 2026-10-16, the next 2026-11-20): the `opex` chip is on by default and draws the low and the high on
// the Chart with a vertical mark at every OPEX day of the candles and one at the next OPEX; switched off, nothing is drawn;
// the monthly expiration chip carries "OPEX", the quarterly one "3W"; the GEX tab's Levels table has the two OPEX rows and
// its chart a line in the OPEX colour; the Board marks a row "OPEX". Run: `bun run test:e2e opex`.
// ============================================================================

const OPEX_COLOR = '#a3e635';

async function main(): Promise<void> {
    const site = await startTestSite();
    const browser = await chromium.launch({ args: ['--mute-audio'] });
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const chart = page.locator('[data-last-bar]');
    const data = async (name: string) => chart.getAttribute(name);
    try {
        await noProxy(page);
        await freezeClock(page); // the fixtures' expirations are still listed (2026-11-20 is the monthly OPEX)
        await page.goto(site.url);
        const ticker = page.locator('input[role=combobox]');
        await ticker.fill('SPY');
        await ticker.press('Enter');
        await page.waitForTimeout(2500);

        // ---- expiration chips: OPEX on the monthly, 3W on the quarterly, nothing on a weekly ----
        assert.equal(await page.locator('[data-exp-chip="2026-11-20"]').getAttribute('data-exp-opex'), 'OPEX', 'the monthly expiration is marked OPEX');
        assert.equal(await page.locator('[data-exp-chip="2026-12-18"]').getAttribute('data-exp-opex'), '3W', 'the quarterly one is marked 3W');
        assert.equal(await page.locator('[data-exp-chip="2026-11-13"]').getAttribute('data-exp-opex'), null, 'a weekly has no mark');
        assert.match((await page.locator('[data-exp-chip="2026-11-20"]').getAttribute('aria-label')) ?? '', /Monthly OPEX/, 'the mark is in its name');

        // ---- Chart: the chip is on by default, two lines, the marks and the next OPEX ----
        await page.getByRole('button', { name: 'Chart' }).first().click();
        await page.waitForTimeout(2000);
        const chip = page.getByRole('button', { name: /^OPEX/ }).first();
        assert.equal(await chip.getAttribute('aria-pressed'), 'true', 'the OPEX level is on by default');
        assert.equal(await data('data-opex-lines'), '2', 'the low and the high of the last OPEX day are drawn');
        const marks = Number(await data('data-opex-marks'));
        assert.ok(marks >= 12, `a vertical at every OPEX day of a year of candles plus the next one (${marks})`);
        assert.equal(await data('data-opex-next'), '2026-11-20', 'the next OPEX day');

        // ---- the chip's tooltip states the counts next to the base ----
        await chip.hover();
        await page.waitForTimeout(400);
        const tipId = await chip.getAttribute('aria-describedby');
        const tip = await page.locator(`[id="${tipId}"]`).innerText();
        assert.match(tip, /OPEX low [\d.]+ \(Oct 16, [+-][\d.]+%\)/, `the low with its day and change (${tip})`);
        assert.match(tip, /within 5 sessions \d+ of \d+; any (red )?day's low: [\d.]+% and [\d.]+%/, 'the counts next to the base');
        assert.match(tip, /Next OPEX Nov 20, in \d+ sessions/, 'the next OPEX day');
        await page.mouse.move(700, 600);

        // ---- switched off: no lines, no marks; on again: back ----
        await chip.click();
        await page.waitForTimeout(300);
        assert.deepEqual([await data('data-opex-lines'), await data('data-opex-marks')], ['0', '0'], 'off: nothing drawn');
        await chip.click();
        await page.waitForTimeout(300);
        assert.equal(await data('data-opex-lines'), '2', 'on again: drawn');

        // ---- GEX tab: the two rows of the Levels table and a line in the OPEX colour ----
        await page.getByRole('button', { name: 'GEX', exact: true }).first().click();
        await page.waitForTimeout(2000);
        assert.equal(await page.locator('[data-levels-card] [data-opex-row="opex:low"]').count(), 1, 'the OPEX low row');
        assert.equal(await page.locator('[data-levels-card] [data-opex-row="opex:high"]').count(), 1, 'the OPEX high row');
        assert.ok((await page.locator(`.recharts-reference-line line[stroke="${OPEX_COLOR}"]`).count()) >= 1, 'an OPEX line on the GEX chart');

        // ---- Board: a row of the Levels column says OPEX ----
        await page.getByRole('button', { name: 'Board', exact: true }).first().click();
        await page.waitForTimeout(2000);
        assert.match(await page.locator('[data-board]').innerText(), /OPEX (low|high)/, 'the Board marks the OPEX rows');

        assert.deepEqual(errors, [], 'no page errors');
        console.log('opex e2e: ok');
    } finally {
        await browser.close();
        site.close();
    }
}

main().catch((err: unknown) => {
    console.error(err);
    process.exitCode = 1;
});
