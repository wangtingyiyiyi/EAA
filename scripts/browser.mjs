import assert from 'node:assert/strict';
import { browserCache } from './lib.mjs';
process.env.PLAYWRIGHT_BROWSERS_PATH = browserCache;
const { chromium } = await import('playwright');
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  const errors = [];
  const businessRequests = [];
  let healthRequests = 0;
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/health/system') healthRequests++;
  });
  await page.route(/\/api\/(?:analysis|v1\/conversation\/turns)(?:\/|$)/, route => {
    businessRequests.push(route.request().method());
    return route.abort();
  });
  // The navigation check must not read sales data from a configured daily environment.
  await page.route('**/api/v1/conversation/overview', route => route.fulfill({
    status: 503, json: { status: 'error', code: 'OVERVIEW_DISABLED' },
  }));
  await page.goto(new URL('/chat', process.env.WEB_URL ?? 'http://127.0.0.1:5173').href);
  await page.getByLabel('输入问题').waitFor();
  assert.equal(await page.getByRole('button', { name: '检查连接' }).count(), 0);
  assert.equal(await page.getByText('服务健康检查', { exact: true }).count(), 0);
  const stopClick = {
    requestId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    runId: 'run_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    clickedAt: '2026-12-04T08:33:25.967Z',
  };
  await page.evaluate(record => sessionStorage.setItem('eaa-v1-stop-click', JSON.stringify(record)), stopClick);
  const diagnostics = page.getByRole('link', { name: '服务诊断', exact: true });
  await diagnostics.click();
  await page.waitForURL('**/sys');
  await page.getByRole('heading', { name: '服务诊断' }).waitFor();
  assert.equal(await diagnostics.getAttribute('aria-current'), 'page');
  await page.getByText(stopClick.runId, { exact: true }).waitFor();
  await page.reload();
  await page.getByText(stopClick.runId, { exact: true }).waitFor();
  assert.equal(await page.locator('time').getAttribute('datetime'), stopClick.clickedAt);
  assert.equal(await page.getByLabel('输入问题').count(), 0);
  assert.equal(healthRequests, 0);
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
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('link', { name: '经营分析工作台首页' }).click();
  await page.getByRole('heading', { name: '经营概览', exact: true }).waitFor();
  await page.getByRole('link', { name: '进入问答', exact: true }).click();
  await page.getByLabel('输入问题').waitFor();
  assert.equal(await page.getByText(stopClick.runId, { exact: true }).count(), 0);
  await diagnostics.click();
  await page.waitForURL('**/sys');
  await page.getByRole('heading', { name: '服务诊断' }).waitFor();
  assert.equal(await diagnostics.getAttribute('aria-current'), 'page');
  assert.deepEqual(businessRequests, []);
  assert.deepEqual(errors, []);
  console.log('PASS: /sys desktop/mobile navigation, refresh, persisted stop click, real health chart and mocked 503; no business requests');
} finally { await browser.close(); }
