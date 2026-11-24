import type {
  DimensionQuery, DimensionResult, SalesMetricsResult, SalesQuery,
  SalesToolError, TrustedAnalysisContext,
} from '@eaa/shared';
import type { AnalysisPolicy } from './context.js';
import { prepareAnalysis } from './context.js';
import {
  calculateSalesMetricChange, calculateSalesMetrics, matchingStatus, percentageChange,
} from './decimal.js';
import { SalesAnalysisError, toSalesToolError } from './errors.js';
import type { SalesRepository } from './repository.js';

export type SalesToolsDependencies = {
  repository: SalesRepository;
  trustedContext: TrustedAnalysisContext;
  policy: AnalysisPolicy;
};

export function createSalesTools(dependencies: SalesToolsDependencies) {
  const { repository, trustedContext, policy } = dependencies;

  return {
    async get_sales_metrics(value: unknown): Promise<SalesMetricsResult | SalesToolError> {
      try {
        const prepared = prepareAnalysis(value, trustedContext, policy);
        if ('dimension' in prepared.query) throw new SalesAnalysisError('INVALID_ARGUMENT');
        const data = await repository.getMetrics(prepared.query as SalesQuery);
        const current = calculateSalesMetrics(data.current);
        const baseline = data.baseline === null ? null : calculateSalesMetrics(data.baseline);
        const warnings = [...prepared.warnings];
        if (data.baseline !== null) {
          if (percentageChange(data.current.salesAmount, data.baseline.salesAmount).reason !== null) {
            warnings.push('SALES_RATE_BASELINE_ZERO');
          }
          if (percentageChange(data.current.orderCount, data.baseline.orderCount).reason !== null) {
            warnings.push('ORDER_COUNT_RATE_BASELINE_ZERO');
          }
          if (current.averageOrderValue === null || baseline?.averageOrderValue === null) {
            warnings.push('AVERAGE_ORDER_VALUE_CHANGE_UNAVAILABLE');
          }
        }
        return {
          status: 'ok', tool: 'get_sales_metrics', context: prepared.context,
          current, baseline,
          change: data.baseline === null ? null : calculateSalesMetricChange(data.current, data.baseline),
          matching: {
            current: matchingStatus(data.current.orderCount),
            baseline: data.baseline === null ? null : matchingStatus(data.baseline.orderCount),
          },
          warnings,
        };
      } catch (error) {
        return toSalesToolError(error, 'get_sales_metrics', trustedContext.analysisId ?? null);
      }
    },

    async analyze_sales_by_dimension(value: unknown): Promise<DimensionResult | SalesToolError> {
      try {
        const prepared = prepareAnalysis(value, trustedContext, policy);
        if (!('dimension' in prepared.query)) throw new SalesAnalysisError('INVALID_ARGUMENT');
        const query = prepared.query as DimensionQuery;
        const data = await repository.getDimension(query);
        const warnings = [...prepared.warnings];
        let hasBaselineZeroRate = false;
        let hasBothZeroRate = false;
        for (const row of data.rows) {
          if (row.changeRatePercent !== null || row.baselineAmount !== '0.00') continue;
          if (row.currentAmount === '0.00') hasBothZeroRate = true;
          else hasBaselineZeroRate = true;
        }
        if (hasBaselineZeroRate) warnings.push('DIMENSION_CHANGE_RATE_BASELINE_ZERO');
        if (hasBothZeroRate) warnings.push('DIMENSION_CHANGE_RATE_BOTH_ZERO');
        if (data.totals.netChangeAmount === '0.00') {
          warnings.push('NET_CHANGE_ZERO_CONTRIBUTION_UNAVAILABLE');
        }
        if (query.dimension !== 'region') warnings.push('DIMENSION_CONTRIBUTIONS_ARE_NON_ADDITIVE');
        return {
          status: 'ok', tool: 'analyze_sales_by_dimension',
          context: { ...prepared.context, dimension: query.dimension, sortBy: query.sortBy, limit: query.limit },
          ...data,
          warnings,
        };
      } catch (error) {
        return toSalesToolError(error, 'analyze_sales_by_dimension', trustedContext.analysisId ?? null);
      }
    },
  };
}
