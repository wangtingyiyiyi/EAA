import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { browserCache, ready, root, start, stopAll } from './lib.mjs';

const verify = process.argv[2] === '--verify';
if (process.argv.length > 2 && !verify) throw new Error('Usage: node scripts/demo-web-analysis.mjs [--verify]');
const webPort = process.env.EAA_DEMO_WEB_PORT ?? '5174';
const apiPort = process.env.EAA_DEMO_API_PORT ?? '3011';
const agentPort = process.env.EAA_DEMO_AGENT_PORT ?? '8011';
for (const port of [webPort, apiPort, agentPort]) {
  if (!/^\d+$/.test(port) || Number(port) < 1024 || Number(port) > 65535) throw new Error('Invalid demo port');
}
assert.equal(new Set([webPort, apiPort, agentPort]).size, 3);
const origin = `http://127.0.0.1:${webPort}`;
const apiUrl = `http://127.0.0.1:${apiPort}`;
const agentUrl = `http://127.0.0.1:${agentPort}`;
const token = randomBytes(24).toString('hex');
const childEnv = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  TMPDIR: process.env.TMPDIR,
  LANG: process.env.LANG,
  COREPACK_ENABLE_NETWORK: '0',
  PYTHONDONTWRITEBYTECODE: '1',
  NO_PROXY: '*',
};
let directory;
let browser;

function clearFixture() {
  if (directory) rmSync(directory, { recursive: true, force: true });
  directory = undefined;
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => {
    await browser?.close();
    await stopAll();
    clearFixture();
    process.exit(0);
  });
}

async function launch(scenario) {
  directory = mkdtempSync(path.join(tmpdir(), 'eaa-web-analysis-'));
  const agent = start(path.join(root, 'apps/agent/.venv/bin/python'),
    ['-m', 'tests.web_demo', '--port', agentPort, '--runtime', directory, '--scenario', scenario],
    { ...childEnv, AGENT_WEB_RUN_TOKEN: token }, path.join(root, 'apps/agent'));
  const api = start('pnpm', ['--filter', '@eaa/api', 'exec', 'tsx', 'src/index.ts'], {
    ...childEnv, API_PORT: apiPort, AGENT_BASE_URL: agentUrl, AGENT_WEB_RUN_TOKEN: token, ANALYSIS_WEB_ORIGIN: origin,
  });
  const web = start('pnpm', ['--filter', '@eaa/web', 'dev'], {
    ...childEnv, WEB_PORT: webPort, API_PROXY_TARGET: apiUrl, VITE_ANALYSIS_DEMO: '1',
  });
  const exited = Promise.race([agent.done, api.done, web.done]);
  await Promise.race([
    Promise.all([ready(origin), ready(`${apiUrl}/api/health/system`)]),
    exited.then(() => { throw new Error('A demo service exited during startup'); }),
  ]);
  return { exited };
}

function readLedger() {
  return JSON.parse(readFileSync(path.join(directory, 'budget/demo.json'), 'utf8'));
}

