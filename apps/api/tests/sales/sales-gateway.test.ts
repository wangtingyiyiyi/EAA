import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { createConnection } from 'node:net';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createApp } from '../../src/app.js';
import type { SalesRepository } from '../../src/sales/repository.js';
import { createSalesMetricsGateway } from '../../src/sales/gateway.js';

async function listen(server: Server): Promise<string> {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No server address');
  return `http://127.0.0.1:${address.port}`;
}

async function close(server: Server): Promise<void> {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}

async function freePort(): Promise<number> {
  const server = createServer();
  await listen(server);
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No free port');
  const port = address.port;
  await close(server);
  return port;
}

const success = {
  status: 'ok' as const,
  tool: 'get_sales_metrics' as const,
  context: {
    analysisId: 'analysis-http-1', analysisAsOf: '2026-11-15T12:00:00.000Z',
    datasetVersion: 'm1.3-sales-data-v1', metricDefinitionVersion: 'm1.4-sales-metrics-v1',
    calculationVersion: 'm1.4-02-sales-tools-v1', timezone: 'Asia/Shanghai' as const,
    currency: 'CNY' as const, metric: 'paid_sales_amount' as const, scope: {},
    comparisonMode: 'single' as const, comparisonBasis: null,
    currentPeriod: {
      start: '2026-09-30T16:00:00.000Z', endExclusive: '2026-10-31T16:00:00.000Z',
    },
    baselinePeriod: null, baselineTruncated: false, coverageStatus: 'complete' as const,
  },
  current: { salesAmount: '2483540.00', orderCount: '369', averageOrderValue: '6730.46' },
  baseline: null, change: null,
  matching: { current: 'has_orders' as const, baseline: null }, warnings: [],
};

test('AC-01/03: fixed HTTP route rejects missing or wrong Bearer tokens before gateway access', async () => {
  const received: unknown[] = [];
  const app = createApp('http://127.0.0.1:1', 100, {
    bearerToken: 'test-only-token', requestTimeoutMs: 500,
    getSalesMetrics: async value => { received.push(value); return success; },
  });
  const server = createServer(app);
  try {
    const baseUrl = await listen(server);
    const body = JSON.stringify({
      scope: {},
      currentPeriod: {
        start: '2026-10-01T00:00:00+08:00',
        endExclusive: '2026-11-01T00:00:00+08:00',
      },
    });
    for (const authorization of [undefined, 'Bearer wrong-token']) {
      const response = await fetch(`${baseUrl}/internal/tools/get_sales_metrics`, {
        method: 'POST', headers: {
          'content-type': 'application/json',
          ...(authorization ? { authorization } : {}),
        }, body,
      });
      assert.equal(response.status, 401);
      assert.deepEqual(await response.json(), {
        status: 'error', code: 'UNAUTHORIZED', message: 'Unauthorized.',
      });
    }
    assert.equal(received.length, 0);

    const response = await fetch(`${baseUrl}/internal/tools/get_sales_metrics`, {
      method: 'POST', headers: {
        'content-type': 'application/json', authorization: 'Bearer test-only-token',
      }, body,
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), success);
    assert.deepEqual(received, [JSON.parse(body)]);

    const unexposed = await fetch(`${baseUrl}/internal/tools/analyze_sales_by_dimension`, {
      method: 'POST', headers: {
        'content-type': 'application/json', authorization: 'Bearer test-only-token',
      }, body,
    });
    assert.equal(unexposed.status, 404);
    assert.equal(received.length, 1);
  } finally {
    await close(server);
  }
});

