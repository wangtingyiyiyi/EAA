import type { AnalysisResultContext, DimensionQuery, SalesQuery, TrustedAnalysisContext } from '@eaa/shared';
import { SalesAnalysisError } from './errors.js';
import { calendarComparison, type CalendarKind } from './periods.js';
import { onlyKeys, parseTimestamp, record, validateDimensionQuery, validatePeriod, validateSalesQuery } from './validation.js';

export type DatasetCoverage =
  | { status: 'known'; period: { start: string; endExclusive: string } }
  | { status: 'unknown' };
export type AnalysisPolicy = {
  calculationVersion: string;
  coverage: DatasetCoverage;
  /** Set by trusted server code, never copied from model arguments. */
  calendar?: { kind: CalendarKind; containing?: string };
};

function requiredText(value: unknown): string {
  if (typeof value !== 'string' || value.trim().length === 0) throw new SalesAnalysisError('INVALID_ARGUMENT');
  return value;
}

export function validateTrustedContext(value: unknown): TrustedAnalysisContext {
  const input = record(value);
  onlyKeys(input, ['analysisId', 'analysisAsOf', 'datasetVersion', 'metricDefinitionVersion', 'authorizedScope', 'timezone']);
  if (input.authorizedScope !== 'all_regions') throw new SalesAnalysisError('FORBIDDEN');
  if (input.timezone !== 'Asia/Shanghai') throw new SalesAnalysisError('INVALID_ARGUMENT');
  return {
    analysisId: requiredText(input.analysisId),
    analysisAsOf: new Date(parseTimestamp(input.analysisAsOf)).toISOString(),
    datasetVersion: requiredText(input.datasetVersion),
    metricDefinitionVersion: requiredText(input.metricDefinitionVersion),
    authorizedScope: 'all_regions', timezone: 'Asia/Shanghai',
  };
}

export function prepareAnalysis(
  value: unknown,
  trustedValue: unknown,
  policy: AnalysisPolicy,
): { query: SalesQuery | DimensionQuery; context: AnalysisResultContext; warnings: string[] } {
  const input = record(value);
  const query = 'dimension' in input ? validateDimensionQuery(input) : validateSalesQuery(input);
  const trusted = validateTrustedContext(trustedValue);
  const calculationVersion = requiredText(policy.calculationVersion);
  let comparisonBasis: AnalysisResultContext['comparisonBasis'] = query.baselinePeriod ? 'explicit_periods' : null;
  let baselineTruncated = false;
  let warnings: string[] = [];
  if (policy.calendar) {
    if (!query.baselinePeriod) throw new SalesAnalysisError('INCOMPARABLE_PERIODS');
    const comparison = calendarComparison(policy.calendar.kind, trusted.analysisAsOf, policy.calendar.containing);
    const expectedCurrent = validatePeriod(comparison.currentPeriod);
    const expectedBaseline = validatePeriod(comparison.baselinePeriod);
    if (query.currentPeriod.start !== expectedCurrent.start || query.currentPeriod.endExclusive !== expectedCurrent.endExclusive
      || query.baselinePeriod.start !== expectedBaseline.start || query.baselinePeriod.endExclusive !== expectedBaseline.endExclusive) {
      throw new SalesAnalysisError('INCOMPARABLE_PERIODS');
    }
    comparisonBasis = comparison.comparisonBasis;
    baselineTruncated = comparison.baselineTruncated;
    warnings = comparison.warnings;
  }
  if (!policy.coverage || policy.coverage.status !== 'known') throw new SalesAnalysisError('COVERAGE_UNKNOWN');
  const coverage = validatePeriod(policy.coverage.period);
  const windows = [query.currentPeriod, ...(query.baselinePeriod ? [query.baselinePeriod] : [])];
  for (const period of windows) {
    if (parseTimestamp(period.endExclusive) > parseTimestamp(trusted.analysisAsOf)
      || parseTimestamp(period.start) < parseTimestamp(coverage.start)
      || parseTimestamp(period.endExclusive) > parseTimestamp(coverage.endExclusive)) {
      throw new SalesAnalysisError('COVERAGE_INSUFFICIENT');
    }
  }
  return {
    query,
    context: {
      analysisId: trusted.analysisId, analysisAsOf: trusted.analysisAsOf,
      datasetVersion: trusted.datasetVersion, metricDefinitionVersion: trusted.metricDefinitionVersion,
      calculationVersion, timezone: 'Asia/Shanghai', currency: 'CNY', metric: 'paid_sales_amount',
      scope: { ...query.scope }, comparisonMode: query.baselinePeriod ? 'double' : 'single',
      comparisonBasis, currentPeriod: { ...query.currentPeriod },
      baselinePeriod: query.baselinePeriod ? { ...query.baselinePeriod } : null,
      baselineTruncated, coverageStatus: 'complete',
    },
    warnings,
  };
}

function samePeriod(
  left: AnalysisResultContext['baselinePeriod'], right: AnalysisResultContext['baselinePeriod'],
): boolean {
  if (left === null || right === null) return left === right;
  return left.start === right.start && left.endExclusive === right.endExclusive;
}

/** Shared evidence must come from the same trusted analysis, windows and calculation definitions. */
export function assertSameAnalysis(left: AnalysisResultContext, right: AnalysisResultContext): void {
  if (left.analysisId !== right.analysisId
    || left.analysisAsOf !== right.analysisAsOf
    || left.datasetVersion !== right.datasetVersion
    || left.metricDefinitionVersion !== right.metricDefinitionVersion
    || left.calculationVersion !== right.calculationVersion
    || left.timezone !== right.timezone
    || left.currency !== right.currency
    || left.metric !== right.metric
    || left.scope.regionId !== right.scope.regionId
    || left.comparisonMode !== right.comparisonMode
    || left.comparisonBasis !== right.comparisonBasis
    || !samePeriod(left.currentPeriod, right.currentPeriod)
    || !samePeriod(left.baselinePeriod, right.baselinePeriod)
    || left.baselineTruncated !== right.baselineTruncated
    || left.coverageStatus !== right.coverageStatus) {
    throw new SalesAnalysisError('INCOMPARABLE_PERIODS');
  }
}
