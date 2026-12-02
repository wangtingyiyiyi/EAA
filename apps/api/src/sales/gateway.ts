import { randomUUID } from 'node:crypto';
import type { DimensionResult, RegionRankingToolResult, SalesMetricsResult, SalesToolError } from '@eaa/shared';
import type { SalesRepository } from './repository.js';
import { createSalesTools } from './tools.js';

import { calendarComparison, DEMO_AS_OF, DEMO_COVERAGE, resolveSalesMonth } from './periods.js';
import { SalesAnalysisError, toSalesToolError } from './errors.js';
import { onlyKeys, record } from './validation.js';

export const SALES_ANALYSIS_AS_OF = DEMO_AS_OF;
export const SALES_COVERAGE = DEMO_COVERAGE;

export type SalesMetricsGateway = (
  value: unknown,
) => Promise<SalesMetricsResult | SalesToolError>;

function salesDependencies(repository: SalesRepository, analysisId: string): Parameters<typeof createSalesTools>[0] {
  return {
    repository,
    trustedContext: {
      analysisId, analysisAsOf: SALES_ANALYSIS_AS_OF, datasetVersion: 'm1.3-sales-data-v1',
      metricDefinitionVersion: 'm1.4-sales-metrics-v1', authorizedScope: 'all_regions', timezone: 'Asia/Shanghai',
    },
    policy: {
      calculationVersion: 'm1.4-02-sales-tools-v1',
      coverage: { status: 'known', period: SALES_COVERAGE },
    },
  };
}

/** Trusted HTTP-to-tool adapter. Request bodies provide business arguments only. */
export function createSalesMetricsGateway(
  repository: SalesRepository,
  createAnalysisId: () => string = randomUUID,
): SalesMetricsGateway {
  return async value => {
    const analysisId = createAnalysisId();
    const dependencies = salesDependencies(repository, analysisId);
    try {
      const request = record(value);
      const tools = createSalesTools(dependencies);
      if (!Object.hasOwn(request, 'periodIntent')) return tools.get_sales_metrics(request);
      onlyKeys(request, ['scope', 'periodIntent']);
      if (Object.keys(record(request.scope)).length !== 0) throw new SalesAnalysisError('INVALID_SCOPE');
      const intent = record(request.periodIntent);
      if (intent.kind === 'current_month_comparison') {
        onlyKeys(intent, ['kind']);
        const { currentPeriod, baselinePeriod } = calendarComparison('month', SALES_ANALYSIS_AS_OF);
        return createSalesTools({
          ...dependencies, policy: { ...dependencies.policy, calendar: { kind: 'month' } },
        }).get_sales_metrics({ scope: {}, currentPeriod, baselinePeriod });
      }
      return tools.get_sales_metrics({ scope: {}, currentPeriod: resolveSalesMonth(intent, SALES_ANALYSIS_AS_OF) });
    } catch (error) {
      return toSalesToolError(error, 'get_sales_metrics', analysisId);
    }
  };
}

export function createRegionRankingGateway(repository: SalesRepository, createAnalysisId = randomUUID) {
  return async (value: unknown): Promise<RegionRankingToolResult | SalesToolError> => {
    const analysisId = createAnalysisId();
    try {
      const request = record(value);
      onlyKeys(request, ['periodIntent']);
      const intent = record(request.periodIntent);
      onlyKeys(intent, ['kind']);
      if (intent.kind !== 'current_month') throw new SalesAnalysisError('INVALID_ARGUMENT');
      const limit = 200;
      const result = await createSalesTools(salesDependencies(repository, analysisId)).analyze_sales_by_dimension({
        scope: {}, dimension: 'region', sortBy: 'sales_amount_asc', limit,
        currentPeriod: resolveSalesMonth(intent, SALES_ANALYSIS_AS_OF),
      });
      if (result.status === 'error') return result;
      if (result.truncated || result.rows.length > limit || !result.reconciliation.currentMatched ||
          result.remainder.entityCount !== '0' || result.remainder.currentAmount !== '0.00') {
        throw new SalesAnalysisError('RECONCILIATION_FAILED');
      }
      const { analysisAsOf, datasetVersion, metricDefinitionVersion, calculationVersion,
        timezone, currency, metric, currentPeriod, coverageStatus } = result.context;
      return {
        status: 'ok', tool: 'analyze_sales_by_dimension',
        context: { analysisId, analysisAsOf, datasetVersion, metricDefinitionVersion, calculationVersion,
          timezone, currency, metric, currentPeriod, coverageStatus },
        salesAmount: result.totals.currentAmount,
        regions: result.rows.map(row => ({
          regionId: row.entityId, regionName: row.entityName, salesAmount: row.currentAmount,
        })),
        truncated: false, remainingRegionCount: '0',
      };
    } catch (error) {
      return toSalesToolError(error, 'analyze_sales_by_dimension', analysisId);
    }
  };
}

export const EAST_CHINA_BREAKDOWN_LIMIT = 5;

export function createEastChinaSalesGateway(
  repository: SalesRepository & { findEastChinaRegionId(): Promise<string> },
  createAnalysisId = randomUUID,
) {
  async function quarterQuery(analysisId: string) {
    const dependencies = salesDependencies(repository, analysisId);
    const { currentPeriod, baselinePeriod, baselineTruncated } = calendarComparison('quarter', SALES_ANALYSIS_AS_OF);
    if (baselineTruncated) throw new SalesAnalysisError('INCOMPARABLE_PERIODS');
    const query = { scope: { regionId: await repository.findEastChinaRegionId() }, currentPeriod, baselinePeriod };
    const tools = createSalesTools({
      ...dependencies, policy: { ...dependencies.policy, calendar: { kind: 'quarter' } },
    });
    return { query, tools };
  }

  return {
    async compare(value: unknown): Promise<SalesMetricsResult | SalesToolError> {
      const analysisId = createAnalysisId();
      try {
        onlyKeys(record(value), []);
        const { tools, query } = await quarterQuery(analysisId);
        return tools.get_sales_metrics(query);
      } catch (error) {
        return toSalesToolError(error, 'get_sales_metrics', analysisId);
      }
    },
    async breakdown(value: unknown): Promise<DimensionResult | SalesToolError> {
      const analysisId = createAnalysisId();
      try {
        const request = record(value);
        onlyKeys(request, ['dimension']);
        const dimension = request.dimension;
        if (dimension !== 'customer' && dimension !== 'product') throw new SalesAnalysisError('INVALID_ARGUMENT');
        const { tools, query } = await quarterQuery(analysisId);
        return tools.analyze_sales_by_dimension({
          ...query, dimension, sortBy: 'change_asc', limit: EAST_CHINA_BREAKDOWN_LIMIT,
        });
      } catch (error) {
        return toSalesToolError(error, 'analyze_sales_by_dimension', analysisId);
      }
    },
  };
}