test('AC-04/05/06: gateway rejects untrusted structure before Repository and injects fixed context', async () => {
  const queries: unknown[] = [];
  const repository: SalesRepository = {
    async getMetrics(query) {
      queries.push(query);
      return { current: { salesAmount: '2483540.00', orderCount: '369' }, baseline: null };
    },
    async getDimension() { throw new Error('dimension gateway is not exposed'); },
  };
  const gateway = createSalesMetricsGateway(repository, () => 'analysis-gateway-1');
  const currentPeriod = {
    start: '2026-10-01T00:00:00+08:00', endExclusive: '2026-11-01T00:00:00+08:00',
  };
  for (const override of [
    { sql: 'SELECT * FROM sales_orders' },
    { datasetVersion: 'model-controlled' },
    { analysisAsOf: '2099-01-01T00:00:00Z' },
    { authorizedScope: 'all_regions' },
  ]) {
    const result = await gateway({ scope: {}, currentPeriod, ...override });
    assert.equal(result.status, 'error');
    if (result.status === 'error') assert.equal(result.code, 'INVALID_ARGUMENT');
  }
  assert.equal(queries.length, 0);

  const result = await gateway({ scope: {}, currentPeriod });
  assert.equal(result.status, 'ok');
  if (result.status !== 'ok') return;
  assert.deepEqual(queries, [{
    scope: {},
    currentPeriod: {
      start: '2026-09-30T16:00:00.000Z', endExclusive: '2026-10-31T16:00:00.000Z',
    },
  }]);
  assert.deepEqual({
    analysisId: result.context.analysisId,
    analysisAsOf: result.context.analysisAsOf,
    datasetVersion: result.context.datasetVersion,
    metricDefinitionVersion: result.context.metricDefinitionVersion,
    calculationVersion: result.context.calculationVersion,
    timezone: result.context.timezone,
    coverageStatus: result.context.coverageStatus,
  }, {
    analysisId: 'analysis-gateway-1',
    analysisAsOf: '2026-11-15T12:00:00.000Z',
    datasetVersion: 'm1.3-sales-data-v1',
    metricDefinitionVersion: 'm1.4-sales-metrics-v1',
    calculationVersion: 'm1.4-02-sales-tools-v1',
    timezone: 'Asia/Shanghai', coverageStatus: 'complete',
  });
  assert.deepEqual(result.current, {
    salesAmount: '2483540.00', orderCount: '369', averageOrderValue: '6730.46',
  });
});

test('AC-07/08/09: HTTP parsing, safe error mapping and response deadline are bounded', async () => {
  const cases = [
    ['INVALID_ARGUMENT', 400], ['INVALID_SCOPE', 400], ['INCOMPARABLE_PERIODS', 400],
    ['COVERAGE_INSUFFICIENT', 400], ['FORBIDDEN', 403], ['COVERAGE_UNKNOWN', 503],
    ['RECONCILIATION_FAILED', 503], ['DATA_SOURCE_UNAVAILABLE', 503], ['QUERY_TIMEOUT', 504],
  ] as const;
  for (const [code, expectedStatus] of cases) {
    const error = {
      status: 'error' as const, tool: 'get_sales_metrics' as const, code,
      message: `safe-${code}`, analysisId: 'analysis-error',
      retryable: code === 'DATA_SOURCE_UNAVAILABLE' || code === 'QUERY_TIMEOUT',
    };
    const app = createApp('http://127.0.0.1:1', 100, {
      bearerToken: 'test-only-token', requestTimeoutMs: 500,
      getSalesMetrics: async () => error,
    });
    const server = createServer(app);
    try {
      const baseUrl = await listen(server);
      const response = await fetch(`${baseUrl}/internal/tools/get_sales_metrics`, {
        method: 'POST', headers: {
          'content-type': 'application/json', authorization: 'Bearer test-only-token',
        }, body: JSON.stringify({ scope: {}, currentPeriod: {
          start: '2026-10-01T00:00:00+08:00', endExclusive: '2026-11-01T00:00:00+08:00',
        } }),
      });
      assert.equal(response.status, expectedStatus);
      assert.deepEqual(await response.json(), error);
    } finally { await close(server); }
  }

  let parsingCalls = 0;
  const parsingServer = createServer(createApp('http://127.0.0.1:1', 100, {
    bearerToken: 'test-only-token', requestTimeoutMs: 500,
    getSalesMetrics: async () => { parsingCalls++; return success; },
  }));
  try {
    const baseUrl = await listen(parsingServer);
    for (const request of [
      { headers: { authorization: 'Bearer test-only-token', 'content-type': 'text/plain' }, body: '{}' },
      { headers: { authorization: 'Bearer test-only-token', 'content-type': 'application/json' }, body: '{' },
    ]) {
      const response = await fetch(`${baseUrl}/internal/tools/get_sales_metrics`, {
        method: 'POST', ...request,
      });
      assert.ok([400, 415].includes(response.status));
      assert.doesNotMatch(await response.text(), /SyntaxError|stack|test-only-token/);
    }
    assert.equal(parsingCalls, 0);
  } finally { await close(parsingServer); }

  for (const probe of [
    {
      expectedStatus: 503, timeout: 500,
      getSalesMetrics: () => { throw new Error('postgresql://user:secret@host/db SELECT private'); },
    },
    {
      expectedStatus: 504, timeout: 25,
      getSalesMetrics: async () => new Promise<never>(() => {}),
    },
  ]) {
    const server = createServer(createApp('http://127.0.0.1:1', 100, {
      bearerToken: 'test-only-token', requestTimeoutMs: probe.timeout,
      getSalesMetrics: probe.getSalesMetrics,
    }));
    try {
      const baseUrl = await listen(server);
      const response = await fetch(`${baseUrl}/internal/tools/get_sales_metrics`, {
        method: 'POST', headers: {
          'content-type': 'application/json', authorization: 'Bearer test-only-token',
        }, body: '{}', signal: AbortSignal.timeout(2000),
      });
      assert.equal(response.status, probe.expectedStatus);
      assert.doesNotMatch(await response.text(), /postgresql|secret|SELECT|stack|test-only-token/);
    } finally { await close(server); }
  }
});

