/// <reference types="node" />
/// <reference types="bun" />
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Page } from 'playwright';
import { freezeClock, noProxy, scrollSettled, startTestSite } from './e2e-site';

// ============================================================================
// Browser check of a Desk expiration with two contracts per strike and side (SPX with the AM settlement and SPXW with the PM
// one on a monthly date): it has one section per option root, named in the header, and shows every contract; the scroll
// marks and a click on them reach both sections; a date with one root stays one section. The SPY fixture gets a second root
// (SPYW, open interest 777) on 2026-11-13. Run: `bun run test:e2e desk-roots`
// ============================================================================

const SPLIT = '2026-11-13';

interface FixtureQuote { symbol: string; expiration: string; openInterest: number }

const sectionsOf = (page: Page): Promise<Array<{ id: string; title: string; rows: number }>> =>
    page.locator('.od-sec').evaluateAll((els) => els.map((e) => ({
        id: e.getAttribute('data-exp') ?? '',
        title: (e.querySelector('button.od-bar') as HTMLElement).innerText.replace(/\s+/g, ' ').trim(),
        rows: e.querySelectorAll('[data-desk-row]').length,
    })));

async function main(): Promise<void> {
    const file = JSON.parse(readFileSync(join(__dirname, 'e2e-fixtures', 'options', 'SPY.json'), 'utf8')) as { quotes: FixtureQuote[] };
    const second = file.quotes.filter((q) => q.expiration === SPLIT).map((q) => ({ ...q, symbol: q.symbol.replace(/^SPY/, 'SPYW'), openInterest: 777 }));
    assert.ok(second.length > 0, `the fixture has ${SPLIT}`);
    const json = { ...file, quotes: file.quotes.concat(second) };

    const site = await startTestSite();
    const browser = await chromium.launch({ args: ['--mute-audio'] });
    try {
        const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
        const errors: string[] = [];
        page.on('pageerror', (e) => errors.push(e.message));
        await freezeClock(page);
        await noProxy(page);
        await page.route('**/api/options/SPY.json', (route) => route.fulfill({ json }));
        await page.goto(site.url);
        const ticker = page.locator('input[role=combobox]');
        await ticker.fill('SPY');
        await ticker.press('Enter');
        await page.getByRole('button', { name: 'Desk', exact: true }).first().click();
        const chips = page.locator('[data-exp-chip]');
        await chips.nth(1).waitFor({ state: 'attached', timeout: 20_000 });
        await page.locator(`.od-sec[data-exp="${SPLIT} SPYW"]`).waitFor({ state: 'attached', timeout: 20_000 });
        await chips.nth(1).click();
        await page.waitForFunction(() => document.querySelectorAll('.od-sec').length === 3, undefined, { timeout: 20_000 });

        const sections = await sectionsOf(page);
        assert.deepEqual(sections.slice(0, 2).map((s) => s.id), [`${SPLIT} SPY`, `${SPLIT} SPYW`], 'one section per root');
        assert.match(sections[2].id, /^\d{4}-\d\d-\d\d$/, 'a date with one root is one section');
        for (const s of sections) assert.ok(s.title.startsWith(`${s.id} `) && s.rows > 0, `the header names the section (${s.title}, ${s.rows} rows)`);
        assert.equal(sections[0].rows, sections[1].rows, 'both roots have every strike');
        assert.ok(await page.getByText('2 expirations').first().isVisible(), 'the count is of expirations, not of sections');
        const oi = (id: string): Promise<number> => page.locator(`.od-sec[data-exp="${id}"]`).evaluate((e) => (e as HTMLElement).textContent?.split('777').length ?? 0);
        assert.ok(await oi(`${SPLIT} SPYW`) > second.length / 2, 'the second root shows its own open interest');

        // a click on the last strike mark of the second root brings its row into view
        const keys = await page.locator('.od-scroll-wrap [data-scroll-tick]').evaluateAll((els) => els.map((e) => e.getAttribute('data-scroll-keys') ?? ''));
        for (const s of sections) assert.ok(keys.some((k) => k.split(',').some((x) => x.startsWith(`${s.id}|`) && !x.endsWith('|'))), `${s.id} has strike marks`);
        const at = keys.map((k) => k.split(',').every((x) => x.startsWith(`${SPLIT} SPYW|`) && !x.endsWith('|'))).lastIndexOf(true);
        assert.ok(at >= 0, 'a mark of the second root alone');
        await page.locator('.od-scroll-wrap [data-scroll-tick]').nth(at).click();
        await scrollSettled(page, '[data-desk-scroll]');
        const strikes = keys[at].split(',').map((k) => k.split('|')[1]);
        const inView = await page.evaluate(({ id, list }) => {
            const box = document.querySelector('[data-desk-scroll]')!.getBoundingClientRect();
            return list.some((k) => {
                const r = document.querySelector(`.od-sec[data-exp="${id}"] [data-desk-row="${k}"]`)!.getBoundingClientRect();
                return r.top > box.top && r.bottom < box.bottom;
            });
        }, { id: `${SPLIT} SPYW`, list: strikes });
        assert.ok(inView, `the row of the mark is in view (${strikes.join(', ')})`);

        // the bars of the two roots open and close on their own
        await page.getByRole('button', { name: 'Collapse all' }).click();
        await page.waitForFunction(() => document.querySelectorAll('[data-desk-row]').length === 0, undefined, { timeout: 10_000 });
        await page.locator(`.od-sec[data-exp="${SPLIT} SPYW"] > button.od-bar`).click();
        await page.waitForFunction(() => document.querySelectorAll('[data-desk-row]').length > 0, undefined, { timeout: 10_000 });
        assert.deepEqual((await sectionsOf(page)).map((s) => s.rows > 0), [false, true, false], 'only the clicked root is open');
        assert.deepEqual(errors, [], 'no page errors');
        console.log('desk roots e2e: ok');
    } finally {
        await browser.close();
        site.close();
    }
}

main().catch((err: unknown) => {
    console.error(err);
    process.exitCode = 1;
});
