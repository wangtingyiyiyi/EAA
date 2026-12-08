import type { AnalysisResultContext, Period, RegionRankingToolResult, SalesMetrics, SalesMetricChange } from './sales.js';

type OverviewContext = Pick<AnalysisResultContext, 'analysisId' | 'analysisAsOf' | 'datasetVersion' |
  'currentPeriod' | 'currency' | 'timezone' | 'metric' | 'coverageStatus'>;

export type OverviewMetrics = {
  context: OverviewContext & {
    baselinePeriod: Period;
    comparisonBasis: 'previous_month_same_progress';
    baselineTruncated: false;
  };
  current: Pick<SalesMetrics, 'salesAmount' | 'orderCount'>;
  baseline: Pick<SalesMetrics, 'salesAmount'>;
  change: Pick<SalesMetricChange, 'salesRatePercent'>;
};

export type OverviewRanking = Pick<RegionRankingToolResult, 'salesAmount' | 'regions' | 'truncated' | 'remainingRegionCount'> & {
  context: OverviewContext;
};

export type OverviewSection<T> = { status: 'ok'; result: T } |
  { status: 'error'; reason: 'unavailable' | 'timeout' | 'invalid' };

export type OverviewResponse = {
  metrics: OverviewSection<OverviewMetrics>;
  ranking: OverviewSection<OverviewRanking>;
};

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const money = (value: unknown): value is string => typeof value === 'string' && /^(0|[1-9]\d{0,79})\.\d{2}$/.test(value);
const cents = (amount: string) => BigInt(amount.replace('.', ''));
const timestamp = (value: unknown): value is string => typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
  Number.isFinite(Date.parse(value));

function parsePeriod(value: unknown): Period | null {
  if (!record(value) || !timestamp(value.start) || !timestamp(value.endExclusive) ||
      Date.parse(value.start) >= Date.parse(value.endExclusive)) return null;
  return { start: value.start, endExclusive: value.endExclusive };
}

function parseContext(value: unknown): OverviewContext | null {
  if (!record(value) || !timestamp(value.analysisAsOf) || value.currency !== 'CNY' ||
      value.timezone !== 'Asia/Shanghai' || value.metric !== 'paid_sales_amount' ||
      value.coverageStatus !== 'complete' || typeof value.analysisId !== 'string' ||
      !/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(value.analysisId) ||
      typeof value.datasetVersion !== 'string' || !/^[\w.-]{1,80}$/.test(value.datasetVersion)) return null;
  const currentPeriod = parsePeriod(value.currentPeriod);
  if (!currentPeriod || Date.parse(currentPeriod.endExclusive) !== Date.parse(value.analysisAsOf)) return null;
  return { analysisId: value.analysisId, analysisAsOf: value.analysisAsOf, datasetVersion: value.datasetVersion,
    currentPeriod, currency: value.currency, timezone: value.timezone, metric: value.metric,
    coverageStatus: value.coverageStatus };
}

function parseMetrics(value: unknown): OverviewMetrics | null {
  if (!record(value) || !record(value.context) || !record(value.current) || !record(value.baseline) ||
      !record(value.change) || value.context.comparisonBasis !== 'previous_month_same_progress' ||
      value.context.baselineTruncated !== false || !money(value.current.salesAmount) ||
      typeof value.current.orderCount !== 'string' || !/^(0|[1-9]\d{0,18})$/.test(value.current.orderCount) ||
      !money(value.baseline.salesAmount)) return null;
  const context = parseContext(value.context);
  const baselinePeriod = parsePeriod(value.context.baselinePeriod);
  if (!context || !baselinePeriod) return null;
  const baselineEnd = Date.parse(baselinePeriod.endExclusive);
  const currentStart = Date.parse(context.currentPeriod.start);
  if (baselineEnd > currentStart ||
      baselineEnd - Date.parse(baselinePeriod.start) !== Date.parse(context.currentPeriod.endExclusive) - currentStart ||
      (value.current.orderCount === '0' && value.current.salesAmount !== '0.00')) return null;
  const rate = value.change.salesRatePercent;
  if ((value.baseline.salesAmount === '0.00') !== (rate === null) ||
      (rate !== null && (typeof rate !== 'string' || !/^-?(0|[1-9]\d{0,79})\.\d{2}$/.test(rate)))) return null;
  return {
    context: { ...context, baselinePeriod, comparisonBasis: 'previous_month_same_progress', baselineTruncated: false },
    current: { salesAmount: value.current.salesAmount, orderCount: value.current.orderCount },
    baseline: { salesAmount: value.baseline.salesAmount },
    change: { salesRatePercent: rate },
  };
}

function parseRanking(value: unknown): OverviewRanking | null {
  if (!record(value) || !money(value.salesAmount) || value.truncated !== false || value.remainingRegionCount !== '0' ||
      !Array.isArray(value.regions) || value.regions.length > 200) return null;
  const context = parseContext(value.context);
  if (!context) return null;
  const ids = new Set<string>();
  const regions: OverviewRanking['regions'] = [];
  let total = 0n;
  for (const entry of value.regions) {
    if (!record(entry) || typeof entry.regionId !== 'string' || !/^[1-9]\d{0,18}$/.test(entry.regionId) ||
        ids.has(entry.regionId) || typeof entry.regionName !== 'string' || !entry.regionName.trim() ||
        entry.regionName.length > 100 || !money(entry.salesAmount)) return null;
    ids.add(entry.regionId);
    regions.push({ regionId: entry.regionId, regionName: entry.regionName, salesAmount: entry.salesAmount });
    total += cents(entry.salesAmount);
  }
  if (total !== cents(value.salesAmount)) return null;
  return { context, salesAmount: value.salesAmount, regions, truncated: false, remainingRegionCount: '0' };
}

function parseSection<T>(value: unknown, parse: (result: unknown) => T | null): OverviewSection<T> {
  if (record(value) && value.status === 'error' &&
      (value.reason === 'unavailable' || value.reason === 'timeout' || value.reason === 'invalid')) {
    return { status: 'error', reason: value.reason };
  }
  const result = record(value) && value.status === 'ok' ? parse(value.result) : null;
  return result === null ? { status: 'error', reason: 'invalid' } : { status: 'ok', result };
}

export function parseOverview(value: unknown): OverviewResponse | null {
  if (!record(value) || (!Object.hasOwn(value, 'metrics') && !Object.hasOwn(value, 'ranking'))) return null;
  const metrics = parseSection(value.metrics, parseMetrics);
  const ranking = parseSection(value.ranking, parseRanking);
  if (metrics.status === 'ok' && ranking.status === 'ok') {
    const a = metrics.result.context;
    const b = ranking.result.context;
    if (a.datasetVersion !== b.datasetVersion || Date.parse(a.analysisAsOf) !== Date.parse(b.analysisAsOf) ||
        Date.parse(a.currentPeriod.start) !== Date.parse(b.currentPeriod.start) ||
        metrics.result.current.salesAmount !== ranking.result.salesAmount) {
      return { metrics, ranking: { status: 'error', reason: 'invalid' } };
    }
  }
  return { metrics, ranking };
}