test('AC-09/11: API runtime is import-safe, loopback-only and releases its database client', async () => {
  const previousPort = process.env.API_PORT;
  process.env.API_PORT = '0';
  try {
    const runtime = await import('../../src/index.js');
    assert.equal(typeof runtime.readApiRuntimeConfig, 'function');
    assert.equal(typeof runtime.startApiRuntime, 'function');
    assert.throws(() => runtime.readApiRuntimeConfig({ API_HOST: '0.0.0.0' }), /loopback/);
    assert.throws(() => runtime.readApiRuntimeConfig({
      INTERNAL_TOOL_BEARER_TOKEN: 'too-short',
    }), /at least 32 bytes/);
    assert.throws(() => runtime.readApiRuntimeConfig({
      INTERNAL_TOOL_HTTP_TIMEOUT_MS: '10000',
    }), /INTERNAL_TOOL_HTTP_TIMEOUT_MS/);

    let disconnects = 0;
    const port = await freePort();
    const api = runtime.startApiRuntime({
      API_HOST: '127.0.0.1', API_PORT: String(port),
      INTERNAL_TOOL_BEARER_TOKEN: 'test-only-token-with-32-bytes-minimum',
      INTERNAL_TOOL_HTTP_TIMEOUT_MS: '12000',
      DATABASE_URL: 'postgresql://not-opened:not-printed@127.0.0.1/example',
    }, {
      createDatabaseClient: () => ({
        async $disconnect() { disconnects++; },
      }) as never,
      log: () => {},
    });
    await api.ready;
    assert.equal(api.server.requestTimeout, 12000);
    const address = api.server.address();
    assert.ok(address && typeof address !== 'string');
    assert.equal(address.address, '127.0.0.1');
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/health`)).status, 200);
    await api.close();
    await api.close();
    assert.equal(api.server.listening, false);
    assert.equal(disconnects, 1);

    let databaseCreations = 0;
    const disabledPort = await freePort();
    const disabled = runtime.startApiRuntime({
      API_HOST: '127.0.0.1', API_PORT: String(disabledPort),
      INTERNAL_TOOL_HTTP_TIMEOUT_MS: '12000',
      DATABASE_URL: 'postgresql://must:not@be-opened/disabled',
    }, {
      createDatabaseClient: () => { databaseCreations++; return {} as never; },
      log: () => {},
    });
    await disabled.ready;
    const disabledResponse = await fetch(
      `http://127.0.0.1:${disabledPort}/internal/tools/get_sales_metrics`,
      { method: 'POST', headers: {
        'content-type': 'application/json', authorization: 'Bearer any-value',
      }, body: '{}' },
    );
    assert.equal(disabledResponse.status, 503);
    assert.equal(databaseCreations, 0);
    await disabled.close();
  } finally {
    if (previousPort === undefined) delete process.env.API_PORT;
    else process.env.API_PORT = previousPort;
  }
});

