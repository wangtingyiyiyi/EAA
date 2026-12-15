import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { browserCache, ready, root, start, stopAll } from './lib.mjs';

const action = process.argv[2];
const v1 = action === '--v1' || action === '--verify-v1';
const verifyLiveMode = action === '--verify-live';
const verifyConversationMode = action === '--verify-conversations';
const verifyFollowUpMode = action === '--verify-follow-up';
const verifyOverviewMode = action === '--verify-overview';
const verifyChatRestoreMode = action === '--verify-chat-restore';
const overview = verifyOverviewMode || action === '--overview';
const verifyExamples = action === '--verify-examples';
const s05 = verifyLiveMode || verifyExamples || action === '--s05' || action === '--verify-s05';
const s03 = s05 || action === '--s03' || action === '--verify-s03';
const daily = s03 || verifyConversationMode || verifyFollowUpMode || verifyChatRestoreMode || overview || action === '--daily' || action === '--verify-daily';
const verify = verifyLiveMode || verifyConversationMode || verifyFollowUpMode || verifyChatRestoreMode || verifyOverviewMode || verifyExamples || action === '--verify' || action === '--verify-v1' || action === '--verify-daily' || action === '--verify-s03' || action === '--verify-s05';
if (process.argv.length > 3 || (action && !v1 && !daily && !verify)) {
  throw new Error('Usage: node scripts/demo-web-analysis.mjs [--verify | --v1 | --verify-v1 | --daily | --verify-daily | --s03 | --verify-s03 | --s05 | --verify-s05 | --verify-examples | --verify-live | --verify-conversations | --verify-follow-up | --overview | --verify-overview | --verify-chat-restore]');
}
const webPort = process.env.EAA_DEMO_WEB_PORT ?? '5174';
const webHost = process.env.EAA_DEMO_WEB_HOST ?? '127.0.0.1';
const apiPort = process.env.EAA_DEMO_API_PORT ?? '3011';
const agentPort = process.env.EAA_DEMO_AGENT_PORT ?? '8011';
for (const port of [webPort, apiPort, agentPort]) {
  if (!/^\d+$/.test(port) || Number(port) < 1024 || Number(port) > 65535) throw new Error('Invalid demo port');
}
assert.equal(new Set([webPort, apiPort, agentPort]).size, 3);
assert(['127.0.0.1', '::1'].includes(webHost), 'The demo must bind to a loopback address');
const origin = `http://${webHost === '::1' ? '[::1]' : webHost}:${webPort}`;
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

async function launch(scenario, rankingCase = 'ties', quarterCase = 'increased', pauseStage = '', wrongFollowUp = false) {
  const ranking = daily ? execFileSync(path.join(root, 'apps/api/node_modules/.bin/tsx'),
    ['tests/sales/s03-fixture.ts', rankingCase], { cwd: path.join(root, 'apps/api'), env: childEnv, encoding: 'utf8' }) : '';
  const quarter = s05 ? execFileSync(path.join(root, 'apps/api/node_modules/.bin/tsx'),
    ['tests/sales/s05-fixture.ts', quarterCase], { cwd: path.join(root, 'apps/api'), env: childEnv, encoding: 'utf8' }) : '';
  directory = mkdtempSync(path.join(tmpdir(), 'eaa-web-analysis-'));
  const agent = start(path.join(root, 'apps/agent/.venv/bin/python'),
    ['-m', 'tests.web_demo', '--port', agentPort, '--runtime', directory, '--scenario', scenario,
      ...(daily ? ['--daily', '--delay', verify && !s03 && !verifyFollowUpMode && !verifyChatRestoreMode && !overview ? '2' : '0'] : v1 ? ['--v1'] : verify ? [] : ['--interactive']),
      ...(verifyExamples ? ['--examples'] : [])],
    { ...childEnv, AGENT_WEB_RUN_TOKEN: token, EAA_WEB_FIXTURE_RANKING: ranking, EAA_WEB_FIXTURE_S05: quarter,
      EAA_WEB_FIXTURE_PAUSE_STAGE: pauseStage, EAA_WEB_FIXTURE_WRONG_FOLLOW_UP: wrongFollowUp ? '1' : '' }, path.join(root, 'apps/agent'));
  const apiEntry = overview ? 'tests/sales/overview-fixture.ts' : 'src/index.ts';
  const api = start('pnpm', ['--filter', '@eaa/api', 'exec', 'tsx', apiEntry], {
    ...childEnv, API_PORT: apiPort, AGENT_BASE_URL: agentUrl, AGENT_WEB_RUN_TOKEN: token, ANALYSIS_WEB_ORIGIN: origin, ANALYSIS_V1_DEMO: v1 ? '1' : '0', ANALYSIS_V1_DAILY: daily ? '1' : '0',
  });
  const web = start('pnpm', ['--filter', '@eaa/web', 'dev'], {
    ...childEnv, WEB_HOST: webHost, WEB_PORT: webPort, API_PROXY_TARGET: apiUrl, VITE_ANALYSIS_DEMO: '1',
    VITE_ANALYSIS_V1_DEMO: v1 ? '1' : '0', VITE_ANALYSIS_V1_DAILY: daily ? '1' : '0',
    ...(verifyExamples ? {} : { VITE_ANALYSIS_S05: s05 ? '1' : '0' }),
  });
  const exited = Promise.race([agent.done, api.done, web.done]);
  await Promise.race([
    Promise.all([ready(origin), ready(`${apiUrl}/api/health/system`)]),
    exited.then(() => { throw new Error('A demo service exited during startup'); }),
  ]);
  return { exited };
}

