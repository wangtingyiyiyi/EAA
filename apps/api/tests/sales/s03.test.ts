import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { createApp } from '../../src/app.js';
import { createRegionRankingGateway } from '../../src/sales/gateway.js';
import { mockRegionGateway, rankingQuestion } from './s03-fixture.js';

test('S03 reuses the trusted monthly window and existing read-only dimension repository', async () => {
  const { rank, queries } = mockRegionGateway();
  const result = await rank(rankingQuestion);
  assert.ok(result.status === 'ok');
  assert.equal(result.context.currentPeriod.start, '2026-10-31T16:00:00.000Z');
  assert.equal(result.context.currentPeriod.endExclusive, '2026-11-15T12:00:00.000Z');
  assert.equal(result.context.coverageStatus, 'complete');
  assert.equal(result.salesAmount, '1557228.00');
  assert.equal(result.truncated, false);
  assert.equal(result.remainingRegionCount, '0');
  assert.deepEqual(result.regions.map(r => [r.regionName, r.salesAmount]), [
    ['华东', '0.00'], ['华南', '0.00'], ['华北', '315000.00'], ['华中', '420000.00'], ['西南', '822228.00'],
  ]);
  assert.ok(queries.some(q => q.text.includes('LEFT JOIN sales_orders') && q.text.includes('o.paid_at < w.ends_at')));
  const count = queries.length;
  for (const body of [
    { ...rankingQuestion, scope: {} },
    { ...rankingQuestion, limit: 1 },
    { ...rankingQuestion, dimension: 'customer' },
    { periodIntent: { kind: 'previous_month' } },
    { periodIntent: { kind: 'current_month', analysisAsOf: '2020-01-01' } },
  ]) {
    const invalid = await rank(body);
    assert.ok(invalid.status === 'error');
    assert.equal(invalid.code, 'INVALID_ARGUMENT');
  }
  assert.equal(queries.length, count);
});

test('S03 rejects partial rankings even when a tie is preserved at the limit', async () => {
  const rank = createRegionRankingGateway({
    async getMetrics() { throw new Error('unexpected fallback'); },
    async getDimension() {
      return { totals: { currentAmount: '10.00', baselineAmount: null, netChangeAmount: null },
        rows: [], truncated: true,
        remainder: { entityCount: '1', currentAmount: '0.00', baselineAmount: null, changeAmount: null },
        reconciliation: { currentMatched: true, baselineMatched: null, changeMatched: null } };
    },
  });
  const result = await rank(rankingQuestion);
  assert.ok(result.status === 'error');
  assert.equal(result.code, 'RECONCILIATION_FAILED');
});

test('S03 HTTP route shares loopback Gateway authentication and keeps the tool DTO', async () => {
  const { rank, queries } = mockRegionGateway();
  const token = 'offline-ranking-test-token-32-bytes';
  const server = createApp('http://127.0.0.1:1', 2000, {
    bearerToken: token, requestTimeoutMs: 12000, rankRegions: rank,
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/internal/tools/rank_regions';
  try {
    const post = (authorization?: string) => fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...(authorization ? { Authorization: authorization } : {}) },
      body: JSON.stringify(rankingQuestion),
    });
    assert.equal((await post()).status, 401);
    assert.equal(queries.length, 0);
    const response = await post('Bearer ' + token);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).tool, 'analyze_sales_by_dimension');
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
