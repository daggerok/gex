/// <reference types="node" />
/// <reference types="bun" />
import { strict as assert } from 'node:assert';
import { chromium } from 'playwright';
import { freezeClock, noProxy, startTestSite } from './e2e-site';

// ============================================================================
// Browser check of the OPEX Low and OPEX High levels (src/opex.ts, owner 2026-12-07: two levels with their own colours) on
// the frozen SPY fixtures (candles up to 2026-10-30, the last OPEX day 2026-10-16, the next 2026-11-20): both chips are on
// by default; on the Chart OPEX Low draws the low (and the older unswept lows), OPEX High the high, each switched off on its
// own, the verticals stay while either is on; the chip tooltips state their own side; the monthly expiration chip carries
// "OPEX", the quarterly one "3W"; on the GEX tab and the Board each chip removes only its own line or mark.
// Run: `bun run test:e2e opex`.
// ============================================================================

const LOW_COLOR = '#65a30d';
const HIGH_COLOR = '#0891b2';

async function main(): Promise<void> {
    const site = await startTestSite();
    const browser = await chromium.launch({ args: ['--mute-audio'] });
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const chart = page.locator('[data-last-bar]');
    const data = async (name: string) => chart.getAttribute(name);
    const lowChip = page.getByRole('button', { name: /^OPEX Low/ }).first();
    const highChip = page.getByRole('button', { name: /^OPEX High/ }).first();
    const tab = async (name: string) => {
        await page.getByRole('button', { name, exact: true }).first().click();
        await page.waitForTimeout(1500);
    };
    const tipOf = async (chip: typeof lowChip) => {
        await chip.hover();
        await page.waitForTimeout(400);
        const text = await page.locator(`[id="${await chip.getAttribute('aria-describedby')}"]`).innerText();
        await page.mouse.move(700, 600);
        return text;
    };
    const gexLines = (color: string) => page.locator(`.recharts-reference-line line[stroke="${color}"]`).count();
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

        // ---- Chart: both chips on by default, two colours, the marks and the next OPEX ----
        await tab('Chart');
        await page.waitForTimeout(500);
        assert.deepEqual([await lowChip.getAttribute('aria-pressed'), await highChip.getAttribute('aria-pressed')], ['true', 'true'], 'OPEX Low and OPEX High are on by default');
        const colorOf = (chip: typeof lowChip) => chip.locator('input[type=color]').inputValue();
        assert.deepEqual([await colorOf(lowChip), await colorOf(highChip)], [LOW_COLOR, HIGH_COLOR], 'each chip has its own colour');
        const lows = Number(await data('data-opex-low'));
        assert.ok(lows >= 1, `the low of the last OPEX day (and older unswept lows) is drawn (${lows})`);
        assert.equal(await data('data-opex-high'), '1', 'the high of the last OPEX day is drawn');
        const marks = Number(await data('data-opex-marks'));
        assert.ok(marks >= 12, `a vertical at every OPEX day of a year of candles plus the next one (${marks})`);
        assert.equal(await data('data-opex-next'), '2026-11-20', 'the next OPEX day');

        // ---- each chip's tooltip states its own side and the next OPEX ----
        const lowTip = await tipOf(lowChip);
        assert.match(lowTip, /OPEX low [\d.]+ \(Oct 16, [+-][\d.]+%\)/, `the low with its day and change (${lowTip})`);
        assert.match(lowTip, /within 5 sessions \d+ of \d+; any (red )?day's low: [\d.]+% and [\d.]+%/, 'the counts next to the base');
        assert.match(lowTip, /Next OPEX Nov 20, in \d+ sessions/, 'the next OPEX day');
        assert.doesNotMatch(lowTip, /OPEX high/, 'the low chip does not repeat the high');
        const highTip = await tipOf(highChip);
        assert.match(highTip, /OPEX high [\d.]+ \(Oct 16/, `the high with its day (${highTip})`);
        assert.doesNotMatch(highTip, /OPEX low/, 'the high chip does not repeat the low');

        // ---- switched off one by one: each removes only its own lines, the verticals stay while either is on ----
        await highChip.click();
        await page.waitForTimeout(300);
        assert.deepEqual([await data('data-opex-low'), await data('data-opex-high'), await data('data-opex-marks')], [String(lows), '0', String(marks)], 'High off: the low lines and the verticals stay');
        await lowChip.click();
        await page.waitForTimeout(300);
        assert.deepEqual([await data('data-opex-lines'), await data('data-opex-marks')], ['0', '0'], 'both off: nothing drawn');
        await highChip.click();
        await page.waitForTimeout(300);
        assert.deepEqual([await data('data-opex-low'), await data('data-opex-high'), await data('data-opex-marks')], ['0', '1', String(marks)], 'High alone: its line and the verticals');
        await lowChip.click();
        await page.waitForTimeout(300);
        assert.equal(await data('data-opex-high'), '1', 'both on again');

        // ---- GEX tab: the two Levels rows (whatever is on), a line per chip in its own colour ----
        await tab('GEX');
        assert.equal(await page.locator('[data-levels-card] [data-opex-row="opex:low"]').count(), 1, 'the OPEX low row');
        assert.equal(await page.locator('[data-levels-card] [data-opex-row="opex:high"]').count(), 1, 'the OPEX high row');
        assert.ok((await gexLines(LOW_COLOR)) >= 1 && (await gexLines(HIGH_COLOR)) >= 1, 'an OPEX low and an OPEX high line on the GEX chart');
        await lowChip.click();
        await page.waitForTimeout(400);
        assert.deepEqual([await gexLines(LOW_COLOR), (await gexLines(HIGH_COLOR)) >= 1], [0, true], 'Low off on the GEX chart: only the high line');
        await lowChip.click();
        await page.waitForTimeout(400);

        // ---- Board: each chip marks its own rows ----
        await tab('Board');
        const board = () => page.locator('[data-board]').innerText();
        assert.match(await board(), /OPEX low/, 'the Board marks the OPEX low row');
        assert.match(await board(), /OPEX high/, 'the Board marks the OPEX high row');
        await highChip.click();
        await page.waitForTimeout(400);
        assert.doesNotMatch(await board(), /OPEX high/, 'High off: no OPEX high mark on the Board');
        assert.match(await board(), /OPEX low/, 'High off: the low mark stays');
        await highChip.click();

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
