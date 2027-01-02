import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { launch } from './support/server.mjs';

const executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH;

test('today’s prices pop up at the cashier’s first sign-in, and open again from More', { timeout: 90000 }, async () => {
  const app = await launch({ askRates: true }), browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
  try {
    const context = await browser.newContext({ hasTouch: true, viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    const cookie = await app.login('pos');
    await context.addCookies([{ name: cookie.split('=')[0], value: cookie.slice(cookie.indexOf('=') + 1), url: app.base }]);
    const page = await context.newPage(), popup = page.getByRole('dialog', { name: 'Today’s prices per 100 g' });
    await page.goto(`${app.base}/rairock/pos`);
    await popup.getByLabel('Kitong price per 100 g').fill('175');
    await popup.getByRole('button', { name: 'Save today’s prices' }).tap();
    await expect(popup).toHaveCount(0);
    const more = page.getByRole('button', { name: 'More', exact: true });
    await page.reload(); await more.waitFor();
    await page.waitForTimeout(800); await expect(popup).toHaveCount(0);
    await more.tap(); await page.getByText('Today’s prices per 100 g', { exact: true }).tap();
    assert.equal(await popup.getByLabel('Kitong price per 100 g').inputValue(), '175.00');
  } finally { await browser.close(); await app.close(); }
});
