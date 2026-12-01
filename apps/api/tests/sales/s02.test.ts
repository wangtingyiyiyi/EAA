import assert from 'node:assert/strict';
import test from 'node:test';
import type { SalesQuery } from '@eaa/shared';
import { createSalesMetricsGateway } from '../../src/sales/gateway.js';

test('S02 reuses the trusted demo reference and the existing same-progress calculator', async () => {
  const queries: SalesQuery[] = [];
  const execute = createSalesMetricsGateway({
    async getMetrics(query) {
      queries.push(query);
      return { current: { salesAmount: '1557228.00', orderCount: '257' },
               baseline: { salesAmount: '1103185.00', orderCount: '180' } };
    },
    async getDimension() { throw new Error('unexpected dimension query'); },
  });
  const response = await execute({ scope: {}, periodIntent: { kind: 'current_month_comparison' } });
  assert.equal(response.status, 'ok');
  assert.ok(response.status === 'ok');
  assert.deepEqual(queries, [{
    scope: {}, currentPeriod: { start: '2026-10-31T16:00:00.000Z', endExclusive: '2026-11-15T12:00:00.000Z' },
    baselinePeriod: { start: '2026-09-30T16:00:00.000Z', endExclusive: '2026-10-15T12:00:00.000Z' },
  }]);
  assert.equal(response.context.comparisonBasis, 'previous_month_same_progress');
  assert.equal(response.change?.salesAmount, '454043.00');
  assert.equal(response.change?.salesRatePercent, '41.16');
  for (const body of [
    { scope: { regionId: '2' }, periodIntent: { kind: 'current_month_comparison' } },
    { scope: {}, periodIntent: { kind: 'current_month_comparison', analysisAsOf: '1980-01-01' } },
    { scope: {}, periodIntent: { kind: 'current_month_comparison' }, baselinePeriod: {} },
  ]) {
    assert.equal((await execute(body)).status, 'error');
  }
  assert.equal(queries.length, 1);
});
