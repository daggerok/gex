/// <reference types="node" />
/// <reference types="bun" />
import { strict as assert } from 'node:assert';
import { chromium, type Browser, type Page } from 'playwright';
import { eventually, noProxy, startFakeProxy, startTestSite, type FakeProxy } from './e2e-site';

// ============================================================================
// Browser check of the auto proxy (owner 2026-10-25, src/proxy-discovery.ts): no provider menu and no cache / live switch;
// the app looks for the local proxy and loads live data through it (TradingView over the cache) or the cache when there is none, with a
// source label next to the ticker. Proxy down -> CACHE <date>; up -> TV 15m delayed. "Auto" is the one control (owner
// 2026-10-26): OFF never contacts the proxy (the cache only, also on a page served from this machine), ON probes at once
// after the click, every 30 s and on focus and switches by itself; no TradingView session -> the cache and TV LOGIN; on a host not
// served from this machine (the published site) Auto starts OFF and no request at all reaches this machine before it is
// turned on. A fake proxy (e2e-site.ts) stands in for scripts/options-local-proxy.ts. Run: `bun run test:e2e proxy-auto`.
// ============================================================================

const SETTINGS_KEY = 'gex.settings.v5';

async function pageWith(browser: Browser, settings: Record<string, unknown> | null): Promise<Page> {
    const page = await (await browser.newContext({ viewport: { width: 1400, height: 800 } })).newPage();
    if (settings) await page.addInitScript(([key, value]) => { if (localStorage.getItem(key) === null) localStorage.setItem(key, value); }, [SETTINGS_KEY, JSON.stringify(settings)] as const); // first load only, a reload keeps what the app saved
    return page;
}

const label = (page: Page) => page.locator('[data-source-label]');

async function waitLabel(page: Page, re: RegExp, what: string, timeout = 8000): Promise<void> {
    try {
        await page.waitForFunction((src) => new RegExp(src).test(document.querySelector('[data-source-label]')?.textContent ?? ''), re.source, { timeout });
    } catch {
        assert.fail(`${what}: the source label is "${await label(page).textContent().catch(() => '?')}", expected ${re}`);
    }
}

/**
 * Waits until the fake proxy got no request for `quietMs`: a page closed while it was still loading (a live chain, its
 * candles) has requests on the wire that reach the proxy after the close, and they must not count for the next step.
 */
async function drained(proxy: FakeProxy, quietMs = 400): Promise<void> {
    let seen = -1;
    while (seen !== proxy.hits.length) {
        seen = proxy.hits.length;
        await new Promise((r) => setTimeout(r, quietMs));
    }
}

const healthHits = (proxy: FakeProxy) => proxy.hits.filter((h) => h.path === '/health').length;

