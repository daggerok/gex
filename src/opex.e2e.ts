/// <reference types="node" />
/// <reference types="bun" />
import { strict as assert } from 'node:assert';
import { chromium, type Locator, type Page } from 'playwright';
import { freezeClock, noProxy, startTestSite } from './e2e-site';

// ============================================================================
// Browser check of the OPEX Low and OPEX High levels (src/opex.ts, owner 2026-12-07: two levels with their own colours) on
// the frozen SPY fixtures (candles up to 2026-10-30, the last OPEX day 2026-10-16, the next 2026-11-20): both chips are on
// by default; on the Chart OPEX Low draws every OPEX low as a segment from its candle, OPEX High every high, each switched
// off on its own, hovering a segment shows its day, price and when it was taken, the verticals stay while either is on; the chip tooltips state their own side; the monthly expiration chip carries
// "OPEX", the quarterly one "3W"; on the GEX tab and the Board each chip removes only its own line or mark.
// Run: `bun run test:e2e opex`.
// ============================================================================

const LOW_COLOR = '#dc2626';
const HIGH_COLOR = '#0891b2';

/** Hovers the middle of the longest OPEX segment on screen (data-opex-spans: `id x0 x1 y` per drawn segment) and returns the hover text. */
async function findHover(page: Page, chart: Locator): Promise<string> {
    const box = (await chart.boundingBox())!;
    const spans = ((await chart.getAttribute('data-opex-spans')) ?? '').split(';').filter(Boolean).map((t) => t.split(' ')).map(([id, x0, x1, y]) => ({ id, x0: +x0, x1: +x1, y: +y }));
    const s = spans.sort((a, b) => (b.x1 - b.x0) - (a.x1 - a.x0))[0];
    if (!s) return '';
    await page.mouse.move(box.x + (s.x0 + s.x1) / 2, box.y + s.y);
    await page.waitForTimeout(150);
    return (await chart.getAttribute('data-opex-hover')) ?? '';
}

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
        // a segment per OPEX day and side (owner 2026-12-07: "where is data for Mar/Apr OPEX lows/high?"): not taken to the
        // right edge, taken up to the candle that took it; axis labels on at most 3 not taken per side
        const marks = Number(await data('data-opex-marks'));
        assert.ok(marks >= 12, `a vertical at every OPEX day of a year of candles plus the next one (${marks})`);
        const lows = Number(await data('data-opex-low'));
        assert.equal(lows, marks - 1, `an OPEX low segment for every OPEX day (${lows})`);
        assert.equal(await data('data-opex-high'), String(lows), 'and an OPEX high segment');
        const open = Number(await data('data-opex-open'));
        const taken = Number(await data('data-opex-taken'));
        assert.equal(open + taken, 2 * lows, `each segment is taken or not (${open} + ${taken})`);
        // (the frozen SPY candles of 2026-10-30 have traded beyond every OPEX low and high; segments not taken are unit-tested)
        assert.ok(taken >= 1, `taken segments on a year of SPY candles (${open} not taken, ${taken} taken)`);
        const labels = Number(await data('data-opex-labels'));
        assert.ok(labels <= Math.min(open, 6), `axis labels only on segments not taken, 3 per side at most (${labels})`);
        assert.equal(await data('data-opex-next'), '2026-11-20', 'the next OPEX day');
        assert.equal(await data('data-opex-dash'), '2,4', 'the OPEX segments are dotted');

        // ---- hover: the crosshair on a segment shows its day, price and state ----
        const hover = await findHover(page, chart);
        assert.match(hover, /^OPEX (Low|High) [A-Z][a-z]{2} \d{1,2}\nprice: [\d,]+\.\d\d\nsessions: \d+\ntaken: (no|[A-Z][a-z]{2} \d{1,2})$/, `the hover text, one fact per line (${hover})`);
        assert.equal(await page.locator('[data-opex-hover-text]').innerText(), hover, 'the text is shown by the pointer');
        await page.mouse.move(5, 5);

        // ---- each chip's tooltip states its own side and the next OPEX ----
        const lowTip = await tipOf(lowChip);
        assert.match(lowTip, /OPEX Low [\d.]+ \(Oct 16, [+-][\d.]+%\)/, `the low with its day and change (${lowTip})`);
        assert.match(lowTip, /within 5 sessions \d+ of \d+; any (red )?day's low: [\d.]+% and [\d.]+%/, 'the counts next to the base');
        assert.match(lowTip, /Next OPEX Nov 20, in \d+ sessions/, 'the next OPEX day');
        assert.doesNotMatch(lowTip, /OPEX High/, 'the low chip does not repeat the high');
        const highTip = await tipOf(highChip);
        assert.match(highTip, /OPEX High [\d.]+ \(Oct 16/, `the high with its day (${highTip})`);
        assert.doesNotMatch(highTip, /OPEX Low/, 'the high chip does not repeat the low');

        // ---- switched off one by one: each removes only its own lines, the verticals stay while either is on ----
        await highChip.click();
        await page.waitForTimeout(300);
        assert.deepEqual([await data('data-opex-low'), await data('data-opex-high'), await data('data-opex-marks')], [String(lows), '0', String(marks)], 'High off: the low segments and the verticals stay');
        await lowChip.click();
        await page.waitForTimeout(300);
        assert.deepEqual([await data('data-opex-open'), await data('data-opex-taken'), await data('data-opex-labels'), await data('data-opex-marks')], ['0', '0', '0', '0'], 'both off: nothing drawn');
        await highChip.click();
        await page.waitForTimeout(300);
        assert.deepEqual([await data('data-opex-low'), await data('data-opex-high'), await data('data-opex-marks')], ['0', String(lows), String(marks)], 'High alone: its segments and the verticals');
        await lowChip.click();
        await page.waitForTimeout(300);
        assert.equal(await data('data-opex-high'), String(lows), 'both on again');

        // ---- GEX tab: the two Levels rows (whatever is on), a line per chip in its own colour ----
        await tab('GEX');
        assert.equal(await page.locator('[data-levels-card] [data-opex-row="opex:low"]').count(), 1, 'the OPEX low row');
        assert.equal(await page.locator('[data-levels-card] [data-opex-row="opex:high"]').count(), 1, 'the OPEX high row');
        // the chart opens on the spot view (+-2.3%): zoom out to the whole range so the OPEX lines are in view
        for (let i = 0; i < 25; i++) await page.getByRole('button', { name: 'Horizontal Zoom Out', exact: true }).click();
        await page.waitForTimeout(600);
        assert.ok((await gexLines(LOW_COLOR)) >= 1 && (await gexLines(HIGH_COLOR)) >= 1, 'an OPEX low and an OPEX high line on the GEX chart');
        await lowChip.click();
        await page.waitForTimeout(400);
        assert.deepEqual([await gexLines(LOW_COLOR), (await gexLines(HIGH_COLOR)) >= 1], [0, true], 'Low off on the GEX chart: only the high line');
        await lowChip.click();
        await page.waitForTimeout(400);

        // ---- Board: each chip marks its own rows ----
        await tab('Board');
        const board = () => page.locator('[data-board-scroll]').innerText(); // the table only: the chips above say OPEX Low and OPEX High too
        assert.match(await board(), /OPEX Low/, 'the Board marks the OPEX low row');
        assert.match(await board(), /OPEX High/, 'the Board marks the OPEX high row');
        await highChip.click();
        await page.waitForTimeout(400);
        assert.doesNotMatch(await board(), /OPEX High/, 'High off: no OPEX high mark on the Board');
        assert.match(await board(), /OPEX Low/, 'High off: the low mark stays');
        await highChip.click();

        // ---- 390 px: the segments and their counts on a phone ----
        const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'dark', hasTouch: true, isMobile: true })).newPage();
        phone.on('pageerror', (e) => errors.push(`390: ${e.message}`));
        await noProxy(phone);
        await freezeClock(phone);
        await phone.goto(site.url);
        await phone.locator('input[role=combobox]').fill('SPY');
        await phone.locator('input[role=combobox]').press('Enter');
        await phone.waitForTimeout(2500);
        await phone.getByRole('button', { name: 'Chart', exact: true }).first().click();
        await phone.waitForTimeout(2000);
        const pchart = phone.locator('[data-last-bar]');
        assert.equal(await pchart.getAttribute('data-opex-low'), String(lows), '390: the same OPEX low segments');
        assert.equal(Number(await pchart.getAttribute('data-opex-open')) + Number(await pchart.getAttribute('data-opex-taken')), 2 * lows, '390: each taken or not');
        await phone.context().close();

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
