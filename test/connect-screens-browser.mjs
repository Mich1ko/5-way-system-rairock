import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { chromium, expect } from '@playwright/test';
import qrcode from 'qrcode-generator';
import { launch } from './support/server.mjs';

const executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH || [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
].find(file => fs.existsSync(file));

test('RaiRock More connects its three screens and handles missing LAN addresses', { timeout: 60000 }, async () => {
  const app = await launch();
  const browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
  try {
    assert.equal((await app.request('/api/connect-info')).status, 401);
    const cookie = await app.login('pos');
    const info = await app.request('/api/connect-info', cookie);
    assert.equal(info.status, 200);
    assert.ok(info.data.lanUrl === null || /^http:\/\/[\d.]+:\d+$/.test(info.data.lanUrl));
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await context.request.post(`${app.base}/rairock/api/login`, { data: { role: 'pos', secret: '5678' } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/api/connect-info', route => route.fulfill({ json: { lanUrl: 'http://192.168.1.20:3001' } }));
    await page.goto(`${app.base}/rairock/pos`);
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('button', { name: 'Connect devices', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Connect RaiRock devices' });
    for (const screen of ['kitchen', 'barista', 'admin']) {
      await dialog.getByRole('button', { name: screen, exact: false }).click();
      const url = `http://192.168.1.20:3001/rairock/${screen}`;
      await expect(dialog.getByRole('link')).toHaveAttribute('href', url);
      const qr = qrcode(0, 'M'); qr.addData(url); qr.make();
      // Compare the rendered QR path with the generator's encoding of the full destination URL.
      const expected = qr.createSvgTag({ cellSize: 6, margin: 4, scalable: true }).match(/<path d="([^"]+)"/)[1];
      assert.equal(await dialog.locator('svg path').getAttribute('d'), expected);
      await expect(dialog).toContainText(screen === 'admin' ? 'admin password' : `${screen} PIN`);
    }
    await dialog.getByLabel('Server address').fill('http://localhost:3001');
    await expect(dialog.locator('svg')).toHaveCount(0);
    await dialog.getByLabel('Server address').fill('http://192.168.1.55:3001/rairock/pos');
    await expect(dialog.getByRole('link')).toHaveAttribute('href', 'http://192.168.1.55:3001/rairock/admin');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'More', exact: true })).toHaveAttribute('aria-expanded', 'false');
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('button', { name: 'Printer', exact: true }).click();
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await page.unroute('**/api/connect-info');
    await page.route('**/api/connect-info', route => route.fulfill({ json: { lanUrl: null } }));
    await page.goto(`${app.base}/rairock/pos`);
    await page.setViewportSize({ width: 600, height: 960 });
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('button', { name: 'Connect devices', exact: true }).click();
    await expect(dialog).toContainText('Enter the server');
    await dialog.getByLabel('Server address').fill('http://192.168.1.20:3001');
    await expect(dialog.getByRole('link')).toHaveAttribute('href', 'http://192.168.1.20:3001/rairock/kitchen');
    const box = await dialog.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 601);
    await page.keyboard.press('Escape');
    await context.request.post(`${app.base}/rairock/api/login`, { data: { role: 'barista', secret: '5678' } });
    await page.goto(`${app.base}/rairock/barista`);
    await expect(page.getByRole('button',{name:'Tap to start barista display'})).toBeVisible();
    await expect(page.getByRole('button',{name:'More',exact:true})).toHaveCount(0);
    await expect(page.locator('.pos-shell')).toHaveCount(0);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await app.close(); }
});
