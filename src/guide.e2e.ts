/// <reference types="node" />
/// <reference types="bun" />
import { strict as assert } from 'node:assert';
import { chromium, type Page } from 'playwright';
import { noProxy, startTestSite } from './e2e-site';

// ============================================================================
// Browser check of the Guide (owner 2026-12-04: "similarly to Stocks or investments we must add a guide for fundamentals
// ... and we will be doing the same everywhere"; workspace pattern in-app-guide): 📖 in the top bar opens a modal window
// with "How it works" and the reference, one search finds in both and says "Nothing found"; ✕, Esc and a press on the dim
// page close it with the focus back on 📖; Tab stays inside; the head stays in view while the body scrolls; the words
// follow the language; on a 390 px phone 📖 is in view and the window fits. Run: `bun run test:e2e guide`.
// ============================================================================

const button = (page: Page) => page.locator('[data-guide-button]');
const dialog = (page: Page) => page.locator('[role=dialog]:has([data-guide])');
const topics = (page: Page) => page.locator('[data-guide-topic]').evaluateAll((els) => els.map((el) => el.getAttribute('data-guide-topic')));
const entries = (page: Page, group: string) => page.locator(`[data-guide-group="${group}"] [data-guide-entry]`).evaluateAll((els) => els.map((el) => el.getAttribute('data-guide-entry')));
const focusedIsButton = (page: Page) => page.evaluate(() => document.activeElement === document.querySelector('[data-guide-button]'));

