import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { parseOverview, type OverviewResponse } from '@eaa/shared';
import { createApp } from '../../src/app.js';
import { createOverviewReader } from '../../src/sales/overview.js';
import { mockOverviewGateways } from './overview-fixture.js';

const browserOrigin = 'http://127.0.0.1:5177';
const fixtureToken = 'overview-mock-token-for-tests-only';
const endpoint = '/api/v1/conversation/overview';

test('overview uses the existing session guard and only runs the two fixed read-only tools', async () => {
  const mock = mockOverviewGateways();
  const intents: unknown[] = [];
  const server = createApp('http://127.0.0.1:1', 100, {
    bearerToken: fixtureToken, requestTimeoutMs: 1000,
    getSalesMetrics: value => { intents.push(value); return mock.getSalesMetrics(value); },
    rankRegions: value => { intents.push(value); return mock.rankRegions(value); },
  }, { token: fixtureToken, origin: browserOrigin, v1Daily: true }).listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = server.address();
    assert(address && typeof address === 'object');
    const base = 'http://127.0.0.1:' + address.port;
    assert.equal((await fetch(base + endpoint)).status, 403);
    const session = await fetch(base + '/api/v1/conversation/session', { method: 'POST', headers: { Origin: browserOrigin } });
    assert.equal(session.status, 204);
    const cookie = session.headers.get('set-cookie')?.split(';')[0];
    assert(cookie);
    const headers = { Cookie: cookie };
    assert.equal((await fetch(base + endpoint, { headers: { ...headers, 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
    assert.equal((await fetch(base + endpoint + '?regionId=1', { headers })).status, 400);
    assert.equal((await fetch(base + endpoint, { method: 'HEAD', headers })).status, 405);
    assert.deepEqual(intents, []);

    const response = await fetch(base + endpoint, { headers });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const raw = await response.json();
    const overview = parseOverview(raw);
    assert(overview?.metrics.status === 'ok' && overview.ranking.status === 'ok');
    assert.deepEqual(overview, raw);
    assert.deepEqual(overview.metrics.result.current, { salesAmount: '1557228.00', orderCount: '257' });
    assert.equal(overview.metrics.result.baseline.salesAmount, '1103185.00');
    assert.equal(overview.metrics.result.change.salesRatePercent, '41.16');
    assert.deepEqual(overview.ranking.result.regions.map(region => [region.regionName, region.salesAmount]), [
      ['华北', '189204.00'], ['西南', '235910.00'], ['华南', '272163.00'], ['华中', '373998.00'], ['华东', '485953.00'],
    ]);
    assert.deepEqual(intents, [
      { scope: {}, periodIntent: { kind: 'current_month_comparison' } },
      { periodIntent: { kind: 'current_month' } },
    ]);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

test('overview preserves the valid section during a gateway failure or deadline', async () => {
  const mock = mockOverviewGateways();
  const timeout = await createOverviewReader({
    ...mock, rankRegions: () => new Promise(() => {}), requestTimeoutMs: 30,
  })();
  assert.equal(timeout.metrics.status, 'ok');
  assert.deepEqual(timeout.ranking, { status: 'error', reason: 'timeout' });

  const failed = await createOverviewReader({
    ...mock, getSalesMetrics: async () => { throw new Error('private backend error'); }, requestTimeoutMs: 1000,
  })();
  assert.deepEqual(failed.metrics, { status: 'error', reason: 'unavailable' });
  assert.equal(failed.ranking.status, 'ok');
});

test('overview quarantines mismatched totals or dataset context and preserves real zeroes', async () => {
  const current = await createOverviewReader({ ...mockOverviewGateways(), requestTimeoutMs: 1000 })();
  const zero = await createOverviewReader({ ...mockOverviewGateways('zero'), requestTimeoutMs: 1000 })();
  assert(current.metrics.status === 'ok' && current.ranking.status === 'ok');
  assert(zero.metrics.status === 'ok' && zero.ranking.status === 'ok');
  assert.deepEqual(zero.metrics.result.current, { salesAmount: '0.00', orderCount: '0' });
  assert.equal(zero.metrics.result.change.salesRatePercent, null);
  assert.equal(zero.ranking.result.regions.length, 5);
  assert(zero.ranking.result.regions.every(region => region.salesAmount === '0.00'));

  for (const ranking of [zero.ranking, {
    status: 'ok', result: { ...current.ranking.result, context: { ...current.ranking.result.context, datasetVersion: 'other' } },
  }] satisfies OverviewResponse['ranking'][]) {
    assert.deepEqual(parseOverview({ metrics: current.metrics, ranking }), {
      metrics: current.metrics, ranking: { status: 'error', reason: 'invalid' },
    });
  }
  const invalid = parseOverview({
    metrics: { ...current.metrics, result: { ...current.metrics.result, change: { salesRatePercent: 'NaN' } } },
    ranking: current.ranking,
  });
  assert.deepEqual(invalid?.metrics, { status: 'error', reason: 'invalid' });
  assert.deepEqual(invalid?.ranking, current.ranking);
});
