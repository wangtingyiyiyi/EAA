import { randomUUID } from 'node:crypto';
import type { SalesMetricsResult, SalesToolError } from '@eaa/shared';
import type { SalesRepository } from './repository.js';
import { createSalesTools } from './tools.js';

import { DEMO_AS_OF, DEMO_COVERAGE, resolveSalesMonth } from './periods.js';
import { SalesAnalysisError, toSalesToolError } from './errors.js';
import { onlyKeys, record } from './validation.js';

export const SALES_ANALYSIS_AS_OF = DEMO_AS_OF;
export const SALES_COVERAGE = DEMO_COVERAGE;

export type SalesMetricsGateway = (
  value: unknown,
) => Promise<SalesMetricsResult | SalesToolError>;

/** Trusted HTTP-to-tool adapter. Request bodies provide business arguments only. */
export function createSalesMetricsGateway(
  repository: SalesRepository,
  createAnalysisId: () => string = randomUUID,
): SalesMetricsGateway {
  return async value => {
    const analysisId = createAnalysisId();
    const tools = createSalesTools({
      repository,
      trustedContext: {
        analysisId,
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
    });
    try {
      const request = record(value);
      if (!Object.hasOwn(request, 'periodIntent')) return tools.get_sales_metrics(request);
      onlyKeys(request, ['scope', 'periodIntent']);
      if (Object.keys(record(request.scope)).length !== 0) throw new SalesAnalysisError('INVALID_SCOPE');
      return tools.get_sales_metrics({
        scope: {}, currentPeriod: resolveSalesMonth(request.periodIntent, SALES_ANALYSIS_AS_OF),
      });
    } catch (error) {
      return toSalesToolError(error, 'get_sales_metrics', analysisId);
    }
  };
}