async function verifyScenario(scenario) {
  await launch(scenario);
  const page = await browser.newPage();
  const sends = [];
  const errors = [];
  page.on('request', request => {
    if (request.method() === 'POST' && request.url() === `${origin}/api/analysis`) sends.push(request.postDataJSON());
  });
  page.on('pageerror', error => errors.push(error.message));
  const question = '请告诉我 2026 年 10 月的销售额和订单数。';
  try {
    await page.goto(origin);
    await page.getByText('离线演示', { exact: true }).waitFor();
    await page.getByRole('button', { name: '2026年10月的销售额是多少，有多少订单？' }).click();
    assert.equal(await page.getByLabel('输入问题').inputValue(), '2026年10月的销售额是多少，有多少订单？');
    await page.getByLabel('输入问题').fill(question);
    const next = page.waitForResponse(response => response.url() === `${origin}/api/analysis`);
    await page.locator('form').evaluate(form => { form.requestSubmit(); form.requestSubmit(); });
    const response = await next;
    const body = await response.json();
    assert.deepEqual(sends, [{ question }]);
    assert.ok(!JSON.stringify(body).includes(token));

    if (scenario === 'success') {
      assert.equal(response.status(), 200);
      assert.equal(body.mode, 'mock');
      assert.equal(body.result.salesAmount, '2483540.00');
      assert.equal(body.result.orderCount, '369');
      assert.deepEqual(Object.keys(body).sort(), ['answer', 'mode', 'result', 'runId', 'status', 'steps']);
      const panel = page.getByRole('region', { name: '分析结果' });
      await panel.getByText('¥2,483,540.00', { exact: true }).waitFor();
      await panel.getByText('369 笔', { exact: true }).waitFor();
      await panel.getByText(body.runId, { exact: true }).waitFor();
      await page.getByText('执行记录', { exact: true }).click();
      assert.equal(await panel.locator('ol li').count(), 3);
      const [trace] = readdirSync(path.join(directory, 'traces'));
      const events = readFileSync(path.join(directory, 'traces', trace), 'utf8').trim().split('\n').map(JSON.parse);
      assert.equal(trace, `${body.runId}.jsonl`);
      assert.equal(events.at(-1).event, 'run.completed');
      assert.ok(events.every(event => event.runId === body.runId));
      const completions = events.filter(event => ['model.request.completed', 'tool.execution.completed'].includes(event.event));
      assert.deepEqual(body.steps.map(step => [step.sequence, step.latencyMs]),
                       completions.map(event => [event.sequence, event.data.latencyMs]));
      const consumed = readLedger().consumedAttempts;
      assert.deepEqual(consumed.map(attempt => attempt.kind), ['model', 'tool', 'model']);
      assert.ok(consumed.every(attempt => attempt.runId === body.runId && attempt.outcome === 'succeeded'));
      await page.getByLabel('输入问题').fill(question);
      const exhausted = page.waitForResponse(result => result.url() === `${origin}/api/analysis`);
      await page.getByRole('button', { name: '发送', exact: true }).focus();
      await page.keyboard.press('Enter');
      assert.equal((await exhausted).status(), 429);
      await page.getByRole('alert').getByText('可用分析额度不足。').waitFor();
      assert.equal(readLedger().consumedAttempts.length, 3);
      assert.deepEqual(readdirSync(path.join(directory, 'traces')), [trace]);
      assert.equal((await fetch(`${apiUrl}/api/analysis`, {
        method: 'POST',
        headers: { Origin: 'http://127.0.0.1:1234', 'Content-Type': 'application/json' },
        body: JSON.stringify({ question }),
      })).status, 403);
      assert.equal((await fetch(`${agentUrl}/internal/analysis/run`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question }),
      })).status, 403);
      console.log(`PASS success, duplicate-submit, budget and request authorization · Run ${body.runId} · mock 2M/1T · Ledger r${readLedger().revision}`);
    } else {
      const [status, code, message] = scenario === 'gateway'
        ? [503, 'DATA_SOURCE_UNAVAILABLE', '销售数据暂不可用。']
        : [504, 'DEADLINE_EXCEEDED', '分析超时，未返回可信结果。'];
      assert.equal(response.status(), status);
      assert.equal(body.error.code, code);
      await page.getByRole('alert').getByText(message).waitFor();
      assert.equal(await page.getByText('已支付销售额', { exact: true }).count(), 0);
      console.log(`PASS ${scenario} · HTTP ${status} · ${code} · no metrics displayed`);
    }
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
    await stopAll();
    clearFixture();
  }
}

try {
  const build = start('pnpm', ['--filter', '@eaa/shared', 'build'], childEnv);
  if (await build.done !== 0) throw new Error('Shared contract build failed');
  if (verify) {
    process.env.PLAYWRIGHT_BROWSERS_PATH = browserCache;
    const { chromium } = await import('playwright');
    browser = await chromium.launch({ headless: true,
      executablePath: process.env.EAA_CHROMIUM_PATH || undefined,
      env: childEnv,
    });
    for (const scenario of ['success', 'gateway', 'timeout']) await verifyScenario(scenario);
  } else {
    const { exited } = await launch('success');
    console.log(`Offline Web demo: ${origin} · fresh temporary Ledger · one complete mock run`);
    await exited;
  }
} finally {
  await browser?.close();
  await stopAll();
  clearFixture();
}