test('S03 and S05 Gateways default on for daily Web and stay isolated from one-time Web', async () => {
  const { startApiRuntime } = await import('../../src/index.js');
  const toolToken = 'test-only-ranking-tool-token-32-bytes';
  const webToken = 'test-only-ranking-web-token-32-bytes';
  const daily = { ANALYSIS_V1_DAILY: '1', AGENT_WEB_RUN_TOKEN: webToken };
  const profiles = [
    { extra: daily, ranking: 400, quarter: 400 },
    { extra: { ...daily, ANALYSIS_S03: '0' }, ranking: 503, quarter: 400 },
    { extra: { ...daily, ANALYSIS_S05: '0' }, ranking: 400, quarter: 503 },
    { extra: { ANALYSIS_V1_DEMO: '1', AGENT_WEB_RUN_TOKEN: webToken, ANALYSIS_S03: '1', ANALYSIS_S05: '1' }, ranking: 503, quarter: 503 },
    { extra: { ANALYSIS_V1_DAILY: '1' }, ranking: 503, quarter: 503 },
  ];
  for (const { extra, ranking, quarter } of profiles) {
    const port = await freePort();
    const api = startApiRuntime({
      API_PORT: String(port),
      INTERNAL_TOOL_BEARER_TOKEN: toolToken,
      DATABASE_URL: 'postgresql://unused:unused@127.0.0.1/example',
      ...extra,
    }, { createDatabaseClient: () => ({ async $disconnect() {} }) as never, log: () => {} });
    try {
      await api.ready;
      const routes = [
        ['rank_regions', ranking],
        ['compare_east_china_sales', quarter],
        ['breakdown_east_china_sales', quarter],
      ] as const;
      for (const [route, expected] of routes) {
        const request = (headers: Record<string, string> = {}) => fetch(
          `http://127.0.0.1:${port}/internal/tools/${route}`, {
            method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: '{"unexpected":true}',
          },
        );
        assert.equal((await request()).status, expected === 400 ? 401 : 503);
        // Invalid input proves the route is mounted without making a database query.
        const response = await request({ authorization: `Bearer ${toolToken}` });
        assert.equal(response.status, expected);
        assert.equal((await response.json()).code, expected === 400 ? 'INVALID_ARGUMENT' : 'SERVICE_UNAVAILABLE');
      }
    } finally {
      await api.close();
    }
  }
});

test('M1.4-03-QA-01: closing during startup cannot leave a listening server', async () => {
  const runtime = await import('../../src/index.js');
  const port = await freePort();
  let disconnects = 0;
  const api = runtime.startApiRuntime({
    API_HOST: '127.0.0.1', API_PORT: String(port),
    INTERNAL_TOOL_BEARER_TOKEN: 'test-only-token-with-32-bytes-minimum',
    INTERNAL_TOOL_HTTP_TIMEOUT_MS: '12000',
    DATABASE_URL: 'postgresql://not-opened:not-printed@127.0.0.1/example',
  }, {
    createDatabaseClient: () => ({
      async $disconnect() { disconnects++; },
    }) as never,
    log: () => {},
  });
  try {
    await api.close();
    await new Promise(resolve => setTimeout(resolve, 25));
    assert.equal(api.server.listening, false);
    await assert.rejects(fetch(`http://127.0.0.1:${port}/api/health`));
    await api.close();
    assert.equal(disconnects, 1);
  } finally {
    if (api.server.listening) await close(api.server);
  }
});

