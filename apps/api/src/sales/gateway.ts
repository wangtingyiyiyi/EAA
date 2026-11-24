import { randomUUID } from 'node:crypto';
import type { SalesMetricsResult, SalesToolError } from '@eaa/shared';
import type { SalesRepository } from './repository.js';
import { createSalesTools } from './tools.js';

export const SALES_ANALYSIS_AS_OF = '2026-11-15T20:00:00+08:00';
export const SALES_COVERAGE = {
  start: '2024-11-01T00:00:00+08:00',
  endExclusive: SALES_ANALYSIS_AS_OF,
};

export type SalesMetricsGateway = (
  value: unknown,
) => Promise<SalesMetricsResult | SalesToolError>;

/** Trusted HTTP-to-tool adapter. Request bodies provide business arguments only. */
export function createSalesMetricsGateway(
  repository: SalesRepository,
  createAnalysisId: () => string = randomUUID,
): SalesMetricsGateway {
  return value => createSalesTools({
    repository,
    trustedContext: {
      analysisId: createAnalysisId(),
      analysisAsOf: SALES_ANALYSIS_AS_OF,
      datasetVersion: 'm1.3-sales-data-v1',
      metricDefinitionVersion: 'm1.4-sales-metrics-v1',
      authorizedScope: 'all_regions',
      timezone: 'Asia/Shanghai',
    },
    policy: {
      calculationVersion: 'm1.4-02-sales-tools-v1',
      coverage: { status: 'known', period: SALES_COVERAGE },
    },
  }).get_sales_metrics(value);
}
