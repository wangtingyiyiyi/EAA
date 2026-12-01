import assert from 'node:assert/strict';
import { browserCache } from './lib.mjs';
process.env.PLAYWRIGHT_BROWSERS_PATH = browserCache;
const { chromium } = await import('playwright');
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(process.env.WEB_URL ?? 'http://127.0.0.1:5173');
  await page.getByText('服务诊断', { exact: true }).click();
  const response = page.waitForResponse(response => response.url().endsWith('/api/health/system'));
  await page.getByRole('button', { name: '检查连接' }).click();
  assert.equal((await response).status(), 200);
  await page.getByText('Web → Node API → Python Agent 连接正常', { exact: true }).waitFor();
  await page.locator('canvas').waitFor();
  await page.screenshot({ path: '.local/m1.1-browser.png', fullPage: true });
  await page.route('**/api/health/system', route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ service: 'api', status: 'degraded', agent: { status: 'unavailable' } }) }));
  await page.getByRole('button', { name: '检查连接' }).click();
  await page.getByText('连接失败，请检查 Node API 和 Python Agent 是否运行', { exact: true }).waitFor();
  assert.equal(await page.locator('canvas').count(), 0);
  assert.deepEqual(errors, []);
  console.log('PASS: actual browser fetch → Node → Python; ECharts canvas; simulated 503 UI; no page errors');
} finally { await browser.close(); }
