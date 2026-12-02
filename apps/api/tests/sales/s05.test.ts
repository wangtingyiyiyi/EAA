import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { createApp } from '../../src/app.js';
import { mockQuarterGateway } from './s05-fixture.js';

test('S05 resolves the paired Shanghai quarters and rejects caller control of scope or time', async () => {
  const { compare, breakdown, queries } = mockQuarterGateway('increased');
  for (const [handler, body] of [
    [compare, { scope: { regionId: '1' } }], [compare, { analysisAsOf: '2026-11-16' }],
    [breakdown, { dimension: 'region' }], [breakdown, { dimension: 'customer', limit: 1 }],
  ] as const) {
    const result = await handler(body);
    assert.ok(result.status === 'error');
    assert.equal(result.code, 'INVALID_ARGUMENT');
  }
  assert.equal(queries.length, 0);
  const result = await compare({});
  assert.ok(result.status === 'ok');
  assert.deepEqual(result.context.scope, { regionId: '27' });
  assert.equal(result.context.comparisonBasis, 'previous_quarter_same_progress');
  assert.deepEqual(result.context.currentPeriod, { start: '2026-09-30T16:00:00.000Z', endExclusive: '2026-11-15T12:00:00.000Z' });
  assert.deepEqual(result.context.baselinePeriod, { start: '2026-06-30T16:00:00.000Z', endExclusive: '2026-08-15T12:00:00.000Z' });
  assert.equal(result.current.salesAmount, '987110.00');
  assert.equal(result.baseline?.salesAmount, '920195.00');
  assert.equal(result.change?.salesRatePercent, '7.27');
  assert.ok(queries.some(query => query.text.includes("o.status = 'PAID'") && query.values.includes(27n)));
});

test('S05 breakdown uses the reconciled sales tool with customer and product amount semantics', async () => {
  for (const dimension of ['customer', 'product'] as const) {
    const { breakdown, queries } = mockQuarterGateway(dimension);
    const result = await breakdown({ dimension });
    assert.ok(result.status === 'ok');
    assert.deepEqual(result.totals, { currentAmount: '600000.00', baselineAmount: '1000000.00', netChangeAmount: '-400000.00' });
    assert.deepEqual(result.reconciliation, { currentMatched: true, baselineMatched: true, changeMatched: true });
    assert.equal(result.context.limit, 5);
    assert.equal(result.context.dimension, dimension);
    assert.equal(result.rows[0]?.changeAmount, dimension === 'customer' ? '-280000.00' : '-300000.00');
    assert.ok(queries.some(query => query.values.includes(27n) && query.text.includes(
      dimension === 'customer' ? 'sum(o.paid_amount) AS amount' : 'sum(i.line_amount) AS amount',
    )));
  }
});

test('S05 loopback tools are disabled by default and share the authenticated Gateway', async () => {
  const { compare, breakdown, queries } = mockQuarterGateway('product');
  const token = 'offline-quarter-test-token-32-bytes';
  const server = createApp('http://127.0.0.1:1', 2000, {
    bearerToken: token, requestTimeoutMs: 12000, compareEastChina: compare, breakdownEastChina: breakdown,
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const post = (tool: string, body: unknown, key?: string) => fetch(
      `http://127.0.0.1:${(server.address() as AddressInfo).port}/internal/tools/${tool}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
        body: JSON.stringify(body),
      });
    assert.equal((await post('compare_east_china_sales', {})).status, 401);
    assert.equal((await post('breakdown_east_china_sales', { dimension: 'product' })).status, 401);
    assert.equal(queries.length, 0);
    assert.equal((await post('compare_east_china_sales', {}, token)).status, 200);
    assert.equal((await post('breakdown_east_china_sales', { dimension: 'product' }, token)).status, 200);
    assert.equal((await post('rank_regions', {}, token)).status, 503);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