async function main(): Promise<void> {
    // the browser first: a failed launch must not leave the test site serving (the process would never end)
    const browser = await chromium.launch({ args: ['--mute-audio'] });
    const site = await startTestSite();
    try {
        // 1. desktop: open, the content, the search, the sticky head, the three ways to close
        {
            const page = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
            const errors: string[] = [];
            page.on('pageerror', (e) => errors.push(e.message));
            await noProxy(page);
            await page.goto(site.url);
            await button(page).waitFor();
            // order (owner 2026-12-05, workspace pattern in-app-guide): 📖 stands right before ⚙️, no button between them
            const order = await page.evaluate(() => {
                const all = Array.from(document.querySelectorAll('button'));
                const guide = all.findIndex((b) => b.hasAttribute('data-guide-button'));
                const gear = all.findIndex((b) => (b.textContent || '').trim() === '⚙️');
                return { guide, gear };
            });
            assert.ok(order.guide >= 0 && order.gear === order.guide + 1, `📖 right before ⚙️: ${JSON.stringify(order)}`);
            assert.equal(await dialog(page).count(), 0, 'closed at first');
            assert.equal(await button(page).getAttribute('aria-label'), 'Guide and metric reference');
            assert.equal(await button(page).getAttribute('aria-expanded'), 'false');

            await button(page).click();
            await dialog(page).waitFor();
            assert.equal(await dialog(page).getAttribute('aria-label'), 'Guide');
            assert.equal(await button(page).getAttribute('aria-expanded'), 'true');
            const all = await topics(page);
            assert.deepEqual(all.slice(0, 4), ['gex', 'levels', 'start', 'expirations'], 'the topics start with what GEX is');
            assert.equal(all[all.length - 1], 'advice', 'the last topic says it is not advice');
            assert.ok((await entries(page, 'levels')).includes('gammaFlip'), 'the levels are in the reference');
            assert.equal((await entries(page, 'desk')).length, 18, 'every Desk column is in the reference');
            assert.match(await page.locator('[data-guide-topic="desk"]').innerText(), /scroll marks|strip right of the scrollbar/, 'the Desk topic carries the text of the Desk ❓');

            // the head stays in view while the body scrolls
            const head = dialog(page).locator('h2');
            const before = await head.boundingBox();
            await dialog(page).locator('[data-guide]').evaluate((el) => { (el.parentElement as HTMLElement).scrollTop = 2000; });
            await page.waitForTimeout(100);
            const scrolled = await dialog(page).locator('[data-guide]').evaluate((el) => (el.parentElement as HTMLElement).scrollTop);
            assert.ok(scrolled > 0, 'the body scrolls');
            assert.deepEqual(await head.boundingBox(), before, 'the title stays in place while the body scrolls');
            assert.ok(await page.locator('[data-guide-search]').isVisible(), 'the search stays in view');

            // one search for both: every word, any order and case
            await page.locator('[data-guide-search]').fill('PAIN max');
            assert.deepEqual(await topics(page), ['levels'], 'the search finds the levels topic');
            assert.deepEqual(await entries(page, 'levels'), ['maxPain'], 'and only the Max Pain level');
            assert.equal(await page.locator('[data-guide-group="desk"]').count(), 0, 'groups without a match are hidden');
            await page.locator('[data-guide-search]').fill('zzzz');
            assert.equal(await page.locator('[data-guide-empty]').innerText(), 'Nothing found');
            await page.locator('[data-guide-search]').fill('');
            assert.equal((await topics(page)).length, all.length, 'an empty search shows everything');

            // Tab stays inside the window
            for (let i = 0; i < 6; i++) await page.keyboard.press('Tab');
            assert.ok(await page.evaluate(() => !!document.activeElement?.closest('[role=dialog]')), 'Tab stays inside the window');

            for (const close of ['x', 'esc', 'backdrop'] as const) {
                if (!(await dialog(page).count())) {
                    await button(page).focus();
                    await button(page).press('Enter');
                    await dialog(page).waitFor();
                }
                if (close === 'x') await dialog(page).locator('button[aria-label="Close"]').click();
                else if (close === 'esc') await page.keyboard.press('Escape');
                else await page.mouse.click(5, 450);
                await dialog(page).waitFor({ state: 'detached' });
                assert.equal(await button(page).getAttribute('aria-expanded'), 'false', `closed by ${close}`);
                assert.ok(await focusedIsButton(page), `closed by ${close}: the focus is back on 📖`);
            }

            // Russian
            await page.locator('button', { hasText: '🇷🇺' }).first().click();
            assert.equal(await button(page).getAttribute('aria-label'), 'Гайд и справочник метрик');
            await button(page).click();
            await dialog(page).waitFor();
            assert.equal(await dialog(page).locator('h3').first().innerText(), 'Как это работает');
            assert.equal(await page.locator('[data-guide-topic="gex"] h4').innerText(), 'Что такое GEX');
            assert.equal(await page.locator('[data-guide-topic="desk"] h4').innerText(), 'Деск');
            await page.keyboard.press('Escape');
            await page.locator('button', { hasText: '🇺🇸' }).first().click();
            assert.deepEqual(errors, [], 'no page errors');
            await page.close();
        }

        // 2. a phone: 📖 is in view in the top bar and the window fits the screen
        {
            const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })).newPage();
            await noProxy(page);
            await page.goto(site.url);
            await button(page).waitFor();
            const b = await button(page).boundingBox();
            assert.ok(b && b.x >= 0 && b.x + b.width <= 390, `390px: 📖 is inside the screen (${JSON.stringify(b)})`);
            await button(page).tap();
            await dialog(page).waitFor();
            const d = await dialog(page).boundingBox();
            assert.ok(d && d.x >= 0 && d.x + d.width <= 390 && d.y >= 0 && d.y + d.height <= 844, `390px: the window fits (${JSON.stringify(d)})`);
            const x = await dialog(page).locator('button[aria-label="Close"]').boundingBox();
            const title = await dialog(page).locator('h2').boundingBox();
            assert.ok(x && title && Math.abs((x.y + x.height / 2) - (title.y + title.height / 2)) < 12, '390px: ✕ sits on the title line');
            await page.close();
        }
        console.log('guide: ok');
    } finally {
        await browser.close();
        site.close();
    }
}

main().catch((err: unknown) => {
    console.error(err);
    process.exitCode = 1;
});
