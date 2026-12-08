import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createApp } from '../../src/app.js';
import { createSalesMetricsGateway } from '../../src/sales/gateway.js';
import { mockRegionGateway } from './s03-fixture.js';

export function mockOverviewGateways(scenario: 'accepted' | 'zero' = 'accepted') {
  const rank = mockRegionGateway(scenario).rank;
  return {
    getSalesMetrics: createSalesMetricsGateway({
      async getMetrics({ scope, currentPeriod, baselinePeriod }) {
        assert.deepEqual(scope, {});
        assert(baselinePeriod);
        assert.deepEqual([currentPeriod.start, currentPeriod.endExclusive, baselinePeriod.start, baselinePeriod.endExclusive].map(Date.parse),
          ['2026-11-01T00:00:00+08:00', '2026-11-15T20:00:00+08:00', '2026-10-01T00:00:00+08:00', '2026-10-15T20:00:00+08:00'].map(Date.parse));
        const empty = { salesAmount: '0.00', orderCount: '0' };
        return scenario === 'zero' ? { current: empty, baseline: empty } : {
          current: { salesAmount: '1557228.00', orderCount: '257' },
          // The comparison card only uses the archived baseline amount.
          baseline: { salesAmount: '1103185.00', orderCount: '180' },
        };
      },
      async getDimension() { throw new Error('No production database is connected'); },
    }),
    rankRegions: rank,
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { API_PORT, AGENT_BASE_URL, AGENT_WEB_RUN_TOKEN, ANALYSIS_WEB_ORIGIN } = process.env;
  assert(API_PORT && AGENT_BASE_URL && AGENT_WEB_RUN_TOKEN && ANALYSIS_WEB_ORIGIN);
  assert(!process.env.DATABASE_URL && !process.env.DEEPSEEK_API_KEY);
  createApp(AGENT_BASE_URL, 3000, {
    ...mockOverviewGateways(), requestTimeoutMs: 3000, bearerToken: AGENT_WEB_RUN_TOKEN,
  }, { token: AGENT_WEB_RUN_TOKEN, origin: ANALYSIS_WEB_ORIGIN, v1Daily: true }).listen(Number(API_PORT), '127.0.0.1');
}