async function main(): Promise<void> {
    const site = await startTestSite();
    const proxy = startFakeProxy();
    const browser = await chromium.launch({ args: ['--mute-audio'] });
    try {
        // 1. no proxy: cache, no menu in the header, the controls in the settings menu
        {
            const page = await pageWith(browser, null);
            await noProxy(page);
            await page.goto(site.url);
            await waitLabel(page, /^CACHE$/, 'no proxy, nothing loaded');
            assert.equal(await page.locator('select').count(), 0, 'no dropdown in the header');
            assert.equal(await page.getByText('💾').count(), 0, 'no cache / live switch');
            const ticker = page.locator('input[role=combobox]');
            await ticker.fill('SPY');
            await ticker.press('Enter');
            await waitLabel(page, /^CACHE \d{4}-\d{2}-\d{2}$/, 'no proxy, SPY loaded');
            await page.locator('button[aria-label="Settings"]').click();
            assert.equal(await page.locator('[data-proxy-status]').getAttribute('data-proxy-status'), 'down');
            assert.equal(await page.locator('[data-proxy-autopoll]').getAttribute('data-proxy-autopoll'), 'on', 'Auto is ON by default on a page served from this machine');
            await page.locator('[data-source-advanced] summary').click();
            const override = page.locator('[data-source-override]');
            assert.deepEqual(await override.locator('option').allInnerTexts(), ['Auto', 'Always cache', 'CBOE only', 'YAHOO only', 'NASDAQ only']);
            assert.equal(await override.inputValue(), 'auto');
            assert.equal(await page.locator('[data-proxy-base]').inputValue(), 'http://localhost:8787');
            await page.close();
        }

        // 2. Auto OFF (owner 2026-10-26: "if I disable Auto ... we are not using it"): the cache with the proxy running and
        //    not one request to it, also from the Chart tab; Auto ON probes right after the click and goes live; OFF again
        //    returns to the cache at once
        {
            proxy.setUp(true);
            await drained(proxy);
            const before = proxy.hits.length;
            const page = await pageWith(browser, { proxyBase: proxy.base, lastTicker: 'SPY', proxyAutoPoll: false });
            const local: string[] = [];
            page.on('request', (r) => { if (r.url().startsWith(proxy.base)) local.push(new URL(r.url()).pathname); });
            // the candles load with the ticker on every tab (src/use-ohlc.ts, for the OPEX level), from the cache file
            const cached = page.waitForResponse((r) => r.url().includes('/api/charts/'));
            await page.goto(site.url);
            await waitLabel(page, /^CACHE \d{4}-\d{2}-\d{2}$/, 'Auto off, proxy up');
            await page.getByRole('button', { name: 'Chart' }).first().click();
            await cached;
            await page.getByRole('button', { name: 'Desk' }).first().click();
            await page.evaluate(() => window.dispatchEvent(new Event('focus')));
            assert.equal(await eventually(async () => local.length > 0, 300), false, `Auto off: no request to the proxy: ${local.join(', ')}`);
            assert.deepEqual(proxy.hits.slice(before).filter((h) => h.origin === new URL(site.url).origin), [], 'the proxy saw nothing from this page');
            await page.locator('[data-topbar-auto] [role=switch]').click();
            assert.ok(await eventually(async () => local.includes('/health'), 2000), 'Auto on: the first /health right after the click');
            await waitLabel(page, /^TV 15m delayed 10:05:07$/, 'Auto on, proxy up');
            await page.locator('[data-topbar-auto] [role=switch]').click();
            await waitLabel(page, /^CACHE \d{4}-\d{2}-\d{2}$/, 'Auto off again: back to the cache');
            const probes = local.filter((p) => p === '/health').length;
            await page.evaluate(() => window.dispatchEvent(new Event('focus')));
            assert.equal(await eventually(async () => local.filter((p) => p === '/health').length > probes, 300), false, 'Auto off: no probe on focus');
            await page.close();
        }

        // 3. polling ON: the source switches both ways without a reload
        {
            proxy.setUp(false);
            const page = await pageWith(browser, { proxyBase: proxy.base, lastTicker: 'SPY', proxyAutoPoll: true });
            await page.goto(site.url);
            await waitLabel(page, /^CACHE \d{4}-\d{2}-\d{2}$/, 'ON: proxy down at load');
            proxy.setUp(true);
            await page.evaluate(() => window.dispatchEvent(new Event('focus')));
            await waitLabel(page, /^TV 15m delayed 10:05:07$/, 'ON: the proxy started, focus probes again');
            proxy.setUp(false);
            await page.evaluate(() => window.dispatchEvent(new Event('focus')));
            await waitLabel(page, /^CACHE \d{4}-\d{2}-\d{2}$/, 'ON: the proxy stopped');
            await page.close();
        }

        // 4. TradingView has no session: the cache stays and the label says why; no other provider is asked (owner 2026-12-26:
        //    "not yahoo or cboe"). A fixed provider in the advanced settings still works
        {
            proxy.setUp(true);
            proxy.setTv('login');
            await drained(proxy);
            const before = proxy.hits.length;
            const page = await pageWith(browser, { proxyBase: proxy.base, lastTicker: 'SPY' });
            await page.goto(site.url);
            await waitLabel(page, /^TV LOGIN$/, 'no TradingView session');
            await page.waitForFunction(() => document.querySelectorAll('.od-atm').length > 0, null, { timeout: 10000 });
            await page.close();
            await drained(proxy);
            const tried = proxy.hits.slice(before).map((h) => h.path);
            const others = ['/api/cboe', '/api/options', '/api/nasdaq', '/api/chart', '/api/search'];
            assert.deepEqual(tried.filter((p) => others.includes(p)), [], 'only TradingView is asked');
            assert.ok(tried.includes('/api/tv/live') && tried.includes('/api/tv/chart'), `the chain and the candles from TradingView: ${tried.join(', ')}`);
            proxy.setTv('live');
            const fixed = await pageWith(browser, { proxyBase: proxy.base, lastTicker: 'SPY', source: 'cboe' });
            await fixed.goto(site.url);
            await waitLabel(fixed, /^LIVE CBOE$/, 'CBOE fixed in the advanced settings');
            await fixed.close();
        }

        // 5. the "Always cache" override: cache with the proxy running, and no probe at all
        {
            proxy.setUp(true);
            await drained(proxy);
            const before = healthHits(proxy);
            const page = await pageWith(browser, { proxyBase: proxy.base, lastTicker: 'SPY', source: 'static' });
            await page.goto(site.url);
            await waitLabel(page, /^CACHE \d{4}-\d{2}-\d{2}$/, 'Always cache');
            assert.equal(healthHits(proxy), before, 'Always cache: the proxy is not probed');
            await page.close();
        }

        // 6. an old saved provider menu choice does not break: dropped, Auto takes over
        {
            proxy.setUp(true);
            const page = await pageWith(browser, { proxyBase: proxy.base, lastTicker: 'SPY', providerId: 'yahoo' });
            await page.goto(site.url);
            await waitLabel(page, /^TV 15m delayed 10:05:07$/, 'old providerId: yahoo');
            const saved = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '{}'), SETTINGS_KEY);
            assert.equal(saved.providerId, undefined, 'the old providerId is gone from the saved settings');
            assert.equal(saved.source, 'auto');
            await page.close();
        }
        // 7. published site (any host not served from this machine): Auto starts OFF, no request to this machine before Auto ON
        {
            proxy.setUp(true);
            await drained(proxy);
            const before = proxy.hits.length;
            const pages = await chromium.launch({ args: ['--mute-audio', '--host-resolver-rules=MAP gex.test 127.0.0.1'] });
            try {
                const page = await pageWith(pages, { proxyBase: proxy.base, lastTicker: 'SPY' });
                const local: string[] = [];
                page.on('request', (r) => { const h = new URL(r.url()).hostname; if (h === 'localhost' || h === '127.0.0.1') local.push(r.url()); });
                const url = site.url.replace('localhost', 'gex.test');
                // the candles load with the ticker on every tab (src/use-ohlc.ts), from the cache file
                const cached = page.waitForResponse((r) => r.url().includes('/api/charts/'));
                await page.goto(url);
                await waitLabel(page, /^CACHE \d{4}-\d{2}-\d{2}$/, 'published site, Auto off');
                await page.getByRole('button', { name: 'Chart' }).first().click();
                await cached;
                await page.getByRole('button', { name: 'Desk' }).first().click();
                const ticker = page.locator('input[role=combobox]');
                await ticker.fill('QQ');
                // the search is debounced: watch the wire for a while, any request to this machine fails the check at once
                assert.equal(await eventually(async () => local.length > 0, 1000), false, `no request to this machine with Auto off (no probe, no search, no candles): ${local.join(', ')}`);
                // only what came from the published origin counts: a request of the page of step 6 (it was loading SPY live
                // when it closed) may still reach the proxy now (CI, 2026-10-26: 18 hits instead of 17)
                const published = new URL(url).origin;
                assert.deepEqual(proxy.hits.slice(before).filter((h) => h.origin === published), [], 'the proxy saw nothing from the published site');
                await ticker.fill('SPY');
                await page.keyboard.press('Escape');
                await page.locator('button[aria-label="Settings"]').click();
                assert.equal(await page.locator('[data-proxy-optin]').count(), 0, 'no "Use my local proxy" button any more');
                assert.equal(await page.locator('[data-proxy-status]').getAttribute('data-proxy-status'), 'off');
                assert.match(await page.locator('[data-proxy-status]').textContent() ?? '', /Local proxy: not in use \(Auto is off\)/);
                await page.locator('[data-proxy-autopoll] [role=switch]').click();
                await waitLabel(page, /^TV 15m delayed 10:05:07$/, 'published site, after Auto on');
                assert.match(await page.locator('[data-proxy-status]').textContent() ?? '', /Local proxy: in use \(.+, live\)/);
                const seen = proxy.hits.slice(before);
                assert.ok(seen.some((h) => h.path === '/health' && h.origin === new URL(url).origin), 'the probe came from the published origin');
                await page.reload();
                await waitLabel(page, /^TV 15m delayed 10:05:07$/, 'Auto on is remembered after a reload');
                await page.close();
            } finally {
                await pages.close();
            }
        }
        console.log('proxy auto e2e: ok');
    } finally {
        await browser.close();
        proxy.close();
        site.close();
    }
}

main().catch((err: unknown) => {
    console.error(err);
    process.exitCode = 1;
});
