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
    ['-m', 'tests.web_demo', '--port', agentPort, '--runtime', directory, '--scenario', scenario,
      ...(verify ? [] : ['--interactive'])],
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

const acceptanceCases = [
  { label: '本月', question: '本月销售额是多少？', intent: { kind: 'current_month' },
    amount: '1557228.00', count: '257', window: ['2026-11-01T00:00:00+08:00', '2026-11-15T20:00:00+08:00'] },
  { label: '同义问法', question: '这个月卖了多少？', intent: { kind: 'current_month' },
    amount: '1557228.00', count: '257', window: ['2026-11-01T00:00:00+08:00', '2026-11-15T20:00:00+08:00'] },
  { label: '上月', question: '上月有多少订单？', intent: { kind: 'previous_month' },
    amount: '2483540.00', count: '369', window: ['2026-10-01T00:00:00+08:00', '2026-11-01T00:00:00+08:00'] },
  { label: '固定十月', question: '2026年10月的销售额是多少，有多少订单？',
    intent: { kind: 'explicit_month', year: 2026, month: 10 },
    amount: '2483540.00', count: '369', window: ['2026-10-01T00:00:00+08:00', '2026-11-01T00:00:00+08:00'] },
  { label: '整月覆盖不足', question: '2026年11月的销售额是多少？', status: 422, code: 'COVERAGE_INSUFFICIENT', kinds: ['model', 'tool'] },
  { label: '覆盖外', question: '2026年12月的销售额是多少？', status: 422, code: 'COVERAGE_INSUFFICIENT', kinds: ['model', 'tool'] },
  { label: '覆盖未知', scenario: 'unknown', question: '本月销售额是多少？', status: 503, code: 'COVERAGE_UNKNOWN', kinds: ['model', 'tool'] },
  { label: '缺少时间', question: '销售额是多少？', status: 422, code: 'CLARIFY_MONTH', kinds: ['model'] },
  { label: '时间歧义', question: '本月还是上月的销售额？', status: 422, code: 'CLARIFY_MONTH', kinds: ['model'] },
  { label: '环比', question: '本月比上月增长多少？', status: 422, code: 'UNSUPPORTED_QUERY', kinds: ['model'] },
  { label: '零交易', scenario: 'zero', question: '2025年1月的订单数是多少？',
    intent: { kind: 'explicit_month', year: 2025, month: 1 },
    amount: '0.00', count: '0', window: ['2025-01-01T00:00:00+08:00', '2025-02-01T00:00:00+08:00'] },
  { label: '数据源故障', scenario: 'gateway', question: '本月销售额是多少？', status: 503, code: 'DATA_SOURCE_UNAVAILABLE', kinds: ['model', 'tool'] },
  { label: '证据不符', scenario: 'mismatch', question: '本月销售额是多少？', status: 502, code: 'ANALYSIS_FAILED', kinds: ['model', 'tool'] },
  { label: '超时', scenario: 'timeout', question: '本月销售额是多少？', status: 504, code: 'DEADLINE_EXCEEDED', kinds: [] },
];