function pass(id, message) {
  console.log('PASS ' + message);
  if (process.env.EAA_OFFLINE_REGRESSION === '1') console.log('EAA_OFFLINE_PASS ' + id);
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
  { label: '上月口语问法', question: '上个月卖了多少？', intent: { kind: 'previous_month' },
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

async function verifyQuestionExamples() {
  const salesCases = acceptanceCases.filter(testCase => testCase.amount !== undefined && testCase.scenario === undefined);
  const monthComparison = {
    tool: 'get_sales_metrics',
    request: { scope: {}, periodIntent: { kind: 'current_month_comparison' } },
    check(result) {
      assert.equal(result.salesAmount, '1557228.00');
      assert.equal(result.comparison.salesRatePercent, '41.16');
    },
  };
  const expected = new Map([
    ...salesCases.map(({ question, amount, count, window, intent }) => [question, {
      tool: 'get_sales_metrics',
      request: { scope: {}, periodIntent: intent },
      check(result) {
        assert.equal(result.salesAmount, amount);
        assert.equal(result.orderCount, count);
        assert.deepEqual([result.period.start, result.period.endExclusive].map(Date.parse), window.map(Date.parse));
      },
    }]),
    ['本月销售额比上月增长多少？', monthComparison],
    ['这个月跟上个月比，怎么样？', monthComparison],
    ['本月哪个区域销售额最低？', {
      tool: 'rank_regions',
      request: { periodIntent: { kind: 'current_month' } },
      check(result) {
        assert.equal(result.salesAmount, '1557228.00');
        assert.deepEqual(result.ranking.regions.map(row => row.salesAmount),
          ['180000.00', '240000.00', '302228.00', '335000.00', '500000.00']);
      },
    }],
    ['分析华东地区本季度销售额下降的原因', {
      tool: 'compare_east_china_sales',
      request: {},
      check(result) {
        assert.equal(result.salesAmount, '987110.00');
        assert.equal(result.quarter.comparison.baselineSalesAmount, '920195.00');
        assert.equal(result.quarter.comparison.salesRatePercent, '7.27');
        assert.equal(result.quarter.branch, 'increased');
        assert.equal(result.quarter.breakdown, null);
      },
    }],
  ]);
  await launch('success', 'single');
  const page = await browser.newPage();
  try {
    await page.goto(origin + '/example');
    const catalog = page.getByRole('region', { name: '问题示例' });
    await catalog.getByRole('listitem').first().waitFor();
    const questions = await catalog.locator('li:not(.examples-question--planned)').allTextContents();
    const planned = catalog.locator('.examples-question--planned');
    assert.ok(await planned.count() > 0);
    assert.equal(await planned.locator('.sr-only').count(), await planned.count());
    assert.deepEqual(questions, [...expected.keys()]);
    assert.equal(await catalog.locator('.examples-requirement').count(), 0);
    await page.getByRole('link', { name: '返回问答' }).click();
    const input = page.getByLabel('输入问题');
    const send = page.getByRole('button', { name: '发送', exact: true });
    const panel = page.getByRole('region', { name: '分析结果' });
    const runIds = [];
    for (const question of questions) {
      const testCase = expected.get(question);
      await input.fill(question);
      const submitted = page.waitForResponse(response => response.url() === origin + '/api/v1/conversation/turns');
      await send.click();
      const response = await submitted;
      assert.equal(response.status(), 200, question);
      const history = await page.request.get(origin + '/api/v1/conversation');
      assert.equal(history.status(), 200);
      const turn = (await history.json()).turns.at(-1);
      assert.equal(turn.question, question);
      assert.equal(turn.requestId, response.request().postDataJSON().requestId);
      const value = turn.response;
      assert.equal(value.mode, 'mock');
      assert.equal(value.status, 'completed');
      testCase.check(value.result);
      await panel.getByText(value.runId, { exact: true }).waitFor();
      runIds.push(value.runId);
      const trace = readFileSync(path.join(directory, 'traces', value.runId + '.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
      assert.equal(trace.at(-1).event, 'run.completed');
      const tools = trace.filter(event => event.event === 'tool.execution.started');
      assert.deepEqual(tools.map(event => event.data.route), ['/internal/tools/' + testCase.tool]);
      assert.deepEqual(tools[0].data.request, testCase.request);
      const charges = readLedger().consumedAttempts.filter(attempt => attempt.runId === value.runId);
      assert.deepEqual(charges.map(attempt => attempt.kind), ['model', 'tool', 'model']);
      assert.ok(charges.every(attempt => attempt.outcome === 'succeeded' && attempt.allocationId === 'web_v1_daily'));
      const completed = trace.filter(event => ['model.request.completed', 'tool.execution.completed'].includes(event.event));
      assert.deepEqual(completed.map(event => event.data.attemptId), charges.map(attempt => attempt.attemptId));
      console.log('PASS /example daily · ' + question + ' · 2M/1T mock');
    }
    assert.equal(new Set(runIds).size, questions.length);
    const ledger = readLedger();
    assert.equal(ledger.consumedAttempts.length, questions.length * 3);
    assert.deepEqual(ledger.reservations, []);
    assert.deepEqual(ledger.uncertainReservations, []);
    await page.reload();
    await panel.getByText(runIds.at(-1), { exact: true }).waitFor();
    const restored = await page.request.get(origin + '/api/v1/conversation');
    assert.equal(restored.status(), 200);
    assert.deepEqual((await restored.json()).turns.map(turn => turn.response.runId), runIds);
    assert.deepEqual(readLedger(), ledger);
  } finally {
    await page.close();
    await stopAll();
    clearFixture();
  }
}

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
    await page.goto(origin + '/chat');
    await page.getByText('离线演示', { exact: true }).waitFor();
    await page.getByRole('button', { name: '演示数据说明' }).hover();
    await page.getByText(/演示数据基准.*2026\/11\/15 20:00/).waitFor();
    if (label === '本月') {
      await page.getByRole('link', { name: '服务诊断' }).click();
      await page.getByRole('button', { name: '检查连接' }).click();
      await page.getByText('Web → Node API → Python Agent 连接正常').waitFor();
      await page.getByRole('link', { name: '经营分析工作台首页' }).click();
      await page.waitForURL(origin + '/');
      await page.getByRole('link', { name: '进入问答', exact: true }).click();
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

async function verifyV1() {
  await launch('success');
  const page = await browser.newPage();
  const s01 = '这个月卖了多少？';
  const s02 = '本月销售额比上月增长多少？';
  const authHeaders = { Origin: origin, 'Content-Type': 'application/json' };
  try {
    await page.goto(origin + '/chat');
    await page.getByRole('banner').getByText('销售总监', { exact: true }).waitFor();
    assert.equal((await page.request.post(origin + '/api/analysis', {
      headers: { ...authHeaders, 'X-EAA-Demo-Actor': 'local-sales-director' }, data: { question: s01 },
    })).status(), 403);
    assert.equal((await fetch(apiUrl + '/api/demo/session', {
      method: 'POST', headers: { Origin: 'http://127.0.0.1:1234' },
    })).status, 403);
    assert.equal((await fetch(agentUrl + '/internal/analysis/run', {
      method: 'POST', headers: { ...authHeaders, Authorization: `Bearer ${token}` },
      body: JSON.stringify({ question: s01 }),
    })).status, 403);
    assert.equal(readLedger().revision, 0);
    const sessionRequests = [];
    page.on('request', request => {
      if (request.url() === origin + '/api/demo/session') sessionRequests.push(request.method());
    });
    async function submit(question, status) {
      await page.getByLabel('输入问题').fill(question);
      const response = page.waitForResponse(result => result.url() === origin + '/api/analysis');
      await page.getByRole('button', { name: '发送', exact: true }).click();
      const result = await response;
      assert.equal(result.status(), status);
      return result.json();
    }
    const sales = await submit(s01, 200);
    assert.equal(sales.result.salesAmount, '1557228.00');
    assert.equal(sales.result.orderCount, '257');
    assert.equal(sales.result.comparison, undefined);
    const comparison = await submit(s02, 200);
    assert.equal(comparison.mode, 'mock');
    assert.notEqual(comparison.runId, sales.runId);
    assert.deepEqual(comparison.result.comparison, {
      basis: 'previous_month_same_progress',
      baselinePeriod: { start: '2026-09-30T16:00:00.000Z', endExclusive: '2026-10-15T12:00:00.000Z' },
      baselineSalesAmount: '1103185.00', salesAmountDelta: '454043.00', salesRatePercent: '41.16',
      baselineTruncated: false,
    });
    assert.deepEqual(sessionRequests, ['POST']);
    const panel = page.getByRole('region', { name: '分析结果' });
    for (const value of ['¥1,557,228.00', '¥1,103,185.00', '¥454,043.00', '41.16%',
      '2026/10/1 00:00 至 2026/10/15 20:00（不含结束时刻）', comparison.runId]) {
      await panel.getByText(value, { exact: true }).waitFor();
    }
    await panel.getByRole('img', { name: /本期与上月同期/ }).locator('canvas').waitFor();
    const ledger = readLedger();
    assert.equal(ledger.revision, 14);
    assert.deepEqual(ledger.totalLimits, { model: 4, tool: 2 });
    for (const [body, kind] of [[sales, 'current_month'], [comparison, 'current_month_comparison']]) {
      const trace = readFileSync(path.join(directory, 'traces', body.runId + '.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
      assert.equal(trace[0].data.actorId, 'local-sales-director');
      assert.equal(trace.at(-1).event, 'run.completed');
      const tool = trace.find(event => event.event === 'tool.execution.started');
      assert.deepEqual(tool.data.request, { scope: {}, periodIntent: { kind } });
      const attempts = ledger.consumedAttempts.filter(attempt => attempt.runId === body.runId);
      assert.deepEqual(attempts.map(attempt => attempt.kind), ['model', 'tool', 'model']);
      assert.ok(attempts.every(attempt => attempt.outcome === 'succeeded'));
      assert.deepEqual(trace.filter(event => ['model.request.completed', 'tool.execution.completed'].includes(event.event))
        .map(event => event.data.attemptId), attempts.map(attempt => attempt.attemptId));
    }
    const rejected = await submit(s02, 429);
    assert.equal(rejected.error.code, 'BUDGET_EXHAUSTED');
    assert.deepEqual(readLedger(), ledger);
    assert.equal(readdirSync(path.join(directory, 'traces')).length, 2);
    await page.getByRole('button', { name: '查看关联分析结果' }).first().click();
    await panel.getByText(sales.runId, { exact: true }).waitFor();
    console.log(`PASS V1 same session S01/S02, verified comparison/chart and separate Run evidence, third request refused · Ledger r${ledger.revision}`);
  } finally {
    await page.close();
    await stopAll();
    clearFixture();
  }
}

async function verifyDaily() {
  const s01 = '这个月卖了多少？';
  const s02 = '本月销售额比上月增长多少？';
  const endpoint = origin + '/api/v1/conversation';
  await launch('success');
  const page = await browser.newPage();
  try {
    assert.equal((await fetch(endpoint)).status, 403);
    assert.equal((await fetch(endpoint + '/session', {
      method: 'POST', headers: { Origin: 'http://127.0.0.1:9000' },
    })).status, 403);
    assert.equal((await fetch(origin + '/api/demo/session', { method: 'POST', headers: { Origin: origin } })).status, 404);
    assert.equal((await fetch(origin + '/api/analysis', { method: 'POST', headers: { Origin: origin } })).status, 503);
    await page.goto(origin + '/chat');
    const input = page.getByLabel('输入问题');
    const send = page.getByRole('button', { name: '发送', exact: true });
    const resultLinks = page.getByRole('button', { name: '查看关联分析结果' });
    const panel = page.getByRole('region', { name: '分析结果' });
    const pending = page.getByText('正在分析，刷新页面可恢复进度…');
    const submit = async (question) => {
      await input.fill(question);
      const sent = page.waitForRequest(request => request.url() === endpoint + '/turns' && request.method() === 'POST');
      await send.click();
      return sent;
    };
    const getHistory = async () => {
      const response = await page.request.get(endpoint);
      assert.equal(response.status(), 200);
      return response.json();
    };
    const postAgain = payload => page.request.post(endpoint + '/turns', { data: payload, headers: { Origin: origin } });

    const first = (await submit(s01)).postDataJSON();
    const expires = Date.now() + 5000;
    while (!(await getHistory()).turns.some(turn => turn.requestId === first.requestId && turn.response === null)) {
      assert.ok(Date.now() < expires, 'first request was never observed pending');
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    const inFlightReplay = await postAgain(first);
    assert.equal(inFlightReplay.status(), 202);
    assert.deepEqual(await inFlightReplay.json(), { status: 'pending', requestId: first.requestId });
    await page.reload();
    await pending.waitFor();
    await resultLinks.first().waitFor();
    const firstTurn = (await getHistory()).turns[0];
    assert.equal(firstTurn.requestId, first.requestId);
    assert.equal(firstTurn.response.result.salesAmount, '1557228.00');
    assert.equal(firstTurn.response.result.orderCount, '257');
    assert.equal(firstTurn.response.mode, 'mock');
    await panel.getByText(firstTurn.response.runId, { exact: true }).waitFor();
    const firstLedger = readLedger();
    assert.equal(firstLedger.revision, 7);

    const finishedReplay = await postAgain(first);
    assert.equal(finishedReplay.status(), 200);
    assert.deepEqual(await finishedReplay.json(), firstTurn.response);
    const conflict = await postAgain({ ...first, question: s02 });
    assert.equal(conflict.status(), 409);
    assert.equal((await conflict.json()).error.code, 'REQUEST_ID_CONFLICT');
    assert.deepEqual(readLedger(), firstLedger);

    const second = (await submit(s02)).postDataJSON();
    await resultLinks.nth(1).waitFor();
    await panel.getByText('¥1,103,185.00', { exact: true }).waitFor();
    await panel.getByText('41.16%', { exact: true }).waitFor();
    const third = (await submit(s01)).postDataJSON();
    await resultLinks.nth(2).waitFor();
    assert.deepEqual([first.question, second.question, third.question], [s01, s02, s01]);
    assert.equal(new Set([first.requestId, second.requestId, third.requestId]).size, 3);
    const completed = (await getHistory()).turns;
    const runIds = completed.map(turn => turn.response.runId);
    assert.equal(new Set(runIds).size, 3);
    assert.equal(completed[2].response.result.salesAmount, completed[0].response.result.salesAmount);

    await page.reload();
    await resultLinks.nth(2).waitFor();
    await panel.getByText(runIds[2], { exact: true }).waitFor();
    await resultLinks.nth(1).click();
    await panel.getByText(runIds[1], { exact: true }).waitFor();
    await panel.getByText('¥454,043.00', { exact: true }).waitFor();
    const ledger = readLedger();
    assert.equal(ledger.revision, 21);
    assert.deepEqual(ledger.totalLimits, { model: 6, tool: 3 });
    assert.deepEqual(ledger.reservations, []);
    assert.deepEqual(ledger.uncertainReservations, []);
    assert.equal(ledger.consumedAttempts.length, 9);
    for (const runId of runIds) {
      const trace = readFileSync(path.join(directory, 'traces', runId + '.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
      const attempts = ledger.consumedAttempts.filter(attempt => attempt.runId === runId);
      assert.equal(trace[0].data.actorId, 'local-sales-director');
      assert.equal(trace.at(-1).event, 'run.completed');
      assert.deepEqual(attempts.map(attempt => attempt.kind), ['model', 'tool', 'model']);
      assert.ok(attempts.every(attempt => attempt.outcome === 'succeeded' && attempt.allocationId === 'web_v1_daily'));
      assert.deepEqual(trace.filter(event => ['model.request.completed', 'tool.execution.completed'].includes(event.event))
        .map(event => event.data.attemptId), attempts.map(attempt => attempt.attemptId));
    }
    const beforeFourth = await getHistory();
    const fourthResponse = page.waitForResponse(response => response.url() === endpoint + '/turns');
    // A history snapshot taken before submission can arrive after a fast quota rejection.
    await page.route(endpoint + '/' + beforeFourth.conversationId, async route => {
      await fourthResponse;
      await route.fulfill({ status: 200, json: beforeFourth });
    }, { times: 1 });
    const fourth = (await submit(s01)).postDataJSON();
    assert.equal((await fourthResponse).status(), 429);
    const quota = page.getByRole('alert').filter({ hasText: '当前问答额度已用完，仍可查看已有结果。' });
    await quota.waitFor();
    const rejectedTurn = (await getHistory()).turns.find(turn => turn.requestId === fourth.requestId);
    assert.equal(rejectedTurn.response.error.code, 'BUDGET_EXHAUSTED');
    assert.equal(rejectedTurn.response.runId, null);
    await page.reload();
    await quota.waitFor();
    await resultLinks.nth(2).waitFor();
    await panel.getByText(runIds[2], { exact: true }).waitFor();
    assert.deepEqual(readLedger(), ledger);
    assert.equal(readdirSync(path.join(directory, 'traces')).length, 3);
    pass('daily', 'V1 daily S01/S02/repeat, refresh in flight and after completion, idempotent delivery, separate profiles, and retained results after 429 · Ledger r21');
  } finally {
    await page.close();
    await stopAll();
    clearFixture();
  }
}


async function verifyConversations() {
  const endpoint = origin + '/api/v1/conversation';
  const exactConversation = /\/chat\/[0-9a-f-]{36}$/;
  const question = '本月销售额是多少？';
  const requestOptions = data => ({ data, headers: { Origin: origin } });
  await launch('success', 'ties', 'increased', 'tool');
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    const input = page.getByLabel('输入问题');
    const create = page.getByRole('button', { name: '新建对话', exact: true });
    const result = page.getByRole('region', { name: '分析结果' });
    const history = async (id = '') => {
      const response = await page.request.get(id ? endpoint + '/' + id : endpoint);
      assert.equal(response.status(), 200);
      return response.json();
    };
    const submit = async () => {
      await input.fill(question);
      const receipt = page.waitForResponse(response => response.url() === endpoint + '/turns');
      await page.getByRole('button', { name: '发送', exact: true }).click();
      return { receipt };
    };
    await page.goto(origin + '/chat');
    await page.waitForURL(exactConversation);
    const original = (await history()).conversationId;
    const originalUrl = origin + '/chat/' + original;
    assert.equal(page.url(), originalUrl);
    const beforeAnyQuestion = readLedger();
    const unauthenticated = await fetch(endpoint + '/new', {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversationId: original }),
    });
    assert.equal(unauthenticated.status, 403);
    assert.deepEqual(readLedger(), beforeAnyQuestion);

    const first = await submit();
    await page.getByText('正在分析，刷新页面可恢复进度…').waitFor();
    assert.equal(await create.isEnabled(), false);
    const other = await context.newPage();
    await other.goto(origin + '/chat');
    await other.waitForURL(originalUrl);
    const busy = await other.request.post(endpoint + '/new', requestOptions({ conversationId: original }));
    assert.equal(busy.status(), 409);
    assert.equal((await busy.json()).error.code, 'ANALYSIS_BUSY');
    assert.equal((await history()).conversationId, original);

    assert.equal((await first.receipt).status(), 200);
    await result.getByText('¥1,557,228.00', { exact: true }).waitFor();
    const old = await history(original);
    assert.equal(old.turns.length, 1);
    const oldResponse = old.turns[0].response;
    assert.equal(oldResponse.mode, 'mock');
    const oldTrace = path.join(directory,'traces',oldResponse.runId + '.jsonl');
    const oldTraceBytes = readFileSync(oldTrace);
    const afterFirst = readLedger();
    assert.equal(afterFirst.revision, 7);

    const forcedFailure = route => route.fulfill({ status: 503, json: {
      status: 'error', runId: null, error: { code: 'CONVERSATION_UNAVAILABLE', message: '模拟新建失败。' },
    } });
    await input.fill('未提交的草稿');
    await page.route(endpoint + '/new', forcedFailure);
    await create.click();
    await page.getByRole('alert').filter({ hasText: '模拟新建失败。' }).waitFor();
    assert.equal(await input.inputValue(), '未提交的草稿');
    assert.equal(page.url(), originalUrl);
    assert.deepEqual(readLedger(), afterFirst);
    await page.unroute(endpoint + '/new', forcedFailure);

    const created = page.waitForResponse(response => response.url() === endpoint + '/new');
    await create.click();
    assert.equal((await created).status(), 200);
    await page.waitForURL(url => exactConversation.test(url.pathname) && url.href !== originalUrl);
    const newState = await history();
    const newUrl = origin + '/chat/' + newState.conversationId;
    await page.waitForURL(newUrl);
    const welcome = page.locator('.welcome');
    await welcome.waitFor();
    assert.notEqual(newState.conversationId, original);
    assert.deepEqual(newState.turns, []);
    assert.equal(await input.inputValue(), '');
    assert.equal(await result.count(), 0);
    await page.reload();
    await welcome.waitFor();
    assert.equal(page.url(), newUrl);
    await page.goBack();
    await page.getByText('旧对话 · 只读', { exact: true }).waitFor();
    assert.equal(page.url(), originalUrl);
    await page.goForward();
    await welcome.waitFor();
    assert.equal(page.url(), newUrl);
    const duplicate = await page.request.post(endpoint + '/new', requestOptions({ conversationId: original }));
    assert.equal(duplicate.status(), 200);
    assert.equal((await duplicate.json()).conversationId, newState.conversationId);

    const oldSubmit = await other.request.post(endpoint + '/turns', requestOptions({
      conversationId: original, requestId: randomUUID(), question,
    }));
    assert.equal(oldSubmit.status(), 409);
    assert.equal((await oldSubmit.json()).error.code, 'CONVERSATION_READ_ONLY');
    await other.goto(originalUrl);
    await other.getByText('旧对话 · 只读', { exact: true }).waitFor();
    assert.equal(await other.getByLabel('输入问题').count(), 0);
    assert.equal(await other.getByRole('button', { name: '新建对话' }).count(), 0);
    await other.getByText(oldResponse.runId, { exact: true }).waitFor();
    assert.deepEqual((await history(original)).turns, old.turns);
    assert.deepEqual(readFileSync(oldTrace), oldTraceBytes);
    assert.deepEqual(readLedger(), afterFirst);
    await other.getByRole('link', { name: '返回当前对话' }).click();
    await other.waitForURL(newUrl);
    await other.locator('.welcome').waitFor();

    const second = await submit();
    assert.equal((await second.receipt).status(), 200);
    const afterSecond = await history(newState.conversationId);
    assert.equal(afterSecond.turns.length, 1);
    const newRun = afterSecond.turns[0].response.runId;
    assert.notEqual(newRun, oldResponse.runId);
    await page.reload();
    await result.getByText(newRun, { exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: '查看关联分析结果' }).count(), 1);
    const finalLedger = readLedger();
    assert.equal(finalLedger.revision, 14);
    assert.deepEqual(finalLedger.consumedAttempts.map(attempt => attempt.kind), ['model','tool','model','model','tool','model']);
    assert.deepEqual(finalLedger.consumedAttempts.slice(0, 3), afterFirst.consumedAttempts);
    assert.equal(readdirSync(path.join(directory,'traces')).length, 2);
    await other.goto(origin + '/chat/' + randomUUID());
    await other.getByRole('alert').filter({ hasText: '未找到该对话' }).waitFor();
    assert.deepEqual(readLedger(), finalLedger);
    console.log('PASS conversation URLs, empty welcome, restoration, pending gate, failed creation, archived read-only, and mock 4M/2T across two Runs');
  } finally {
    await context.close();
    await stopAll();
    clearFixture();
  }
}

async function verifyFollowUp(wrongPeriod) {
  await launch('success', 'ties', 'increased', '', wrongPeriod);
  const context = await browser.newContext();
  await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  const page = await context.newPage();
  const endpoint = origin + '/api/v1/conversation';
  const firstQuestion = '本月销售额是多少？';
  const followUp = '那上月呢？';
  const clarification = '请明确要查询的月份和指标，例如「上月销售额是多少？」。';
  const result = page.getByRole('region', { name: '分析结果' });
  const traces = () => readdirSync(path.join(directory, 'traces')).sort();
  const readTrace = runId => readFileSync(path.join(directory, 'traces', runId + '.jsonl'), 'utf8');
  const history = async () => {
    const response = await page.request.get(endpoint);
    assert.equal(response.status(), 200);
    return response.json();
  };
  async function submit(question, status) {
    await page.getByLabel('输入问题').fill(question);
    const sent = page.waitForResponse(response => response.url() === endpoint + '/turns');
    await page.getByRole('button', { name: '发送', exact: true }).click();
    const receipt = await sent;
    assert.equal(receipt.status(), status, `Unexpected HTTP status for ${question}`);
    return receipt;
  }
  try {
    await page.goto(origin + '/chat');
    await page.waitForURL(/\/chat\/[0-9a-f-]{36}$/);
    const oldUrl = page.url();
    await submit(firstQuestion, 200);
    await result.getByText('¥1,557,228.00', { exact: true }).waitFor();
    const originalState = await history();
    const source = originalState.turns[0].response;
    const sourceTrace = readTrace(source.runId);
    const beforeFollowUp = readLedger();
    assert.equal(source.result.orderCount, '257');
    await page.reload();
    await result.getByText(source.runId, { exact: true }).waitFor();
    const receipt = await submit(followUp, wrongPeriod ? 422 : 200);
    const response = (await history()).turns[1].response;
    assert.notEqual(response.runId, source.runId);
    const records = readTrace(response.runId).trim().split('\n').map(JSON.parse);
    assert.deepEqual(records.find(row => row.event === 'conversation.follow_up.resolved')?.data, {
      sourceRunId: source.runId, metric: 'paid_sales_amount', periodIntent: 'previous_month',
    });
    const ledger = readLedger();
    assert.deepEqual(ledger.consumedAttempts.filter(attempt => attempt.runId === source.runId).map(attempt => attempt.kind),
      ['model', 'tool', 'model']);
    const consumed = ledger.consumedAttempts.filter(attempt => attempt.runId === response.runId).map(attempt => attempt.kind);
    if (wrongPeriod) {
      assert.equal(response.error.code, 'TOOL_ARGUMENTS_INVALID');
      assert.deepEqual(consumed, ['model']);
      assert.ok(records.some(row => row.event === 'model.request.completed'));
      assert.ok(!records.some(row => row.event === 'tool.execution.started'));
      assert.deepEqual(readLedger().consumedAttempts.slice(0, 3), beforeFollowUp.consumedAttempts);
      pass('follow-up-wrong-period', 'follow-up rejects an incorrect model-proposed period before Gateway or tool debit');
      return;
    }
    const currentTrace = readTrace(response.runId);
    const traceNames = traces();
    assert.equal(traceNames.length, 2);
    assert.equal(response.mode, 'mock');
    assert.equal(response.result.salesAmount, '2483540.00');
    assert.equal(response.result.orderCount, '369');
    assert.deepEqual([Date.parse(response.result.period.start), Date.parse(response.result.period.endExclusive)],
      ['2026-10-01T00:00:00+08:00', '2026-11-01T00:00:00+08:00'].map(Date.parse));
    assert.deepEqual(records.find(row => row.event === 'tool.execution.started')?.data.request,
      { scope: {}, periodIntent: { kind: 'previous_month' } });
    assert.deepEqual(consumed, ['model', 'tool', 'model']);
    assert.equal(ledger.revision, 14);
    assert.ok(records.at(-1).event === 'run.completed');
    await result.getByText('¥2,483,540.00', { exact: true }).waitFor();
    await page.reload();
    await result.getByText(response.runId, { exact: true }).waitFor();
    await result.getByText('¥2,483,540.00', { exact: true }).waitFor();
    await page.getByRole('log', { name: '问答记录' }).getByText(followUp, { exact: true }).waitFor();
    const original = await history();
    assert.deepEqual(original.turns.map(turn => turn.question), [firstQuestion, followUp]);
    const replay = await page.request.post(endpoint + '/turns', {
      headers: { Origin: origin }, data: receipt.request().postDataJSON(),
    });
    assert.equal(replay.status(), 200);
    assert.deepEqual(await replay.json(), response);

    const created = page.waitForResponse(res => res.url() === endpoint + '/new');
    await page.getByRole('button', { name: '新建对话', exact: true }).click();
    assert.equal((await created).status(), 200);
    await page.locator('.welcome').waitFor();
    assert.notEqual(page.url(), oldUrl);
    const denied = await page.request.post(endpoint + '/turns', { headers: { Origin: origin }, data: {
      conversationId: original.conversationId, requestId: randomUUID(), question: followUp,
    } });
    assert.equal(denied.status(), 409);
    await submit(followUp, 422);
    assert.deepEqual((await history()).turns[0].response, {
      status: 'error', runId: null, error: { code: 'CLARIFY_FOLLOW_UP', message: clarification },
    });
    await page.reload();
    await page.getByText(clarification, { exact: true }).waitFor();
    assert.equal((await history()).turns.length, 1);
    await page.goto(oldUrl);
    await page.getByText('旧对话 · 只读', { exact: true }).waitFor();
    assert.equal(await page.getByLabel('输入问题').count(), 0);
    assert.equal(await page.getByRole('button', { name: '查看关联分析结果' }).count(), 2);
    assert.deepEqual(traces(), traceNames);
    assert.deepEqual(readLedger(), ledger);
    assert.equal(readTrace(source.runId), sourceTrace);
    assert.equal(readTrace(response.runId), currentTrace);
    pass('follow-up-previous-month', 'clarification, reload, conversation isolation and replay; two distinct successful mock Runs consume 4M/2T');
  } finally {
    await context.close();
    await stopAll();
    clearFixture();
  }
}

async function verifyChatRestore() {
  await launch('success', 'ties', 'increased', 'tool');
  const context = await browser.newContext();
  await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  const page = await context.newPage();
  const endpoint = origin + '/api/v1/conversation';
  const question = '本月销售额是多少？';
  const initial = readLedger();
  const requests = [];
  let submitted = 0;
  page.on('response', response => {
    const url = response.url();
    if (url === endpoint || url === endpoint + '/session') requests.push([url, response.status()]);
  });
  page.on('request', request => {
    if (request.method() === 'POST' && request.url() === endpoint + '/turns') submitted++;
  });
  await page.addInitScript(() => {
    window.restorePresentation = { skeleton: false, oldText: false };
    new MutationObserver(() => {
      window.restorePresentation.skeleton ||= Boolean(document.querySelector('.conversation-skeleton'));
      window.restorePresentation.oldText ||= document.body?.textContent?.includes('正在恢复当前会话…') ?? false;
    }).observe(document, { childList: true, subtree: true, characterData: true });
  });
  const expectIdle = () => page.locator('.welcome').waitFor();
  const viewHistory = async id => {
    const response = await page.request.get(endpoint + '/' + id);
    assert.equal(response.status(), 200);
    return response.json();
  };
  const traces = path.join(directory, 'traces');
  try {
    await page.goto(origin + '/example');
    await page.getByRole('link', { name: '返回问答', exact: true }).click();
    await expectIdle();
    const chatUrl = page.url();
    assert.match(chatUrl, /\/chat\/[0-9a-f-]{36}$/);
    const conversationId = chatUrl.split('/').at(-1);
    const scopedHistory = endpoint + '/' + conversationId;
    assert(requests.some(([url, status]) => url === endpoint && status === 403));
    assert.deepEqual(requests.filter(([url]) => url === endpoint + '/session'), [[endpoint + '/session', 204]]);
    assert(requests.some(([url, status]) => url === endpoint && status === 200));
    const available = await viewHistory(conversationId);
    assert.deepEqual(available.turns, []);
    assert.equal(await page.evaluate(() => window.restorePresentation.oldText), false);

    // Hold the browser clock still while testing both sides of the display threshold.
    const clockStart = Date.now();
    await page.clock.install({ time: clockStart });
    await page.clock.pauseAt(clockStart + 1000);
    const fast = route => route.fulfill({ json: available });
    await page.route(scopedHistory, fast);
    requests.length = 0;
    await page.reload();
    await expectIdle();
    assert.deepEqual(await page.evaluate(() => window.restorePresentation), { skeleton: false, oldText: false });
    assert.deepEqual(requests.filter(([url]) => url === endpoint + '/session'), []);
    await page.unroute(scopedHistory, fast);

    let releaseHistory;
    const holdHistory = new Promise(resolve => { releaseHistory = resolve; });
    const delayed = async route => {
      await holdHistory;
      await route.fulfill({ json: available }).catch(() => {});
    };
    await page.route(scopedHistory, delayed);
    try {
      const attempted = page.waitForRequest(request => request.url() === scopedHistory && request.method() === 'GET');
      await page.reload();
      await attempted;
      const input = page.getByLabel('输入问题');
      assert(await input.isDisabled());
      const composer = page.locator('.message-composer');
      const before = await composer.boundingBox();
      assert(before);
      await page.clock.runFor(249);
      assert.equal(await page.locator('.conversation-skeleton').count(), 0);
      await page.clock.runFor(1);
      await page.locator('.conversation-skeleton').waitFor();
      assert.deepEqual(await composer.boundingBox(), before);
      assert(await input.isDisabled());
      releaseHistory();
      await expectIdle();
      assert.deepEqual(await composer.boundingBox(), before);
      assert.equal(await page.locator('.conversation-skeleton').count(), 0);
      assert.equal(await input.isEnabled(), true);
    } finally {
      releaseHistory();
      await page.unroute(scopedHistory, delayed);
      await page.clock.resume();
    }
    pass('restore-layout', 'chat restore: existing session reused, skeleton hidden through 249ms, stable composer before and after recovery');

    // Only a specific missing/expired credential can renew the cookie.
    const forbidden = route => route.fulfill({ status: 403, json: {
      status: 'error', runId: null, error: { code: 'FORBIDDEN', message: 'fixture forbidden' },
    } });
    requests.length = 0;
    await page.route(scopedHistory, forbidden);
    await page.reload();
    await page.getByRole('alert').filter({ hasText: '暂时无法恢复当前会话。' }).waitFor();
    assert.equal(await page.url(), chatUrl);
    assert(await page.getByLabel('输入问题').isDisabled());
    assert.equal(await page.locator('.conversation-skeleton').count(), 0);
    assert.deepEqual(requests.filter(([url]) => url === endpoint + '/session'), []);
    await page.unroute(scopedHistory, forbidden);
    await page.getByRole('button', { name: '重试恢复' }).click();
    await expectIdle();
    assert.equal(await page.getByRole('alert').count(), 0);
    assert.equal(page.url(), chatUrl);

    const dailyCookie = (await context.cookies(endpoint)).find(cookie => cookie.name === 'eaa_v1_daily');
    assert(dailyCookie);
    await context.addCookies([{ ...dailyCookie, value: 'expired-mock-cookie' }]);
    requests.length = 0;
    await page.reload();
    await expectIdle();
    assert.deepEqual(requests.filter(([url]) => url === endpoint + '/session'), [[endpoint + '/session', 204]]);
    assert.deepEqual((await viewHistory(conversationId)).turns, []);
    assert.deepEqual(readLedger(), initial);
    assert.equal(submitted, 0);
    assert.equal(existsSync(traces) ? readdirSync(traces).length : 0, 0);
    pass('restore-retry', 'chat restore: failure retry stays on the same page, expired cookie renews once, zero new Runs or debits');

    await page.getByLabel('输入问题').fill(question);
    await page.getByRole('button', { name: '发送', exact: true }).click();
    const pending = page.getByText('正在分析，刷新页面可恢复进度…', { exact: true });
    const runningTool = page.locator('.execution-step--running').filter({ hasText: '查询销售数据' });
    await runningTool.waitFor();
    const active = (await viewHistory(conversationId)).turns[0];
    assert.equal(active.response, null);
    const runId = active.execution.runId;
    await page.reload();
    await pending.waitFor();
    assert.equal((await viewHistory(conversationId)).turns[0].execution.runId, runId);
    const result = page.getByRole('region', { name: '分析结果' });
    await result.getByText(runId, { exact: true }).waitFor();
    const completed = (await viewHistory(conversationId)).turns;
    assert.equal(completed.length, 1);
    assert.equal(completed[0].response.runId, runId);
    const settled = readLedger();
    assert.equal(settled.revision, 7);
    assert.deepEqual(settled.consumedAttempts.map(attempt => [attempt.kind, attempt.runId]),
      [['model', runId], ['tool', runId], ['model', runId]]);
    assert.deepEqual(readdirSync(traces), [runId + '.jsonl']);
    const savedTrace = readFileSync(path.join(traces, runId + '.jsonl'));
    await page.reload();
    await result.getByText(runId, { exact: true }).waitFor();
    assert.equal(submitted, 1);
    assert.deepEqual(readLedger(), settled);
    assert.deepEqual(readdirSync(traces), [runId + '.jsonl']);
    assert.deepEqual(readFileSync(path.join(traces, runId + '.jsonl')), savedTrace);
    pass('restore-run', 'chat restore: running and completed Run refreshed without reposting or adding any debit');
  } finally {
    await context.close();
    await stopAll();
    clearFixture();
  }
}

async function verifyOverview() {
  await launch('success', 'accepted');
  const monitor = async (options) => {
    const context = await browser.newContext(options);
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    return context;
  };
  const desktop = await monitor({ viewport: { width: 1440, height: 1000 } });
  const mobile = await monitor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const initial = readLedger();
  const traces = () => {
    const folder = path.join(directory, 'traces');
    return existsSync(folder) ? readdirSync(folder).sort() : [];
  };
  const overviewUrl = origin + '/api/v1/conversation/overview';
  const submitted = [];
  for (const context of [desktop, mobile]) {
    context.on('request', request => {
      if (request.method() === 'POST' && /\/conversation\/(turns|new)(?:\/|$)/.test(new URL(request.url()).pathname)) {
        submitted.push(request.url());
      }
    });
  }
  const kpis = page => page.getByRole('region', { name: '本月核心指标' });
  const expectAmounts = async page => {
    await kpis(page).getByText('¥1,557,228.00', { exact: true }).waitFor();
    await kpis(page).getByText('257 笔', { exact: true }).waitFor();
    await kpis(page).getByText('+41.16%', { exact: true }).waitFor();
    await kpis(page).getByText('上月同期 ¥1,103,185.00', { exact: true }).waitFor();
  };
  try {
    const page = await desktop.newPage();
    const firstRead = page.waitForResponse(response => response.url() === overviewUrl && response.ok());
    await page.goto(origin);
    await page.getByRole('heading', { name: '经营概览', exact: true }).waitFor();
    const normal = await (await firstRead).json();
    assert.equal(new URL(page.url()).pathname, '/');
    await expectAmounts(page);
    await page.getByText('演示数据基准 2026/11/15 20:00 北京时间', { exact: true }).waitFor();
    await page.getByText('2026/10/1 00:00 至 2026/10/15 20:00（不含结束时刻）', { exact: true }).waitFor();
    assert.equal(await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '经营概览' })
      .getAttribute('aria-current'), 'page');
    assert.deepEqual(await page.locator('.overview-regions tbody tr').allTextContents(),
      ['华北¥189,204.00', '西南¥235,910.00', '华南¥272,163.00', '华中¥373,998.00', '华东¥485,953.00']);
    await page.locator('.overview-regions canvas').first().waitFor();
    assert.equal(await page.locator('.overview-content .metric-grid').evaluate(element =>
      getComputedStyle(element).gridTemplateColumns.split(' ').length), 3);
    assert.equal(await page.locator('.overview-regions').evaluate(element =>
      getComputedStyle(element).gridTemplateColumns.split(' ').length), 2);

    const partial = route => route.fulfill({ json: { ...normal, ranking: { status: 'error', reason: 'timeout' } } });
    await page.route(overviewUrl, partial);
    await page.reload();
    await expectAmounts(page);
    await page.getByRole('alert').filter({ hasText: '区域销售额暂不可用' }).waitFor();
    await page.getByText('读取销售数据超时，请重试。', { exact: true }).waitFor();
    assert.equal(await page.locator('.overview-regions table').count(), 0);
    await page.unroute(overviewUrl, partial);
    await page.getByRole('button', { name: '重试加载' }).click();
    await page.getByRole('heading', { name: '区域明细' }).waitFor();
    assert.equal(await page.getByRole('alert').count(), 0);

    const malformed = route => route.fulfill({ json: { ...normal,
      metrics: { status: 'ok', result: { ...normal.metrics.result, current: { salesAmount: 'NaN', orderCount: '257' } } },
    } });
    await page.route(overviewUrl, malformed);
    await page.reload();
    await page.getByRole('alert').filter({ hasText: '本月核心指标暂不可用' }).waitFor();
    await page.getByRole('heading', { name: '区域明细' }).waitFor();
    assert.equal(await kpis(page).count(), 0);
    await page.unroute(overviewUrl, malformed);

    const noBaseline = route => route.fulfill({ json: { ...normal, metrics: { status: 'ok', result: {
      ...normal.metrics.result, baseline: { salesAmount: '0.00' }, change: { salesRatePercent: null },
    } } } });
    await page.route(overviewUrl, noBaseline);
    await page.reload();
    await kpis(page).getByText('不可计算', { exact: true }).waitFor();
    await kpis(page).getByText('上月同期 ¥0.00 · 对比期销售额为零', { exact: true }).waitFor();
    await page.unroute(overviewUrl, noBaseline);

    const phone = await mobile.newPage();
    await phone.goto(origin);
    await expectAmounts(phone);
    const nav = phone.getByRole('navigation', { name: '页面导航' });
    assert.equal(await nav.getByRole('link', { name: '经营概览' }).getAttribute('aria-current'), 'page');
    await nav.getByRole('link', { name: '分析对话' }).waitFor();
    assert.equal(await phone.locator('.overview-content .metric-grid').evaluate(element =>
      getComputedStyle(element).gridTemplateColumns.split(' ').length), 1);
    await phone.locator('.overview-regions').waitFor();
    assert.equal(await phone.locator('.overview-regions').evaluate(element =>
      getComputedStyle(element).gridTemplateColumns.split(' ').length), 1);
    const viewport = await phone.locator('.overview-page').evaluate(element => {
      element.scrollTop = element.scrollHeight;
      return { documentScroll: document.scrollingElement.scrollTop, innerScroll: element.scrollTop,
        withinWidth: element.scrollWidth <= element.clientWidth };
    });
    assert.equal(viewport.documentScroll, 0);
    assert.ok(viewport.innerScroll > 0 && viewport.withinWidth);
    await phone.goto(origin + '/?preview=components');
    await phone.waitForURL('**/preview');
    await phone.goto(origin + '/example');
    await phone.getByRole('heading', { name: '问题示例', exact: true }).waitFor();
    await phone.goto(origin + '/sys');
    await phone.getByRole('heading', { name: '服务诊断', exact: true }).waitFor();
    assert.deepEqual(readLedger(), initial);
    assert.deepEqual(traces(), []);
    assert.deepEqual(submitted, []);

    await page.getByRole('link', { name: '进入问答', exact: true }).click();
    await page.waitForURL(/\/chat\/[0-9a-f-]{36}$/);
    const conversation = page.url();
    const question = '本月销售额是多少？';
    await page.getByLabel('输入问题').fill(question);
    await page.getByRole('button', { name: '发送', exact: true }).click();
    const result = page.getByRole('region', { name: '分析结果' });
    await result.getByText('¥1,557,228.00', { exact: true }).waitFor();
    const spent = readLedger();
    assert.equal(spent.revision, 7);
    assert.deepEqual(spent.consumedAttempts.map(entry => entry.kind), ['model', 'tool', 'model']);
    const runId = spent.consumedAttempts[0].runId;
    await result.getByText(runId, { exact: true }).waitFor();
    assert.deepEqual(traces(), [runId + '.jsonl']);
    const tracePath = path.join(directory, 'traces', runId + '.jsonl');
    const firstTrace = readFileSync(tracePath);
    await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '经营概览' }).click();
    await expectAmounts(page);
    await page.reload();
    await expectAmounts(page);
    await page.getByRole('link', { name: '进入问答', exact: true }).click();
    await page.waitForURL(conversation);
    await result.getByText(runId, { exact: true }).waitFor();
    await page.reload();
    await result.getByText(runId, { exact: true }).waitFor();
    assert.equal(await page.getByRole('log', { name: '问答记录' }).getByText(question, { exact: true }).count(), 1);
    await phone.goto(origin);
    await expectAmounts(phone);
    await nav.getByRole('link', { name: '分析对话' }).click();
    await phone.waitForURL(conversation);
    await phone.getByRole('region', { name: '分析结果' }).getByText(runId, { exact: true }).waitFor();
    await phone.getByLabel('输入问题').waitFor();
    assert.equal(submitted.length, 1);
    assert.deepEqual(readLedger(), spent);
    assert.deepEqual(traces(), [runId + '.jsonl']);
    assert.deepEqual(readFileSync(tracePath), firstTrace);
    pass('overview', 'overview: fixed KPI/ranking, validated degradation and retry, mobile/desktop, original conversation restoration, zero additional debit');
  } finally {
    await mobile.close();
    await desktop.close();
    await stopAll();
    clearFixture();
  }
}

async function verifyLive() {
  const endpoint = origin + '/api/v1/conversation';
  const s01 = '这个月卖了多少？';
  const s05Question = '分析华东地区本季度销售额下降的原因';
  const screenshot = async (page, name) => {
    if (process.env.EAA_LIVE_SCREENSHOTS) {
      await page.screenshot({ path: path.join(process.env.EAA_LIVE_SCREENSHOTS, name + '.png') });
    }
  };
  async function submit(page, question) {
    await page.getByLabel('输入问题').fill(question);
    const sent = page.waitForRequest(request => request.url() === endpoint + '/turns' && request.method() === 'POST');
    await page.getByRole('button', { name: '发送', exact: true }).click();
    return (await sent).postDataJSON();
  }
  async function turnFor(page, requestId) {
    const response = await page.request.get(endpoint);
    assert.equal(response.status(), 200);
    const turn = (await response.json()).turns.find(item => item.requestId === requestId);
    assert.ok(turn);
    return turn;
  }
  const runTrace = runId => readFileSync(path.join(directory, 'traces', runId + '.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  for (const fixture of [
    { pause: 'model', phase: 'understand', label: '理解问题并选择工具', kinds: ['model'] },
    { pause: 'tool', phase: 'query_sales', label: '查询销售数据', kinds: ['model', 'tool'] },
  ]) {
    await launch('success', 'ties', 'increased', fixture.pause);
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
    try {
      await page.goto(origin + '/chat');
      const { requestId, conversationId } = await submit(page, s01);
      const dialogue = page.getByRole('region', { name: '问题与对话记录' });
      const stop = page.getByRole('button', { name: '停止分析' });
      const liveStep = dialogue.locator('.execution-step--running').filter({ hasText: fixture.label });
      await liveStep.waitFor();
      const running = await turnFor(page, requestId);
      assert.equal(running.response, null);
      assert.equal(running.execution.steps.at(-1).phase, fixture.phase);
      assert.ok(running.execution.steps.every(step =>
        Object.keys(step).every(key => ['phase', 'sequence', 'state', 'durationMs'].includes(key))));
      const url = endpoint + '/turns/' + requestId + '/stop';
      if (fixture.pause === 'tool') {
        assert.equal((await fetch(url, { method: 'POST', headers: { Origin: origin } })).status, 403);
        const unknown = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
        const missing = await page.request.post(endpoint + '/turns/' + unknown + '/stop', { headers: { Origin: origin } });
        assert.equal(missing.status(), 404);
        const restored = page.waitForResponse(r => r.url() === endpoint + '/' + conversationId && r.request().method() === 'GET');
        await page.reload();
        assert.equal((await restored).status(), 200);
        await liveStep.waitFor();
        assert.equal((await turnFor(page, requestId)).execution.runId, running.execution.runId);
        await screenshot(page, 'v1-running-tool');
      }
      const receipt = page.waitForResponse(response => response.url() === url);
      const clickLog = page.waitForEvent('console', {
        predicate: message => message.type() === 'info' && message.text().startsWith('analysis.stop.clicked'),
      });
      await stop.click();
      assert.equal((await receipt).status(), 202);
      const browserClick = await (await clickLog).args()[1].jsonValue();
      assert.equal(browserClick.runId, running.execution.runId);
      assert.equal(browserClick.requestId, requestId);
      assert.ok(Number.isFinite(Date.parse(browserClick.clickedAt)));
      await dialogue.getByText('分析已停止。', { exact: true }).waitFor();
      const stopped = await turnFor(page, requestId);
      assert.equal(stopped.response.error.code, 'ANALYSIS_CANCELLED');
      assert.equal(stopped.execution.state, 'cancelled');
      assert.equal(stopped.execution.runId, running.execution.runId);
      assert.equal(stopped.execution.steps.at(-1).state, 'cancelled');
      const ledger = readLedger();
      assert.deepEqual(ledger.consumedAttempts.map(a => a.kind), fixture.kinds);
      assert.ok(ledger.consumedAttempts.every(a => a.runId === stopped.execution.runId));
      assert.deepEqual(ledger.reservations, []);
      assert.deepEqual(ledger.uncertainReservations, []);
      const trace = runTrace(stopped.execution.runId);
      assert.equal(trace.at(-1).event, 'run.cancelled');
      assert.ok(trace.at(-1).data.cleanupMs < 1000);
      assert.equal(trace.filter(r => r.event === 'phase.admitted').length, fixture.kinds.length);
      assert.equal(trace.filter(r => r.event === 'tool.execution.started').length, fixture.pause === 'tool' ? 1 : 0);
      assert.ok(!trace.some(r => r.event === 'run.completed'));
      const repeated = await page.request.post(url, { headers: { Origin: origin } });
      assert.deepEqual(await repeated.json(), { status: 'settled', requestId });
      await page.reload();
      await dialogue.getByText('分析已停止。', { exact: true }).waitFor();
      assert.equal(await dialogue.getByText('服务健康检查', { exact: true }).count(), 0);
      await page.getByRole('link', { name: '服务诊断' }).click();
      await page.waitForURL('**/sys');
      await page.getByText(running.execution.runId, { exact: true }).waitFor();
      assert.equal(await page.locator('time').getAttribute('datetime'), browserClick.clickedAt);
      await page.getByRole('link', { name: '经营分析工作台首页' }).click();
      await page.waitForURL(origin + '/');
      await page.getByRole('link', { name: '进入问答', exact: true }).click();
      await page.waitForURL(origin + '/chat/' + conversationId);
      await dialogue.getByText('分析已停止。', { exact: true }).waitFor();
      assert.deepEqual((await turnFor(page, requestId)).execution, stopped.execution);
      assert.deepEqual(readLedger(), ledger);
      if (fixture.pause === 'tool') {
        await screenshot(page, 'v1-stopped-tool');
        const next = await submit(page, s01);
        await page.getByRole('region', { name: '分析结果' }).getByText('¥1,557,228.00', { exact: true }).waitFor();
        const restoredRun = await turnFor(page, next.requestId);
        assert.notEqual(restoredRun.response.runId, stopped.execution.runId);
        assert.deepEqual(readLedger().consumedAttempts.filter(a => a.runId === restoredRun.response.runId).map(a => a.kind),
          ['model', 'tool', 'model']);
      }
      pass('stop-' + fixture.pause, 'live stop in ' + fixture.pause + ', phase projection, terminal, charge, refresh and repeat stop');
    } finally {
      await page.close();
      await stopAll();
      clearFixture();
    }
  }

  await launch('success', 'ties', 'customer', 'breakdown');
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  try {
    await page.goto(origin + '/chat');
    const { requestId } = await submit(page, s05Question);
    const dialogue = page.getByRole('region', { name: '问题与对话记录' });
    await dialogue.locator('.execution-step--running').filter({ hasText: '查询负向金额贡献' }).waitFor();
    assert.deepEqual((await turnFor(page, requestId)).execution.steps.map(step => step.phase),
      ['understand', 'compare_quarter', 'decide_breakdown', 'breakdown']);
    const panel = page.getByRole('region', { name: '分析结果' });
    await panel.getByText('客户负向金额贡献', { exact: true }).waitFor();
    const completed = await turnFor(page, requestId);
    assert.deepEqual(completed.execution.steps.map(step => step.phase),
      ['understand', 'compare_quarter', 'decide_breakdown', 'breakdown', 'answer']);
    assert.equal(completed.execution.state, 'completed');
    assert.deepEqual(readLedger().consumedAttempts.map(a => a.kind), ['model', 'tool', 'model', 'tool', 'model']);
    await dialogue.getByText('执行记录', { exact: true }).click();
    await screenshot(page, 'v1-s05-stages');
    pass('live-s05', 'live S05 shows the observed second tool and consumes exactly 3M/2T');
  } finally {
    await page.close();
    await stopAll();
    clearFixture();
  }
}

async function verifyS03() {
  const question = '本月哪个区域销售额最低？';
  const cases = [
    ['ties', ['1', '1', '2', '3', '4'], ['0.00', '0.00', '315000.00', '420000.00', '822228.00']],
    ['single', ['1', '2', '3', '4', '5'], ['180000.00', '240000.00', '302228.00', '335000.00', '500000.00']],
    ['zero', ['1', '1', '1', '1', '1'], ['0.00', '0.00', '0.00', '0.00', '0.00']],
    ['empty', [], []],
  ];
  const names = ['华东', '华南', '华北', '华中', '西南'];
  for (const [scenario, ranks, amounts] of cases) {
    await launch('success', scenario);
    const page = await browser.newPage();
    try {
      await page.goto(origin + '/example');
      const ranking = page.getByRole('region', { name: '区域销售排名' });
      await ranking.getByText(question, { exact: true }).waitFor();
      assert.equal(await ranking.getByText('需在日常问答中启用区域排名').count(), 0);
      await page.getByRole('link', { name: '返回问答' }).click();
      const panel = page.getByRole('region', { name: '分析结果' });
      const input = page.getByLabel('输入问题');
      const send = page.getByRole('button', { name: '发送', exact: true });
      const links = page.getByRole('button', { name: '查看关联分析结果' });
      const submit = async (prompt, count) => {
        await input.fill(prompt);
        await send.click();
        await links.nth(count - 1).waitFor();
        const response = await page.request.get(origin + '/api/v1/conversation');
        assert.equal(response.status(), 200);
        return (await response.json()).turns[count - 1].response;
      };
      await page.getByRole('button', { name: question }).waitFor();
      const result = await submit(question, 1);
      assert.equal(result.mode, 'mock');
      assert.equal(result.result.salesAmount, ['zero', 'empty'].includes(scenario) ? '0.00' : '1557228.00');
      assert.deepEqual(result.result.ranking.regions, ranks.map((rank, i) => ({
        regionId: String(i + 1), regionName: names[i], salesAmount: amounts[i], rank,
      })));
      await panel.getByText(result.runId, { exact: true }).waitFor();
      if (ranks.length) {
        const table = panel.getByRole('table');
        assert.equal(await table.locator('tbody tr').count(), 5);
        const rows = await table.locator('tbody tr').all();
        for (const [i, row] of rows.entries()) {
          const display = '¥' + BigInt(amounts[i].split('.')[0]).toLocaleString('en-US') + '.' + amounts[i].split('.')[1];
          assert.deepEqual(await row.locator('td').allTextContents(), [ranks[i], names[i], display]);
        }
      } else {
        await panel.getByText('没有可排名的区域', { exact: true }).waitFor();
        assert.equal(await panel.getByRole('table').count(), 0);
      }
      const answers = {
        ties: '本月华东、华南的已支付销售额并列最低，为 ¥0.00。',
        single: '本月华东的已支付销售额最低，为 ¥180,000.00。',
        zero: '本月全部 5 个区域并列最低，已支付销售额均为 ¥0.00。',
        empty: '本月没有可排名的区域。',
      };
      await page.getByText(answers[scenario], { exact: true }).waitFor();
      const ledger = readLedger();
      assert.equal(ledger.revision, 7);
      const trace = readFileSync(path.join(directory, 'traces', result.runId + '.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
      const tool = trace.find(event => event.event === 'tool.execution.started');
      assert.equal(tool.data.route, '/internal/tools/rank_regions');
      assert.deepEqual(tool.data.request, { periodIntent: { kind: 'current_month' } });
      assert.equal(trace.at(-1).event, 'run.completed');
      assert.deepEqual(trace.find(event => event.event === 'evidence.accepted').data.evidence.ranking, result.result.ranking);
      const attempts = ledger.consumedAttempts;
      assert.deepEqual(attempts.map(attempt => [attempt.runId, attempt.kind, attempt.outcome]),
        ['model', 'tool', 'model'].map(kind => [result.runId, kind, 'succeeded']));

      if (scenario === 'ties') {
        await page.reload();
        await page.getByText(answers.ties, { exact: true }).waitFor();
        await panel.getByText(result.runId, { exact: true }).waitFor();
        await panel.getByRole('table').waitFor();
        assert.deepEqual(readLedger(), ledger);
        assert.equal((await submit('这个月卖了多少？', 2)).result.orderCount, '257');
        assert.equal((await submit('本月销售额比上月增长多少？', 3)).result.comparison.salesRatePercent, '41.16');
        await links.first().click();
        await panel.getByText(result.runId, { exact: true }).waitFor();
        await panel.getByRole('table').waitFor();
        assert.equal(readLedger().revision, 21);
      }
      console.log(`PASS S03 ${scenario} · 5-region ranking or verified empty state · Run ${result.runId}`);
    } finally {
      await page.close();
      await stopAll();
      clearFixture();
    }
  }
}

async function verifyS05() {
  const question = '分析华东地区本季度销售额下降的原因';
  const cases = [
    ['increased', 'increased', null, '987110.00', '920195.00', '7.27', '下降前提不成立'],
    ['customer', 'declined', 'customer', '600000.00', '1000000.00', '-40.00', '客户负向金额贡献'],
    ['product', 'declined', 'product', '600000.00', '1000000.00', '-40.00', '商品负向金额贡献'],
    ['unchanged', 'unchanged', null, '100000.00', '100000.00', '0.00', '两期持平'],
    ['no-orders', 'no_orders', null, '0.00', '0.00', null, '均无已支付订单'],
    ['error', null, null, null, null, null, '销售数据暂不可用'],
  ];
  for (const [scenario, branch, dimension, amount, baseline, rate, visibleText] of cases) {
    await launch('success', 'ties', scenario);
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    try {
      await page.goto(origin + '/chat');
      const panel = page.getByRole('region', { name: '分析结果' });
      const input = page.getByLabel('输入问题');
      const send = page.getByRole('button', { name: '发送', exact: true });
      const submit = async (prompt, confirmation) => {
        const pending = page.waitForResponse(response => response.request().method() === 'POST' &&
          response.url().startsWith(origin + '/api/v1/conversation/'));
        await input.fill(prompt);
        await send.click();
        await pending;
        if (confirmation) await page.getByText(confirmation, { exact: false }).first().waitFor();
        const response = await page.request.get(origin + '/api/v1/conversation');
        assert.equal(response.status(), 200);
        return (await response.json()).turns.at(-1).response;
      };
      await page.getByRole('button', { name: question, exact: true }).waitFor();
      const value = await submit(question, visibleText);
      const ledger = readLedger();
      const trace = readFileSync(path.join(directory, 'traces', value.runId + '.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
      const tools = trace.filter(event => event.event === 'tool.execution.started').map(event => event.data.route);
      assert.deepEqual(tools, ['/internal/tools/compare_east_china_sales',
        ...(dimension ? ['/internal/tools/breakdown_east_china_sales'] : [])]);
      const phases = !branch ? ['model', 'tool'] : dimension ? ['model', 'tool', 'model', 'tool', 'model'] : ['model', 'tool', 'model'];
      assert.deepEqual(ledger.consumedAttempts.map(({ runId, kind }) => [runId, kind]), phases.map(kind => [value.runId, kind]));
      if (!branch) {
        assert.equal(value.status, 'error');
        assert.equal(value.error.code, 'DATA_SOURCE_UNAVAILABLE');
        assert.ok(trace.some(event => event.event === 'tool.execution.completed' && event.data.httpStatus === 503));
        assert.equal(trace.some(event => event.event === 'run.completed'), false);
      } else {
        assert.equal(value.mode, 'mock');
        const { result } = value;
        assert.equal(result.quarter.branch, branch);
        assert.equal(result.salesAmount, amount);
        assert.equal(result.quarter.comparison.baselineSalesAmount, baseline);
        assert.equal(result.quarter.comparison.salesRatePercent, rate);
        assert.deepEqual(value.steps.map(step => step.kind), phases);
        assert.equal(trace.at(-1).event, 'run.completed');
        const decision = trace.find(event => event.event === 'analysis.branch.selected').data;
        assert.deepEqual(decision, { branch, analysisId: result.analysisId,
          dimension, nextTool: dimension ? 'breakdown_east_china_sales' : null });
        await panel.getByText(value.runId, { exact: true }).waitFor();
        if (dimension) {
          const rows = await panel.getByRole('table').locator('tbody tr').all();
          assert.equal(rows.length, 2);
          assert.deepEqual(await rows[0].locator('td').allTextContents(), dimension === 'customer'
            ? ['演示客户1', '¥180,000.00', '¥460,000.00', '-¥280,000.00']
            : ['演示商品1', '¥200,000.00', '¥500,000.00', '-¥300,000.00']);
        } else {
          assert.equal(await panel.getByRole('table').count(), 0);
        }
        await page.reload();
        await panel.getByText(value.runId, { exact: true }).waitFor();
        assert.deepEqual(readLedger(), ledger);
        if (process.env.EAA_S05_SCREENSHOT && ['increased', 'product'].includes(scenario)) {
          await page.screenshot({ path: path.join(process.env.EAA_S05_SCREENSHOT, `s05-${scenario}.png`), fullPage: true });
        }
        if (scenario === 'product') {
          assert.equal((await submit('这个月卖了多少？', '1,557,228.00')).result.orderCount, '257');
          assert.equal((await submit('本月销售额比上月增长多少？', '41.16')).result.comparison.salesRatePercent, '41.16');
          assert.equal((await submit('本月哪个区域销售额最低？', '并列最低')).result.ranking.regions.length, 5);
          const exhausted = readLedger();
          const traceCount = readdirSync(path.join(directory, 'traces')).length;
          assert.equal(exhausted.consumedAttempts.filter(x => x.kind === 'model').length, 9);
          assert.equal(exhausted.consumedAttempts.filter(x => x.kind === 'tool').length, 5);
          assert.equal((await submit(question, '当前问答额度已用完')).error.code, 'BUDGET_EXHAUSTED');
          assert.deepEqual(readLedger(), exhausted);
          assert.equal(readdirSync(path.join(directory, 'traces')).length, traceCount);
        }
      }
      console.log(`PASS S05 ${scenario} · ${phases.join('→')} · ${value.runId}`);
    } finally {
      await page.close();
      await stopAll();
      clearFixture();
    }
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
    if (verifyChatRestoreMode) await verifyChatRestore();
    else if (verifyOverviewMode) await verifyOverview();
    else if (verifyLiveMode) await verifyLive();
    else if (verifyConversationMode) await verifyConversations();
    else if (verifyFollowUpMode) {
      await verifyFollowUp(false);
      await verifyFollowUp(true);
    }
    else if (verifyExamples) await verifyQuestionExamples();
    else if (s05) await verifyS05();
    else if (s03) await verifyS03();
    else if (daily) await verifyDaily();
    else if (v1) await verifyV1();
    else for (const testCase of acceptanceCases) await verifyScenario(testCase);
  } else {
    const { exited } = await launch('success', 'ties', process.env.EAA_S05_DEMO_CASE ?? 'increased', process.env.EAA_DEMO_PAUSE_STAGE ?? '');
    const description = overview ? 'sales overview and daily conversation with no real data source' :
      s05 ? 'East China quarter analysis and 9M/5T of mock budget' :
      s03 ? 'regional ranking and 6M/3T of mock budget' :
      daily ? 'daily conversation and 6M/3T of mock budget' :
      v1 ? 'one local session and 4M/2T of mock budget' : 'a fresh temporary Ledger for each mock Run';
    console.log(`Offline Web demo: ${origin}${overview ? '/' : '/chat'} · ${description}`);
    await exited;
  }
} finally {
  await browser?.close();
  await stopAll();
  clearFixture();
}
