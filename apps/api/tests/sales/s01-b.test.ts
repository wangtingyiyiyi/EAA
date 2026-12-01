import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';
import type { SalesQuery } from '@eaa/shared';
import { createApp } from '../../src/app.js';
import { createSalesMetricsGateway } from '../../src/sales/gateway.js';
import { resolveSalesMonth } from '../../src/sales/periods.js';

test('S01-B resolves Shanghai months including year rollover and rejects an empty current month', () => {
  const asOf = '2027-01-01T12:00:00+08:00';
  assert.deepEqual(resolveSalesMonth({ kind: 'previous_month' }, asOf), {
    start: '2026-12-01T00:00:00.000+08:00', endExclusive: '2027-01-01T00:00:00.000+08:00',
  });
  assert.deepEqual(resolveSalesMonth({ kind: 'previous_month' }, '2027-01-01T04:00:00Z'),
                   resolveSalesMonth({ kind: 'previous_month' }, asOf));
  assert.throws(() => resolveSalesMonth({ kind: 'current_month' }, '2027-01-01T00:00:00+08:00'),
                { code: 'COVERAGE_INSUFFICIENT' });
});

test('S01-B Gateway sends only covered, authorized single-period windows to the repository', async () => {
  const queries: SalesQuery[] = [];
  const gateway = createSalesMetricsGateway({
    async getMetrics(query) {
      queries.push(query);
      return { current: { salesAmount: '0.00', orderCount: 0n }, baseline: null };
    },
    async getDimension() { throw new Error('Unexpected dimension query'); },
  });
  for (const request of [
    { scope: {}, periodIntent: { kind: 'current_month' }, analysisAsOf: '2026-12-01' },
    { scope: {}, periodIntent: { kind: 'previous_month', coverage: 'untrusted' } },
    { scope: { regionId: '1' }, periodIntent: { kind: 'current_month' } },
    { scope: {}, periodIntent: { kind: 'explicit_month', year: 2026, month: 13 } },
    { scope: {}, periodIntent: { kind: 'explicit_month', year: 2026, month: 11 } },
    { scope: {}, periodIntent: { kind: 'explicit_month', year: 2026, month: 12 } },
  ]) {
    assert.equal((await gateway(request)).status, 'error');
  }
  assert.deepEqual(queries, []);

  const previous = await gateway({ scope: {}, periodIntent: { kind: 'previous_month' } });
  assert.equal(previous.status, 'ok');
  if (previous.status !== 'ok') return;
  assert.equal(previous.context.analysisAsOf, '2026-11-15T12:00:00.000Z');
  assert.equal(previous.context.coverageStatus, 'complete');
  assert.equal(previous.baseline, null);
  assert.deepEqual(previous.current, { salesAmount: '0.00', orderCount: '0', averageOrderValue: null });
  assert.deepEqual(queries[0], {
    scope: {}, currentPeriod: { start: '2026-09-30T16:00:00.000Z', endExclusive: '2026-10-31T16:00:00.000Z' },
  });
});

test('S01-B passes the current-month intent through the authenticated HTTP route once', async () => {
  const queries: SalesQuery[] = [];
  const token = 's01b-local-fixture';
  const gateway = createSalesMetricsGateway({
    async getMetrics(query) {
      queries.push(query);
      return { current: { salesAmount: '1557228.00', orderCount: 257n }, baseline: null };
    },
    async getDimension() { throw new Error('Unexpected dimension query'); },
  });
  const server = createServer(createApp('http://127.0.0.1:1', 100,
    { bearerToken: token, requestTimeoutMs: 2000, getSalesMetrics: gateway }));
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const response = await fetch(`http://127.0.0.1:${address.port}/internal/tools/get_sales_metrics`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ scope: {}, periodIntent: { kind: 'current_month' } }),
    });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.deepEqual(result.context.currentPeriod, {
      start: '2026-10-31T16:00:00.000Z', endExclusive: '2026-11-15T12:00:00.000Z',
    });
    assert.equal(result.context.comparisonMode, 'single');
    assert.equal(result.current.salesAmount, '1557228.00');
    assert.equal(result.current.orderCount, '257');
    assert.deepEqual(queries, [{ scope: {}, currentPeriod: result.context.currentPeriod }]);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