async function verifyScenario(testCase) {
  const { question, label, scenario = 'success' } = testCase;
  await launch(scenario);
  const page = await browser.newPage();
  const sends = [];
  const errors = [];
  page.on('request', request => {
    if (request.method() === 'POST' && request.url() === `${origin}/api/analysis`) sends.push(request.postDataJSON());
  });
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto(origin);
    await page.getByText('离线演示', { exact: true }).waitFor();
    await page.getByText(/演示数据基准.*2026\/11\/15 20:00/).waitFor();
    if (label === '本月') {
      await page.getByText('服务诊断', { exact: true }).click();
      await page.getByRole('button', { name: '检查连接' }).click();
      await page.getByText('Web → Node API → Python Agent 连接正常').waitFor();
      await page.getByRole('button', { name: question, exact: true }).click();
      assert.equal(await page.getByLabel('输入问题').inputValue(), question);
    }
    await page.getByLabel('输入问题').fill(question);
    const next = page.waitForResponse(response => response.url() === `${origin}/api/analysis`);
    await page.locator('form').evaluate(form => { form.requestSubmit(); form.requestSubmit(); });
    const response = await next;
    const body = await response.json();
    assert.deepEqual(sends, [{ question }]);
    assert.ok(!JSON.stringify(body).includes(token));

    const [trace] = readdirSync(path.join(directory, 'traces'));
    const events = readFileSync(path.join(directory, 'traces', trace), 'utf8').trim().split('\n').map(JSON.parse);
    assert.equal(trace, `${body.runId}.jsonl`);
    assert.ok(events.every(event => event.runId === body.runId));
    const consumed = readLedger().consumedAttempts;
    assert.ok(consumed.every(attempt => attempt.runId === body.runId));
    if (testCase.amount !== undefined) {
      assert.equal(response.status(), 200);
      assert.equal(body.mode, 'mock');
      assert.equal(body.result.salesAmount, testCase.amount);
      assert.equal(body.result.orderCount, testCase.count);
      assert.equal(Date.parse(body.result.analysisAsOf), Date.parse('2026-11-15T20:00:00+08:00'));
      assert.deepEqual([body.result.period.start, body.result.period.endExclusive].map(Date.parse), testCase.window.map(Date.parse));
      assert.deepEqual(Object.keys(body).sort(), ['answer', 'mode', 'result', 'runId', 'status', 'steps']);
      const panel = page.getByRole('region', { name: '分析结果' });
      const [whole, cents] = testCase.amount.split('.');
      await panel.getByText(`¥${Number(whole).toLocaleString('zh-CN')}.${cents}`, { exact: true }).waitFor();
      await panel.getByText(`${testCase.count} 笔`, { exact: true }).waitFor();
      await panel.getByText('2026/11/15 20:00 北京时间', { exact: true }).waitFor();
      if (testCase.intent.kind === 'current_month') {
        await page.getByText(/11 月截至 11 月 15 日 20:00/).waitFor();
        await panel.getByText('2026/11/1 00:00 至 2026/11/15 20:00（不含结束时刻）', { exact: true }).waitFor();
      }
      await panel.getByText(body.runId, { exact: true }).waitFor();
      await page.getByText('执行记录', { exact: true }).click();
      assert.equal(await panel.locator('ol li').count(), 3);
      assert.equal(events.at(-1).event, 'run.completed');
      const sentTool = events.find(event => event.event === 'tool.execution.started');
      assert.deepEqual(sentTool.data.request, { scope: {}, periodIntent: testCase.intent });
      const accepted = events.find(event => event.event === 'evidence.accepted');
      assert.equal(accepted.data.analysisId, body.result.analysisId);
      assert.equal(accepted.data.evidence.current.salesAmount, testCase.amount);
      const completions = events.filter(event => ['model.request.completed', 'tool.execution.completed'].includes(event.event));
      assert.deepEqual(body.steps.map(step => [step.sequence, step.latencyMs]),
                       completions.map(event => [event.sequence, event.data.latencyMs]));
      assert.deepEqual(consumed.map(attempt => attempt.kind), ['model', 'tool', 'model']);
      assert.ok(consumed.every(attempt => attempt.runId === body.runId && attempt.outcome === 'succeeded'));
      assert.deepEqual(completions.map(event => event.data.attemptId), consumed.map(attempt => attempt.attemptId));
      if (label === '本月') {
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
      }
      console.log(`PASS ${label} · Run ${body.runId} · mock 2M/1T · Ledger r${readLedger().revision}`);
    } else {
      assert.equal(response.status(), testCase.status);
      assert.equal(body.error.code, testCase.code);
      assert.equal(events.some(event => event.event === 'run.completed'), false);
      assert.deepEqual(consumed.map(attempt => attempt.kind), testCase.kinds);
      const feedback = page.getByRole(testCase.code === 'CLARIFY_MONTH' ? 'log' : 'alert');
      await feedback.getByText(body.error.message).waitFor();
      assert.equal(await page.getByText('已支付销售额', { exact: true }).count(), 0);
      console.log(`PASS ${label} · HTTP ${testCase.status} · ${testCase.code} · no metrics displayed`);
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
    for (const testCase of acceptanceCases) await verifyScenario(testCase);
  } else {
    const { exited } = await launch('success');
    console.log(`Offline Web demo: ${origin} · a fresh temporary Ledger for each mock Run`);
    await exited;
  }
} finally {
  await browser?.close();
  await stopAll();
  clearFixture();
}