test('M1.4-03-QA-01: listen failure releases the database client once', async () => {
  const runtime = await import('../../src/index.js');
  const occupied = createServer();
  const url = new URL(await listen(occupied));
  let disconnects = 0;
  const api = runtime.startApiRuntime({
    API_HOST: '127.0.0.1', API_PORT: url.port,
    INTERNAL_TOOL_BEARER_TOKEN: 'test-only-token-with-32-bytes-minimum',
    INTERNAL_TOOL_HTTP_TIMEOUT_MS: '12000',
    DATABASE_URL: 'postgresql://not-opened:not-printed@127.0.0.1/example',
  }, {
    createDatabaseClient: () => ({
      async $disconnect() { disconnects++; },
    }) as never,
    log: () => {},
  });
  try {
    await assert.rejects(api.ready, (error: NodeJS.ErrnoException) => error.code === 'EADDRINUSE');
    await assert.rejects(api.close(), (error: NodeJS.ErrnoException) => error.code === 'EADDRINUSE');
    await assert.rejects(api.close(), (error: NodeJS.ErrnoException) => error.code === 'EADDRINUSE');
    assert.equal(api.server.listening, false);
    assert.equal(disconnects, 1);
  } finally {
    await close(occupied);
  }
});

test('M1.4-03-QA-02: request deadline includes an unfinished authenticated JSON body', async () => {
  let gatewayCalls = 0;
  const server = createServer(createApp('http://127.0.0.1:1', 100, {
    bearerToken: 'test-only-token', requestTimeoutMs: 50,
    getSalesMetrics: async () => { gatewayCalls++; return success; },
  }));
  let socket: ReturnType<typeof createConnection> | undefined;
  try {
    await listen(server);
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    socket = createConnection({ host: '127.0.0.1', port: address.port });
    await once(socket, 'connect');
    socket.write([
      'POST /internal/tools/get_sales_metrics HTTP/1.1',
      `Host: 127.0.0.1:${address.port}`,
      'Authorization: Bearer test-only-token',
      'Content-Type: application/json',
      'Content-Length: 100',
      'Connection: keep-alive',
      '', '{',
    ].join('\r\n'));
    const response = await Promise.race([
      once(socket, 'data').then(([chunk]) => chunk.toString()),
      new Promise<null>(resolve => setTimeout(() => resolve(null), 250)),
    ]);
    assert.notEqual(response, null);
    assert.match(response!, /^HTTP\/1\.1 504 /);
    assert.doesNotMatch(response!, /test-only-token|stack|SyntaxError/);
    assert.equal(gatewayCalls, 0);
    await once(socket, 'close');
    socket = undefined;
    await new Promise<void>((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
    });
  } finally {
    socket?.destroy();
    if (server.listening) await close(server);
  }
});

test('M1.4-03-QA-03: startup failures do not expose database credentials', async () => {
  const fakeSecret = 'qa-startup-secret-must-not-appear';
  const entry = fileURLToPath(new URL('../../src/index.ts', import.meta.url));
  const apiDirectory = fileURLToPath(new URL('../../', import.meta.url));
  const child = spawn(process.execPath, ['--import', 'tsx', entry], {
    cwd: apiDirectory,
    env: {
      ...process.env,
      API_HOST: '127.0.0.1', API_PORT: '3001',
      INTERNAL_TOOL_BEARER_TOKEN: 'test-only-token-with-32-bytes-minimum',
      INTERNAL_TOOL_HTTP_TIMEOUT_MS: '12000',
      DATABASE_URL: `postgresql://user:${fakeSecret}@[invalid/db`,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  const [code, signal] = await once(child, 'exit') as [number | null, NodeJS.Signals | null];
  assert.equal(signal, null);
  assert.equal(code, 1);
  assert.equal(stdout, '');
  assert.match(stderr, /^API failed to start\.\n$/);
  assert.doesNotMatch(stderr, new RegExp(fakeSecret));
  assert.doesNotMatch(stderr, /postgresql:|DATABASE_URL|node:internal|at main/);
});
