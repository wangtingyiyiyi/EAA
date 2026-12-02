/** Sales contracts only: querying, authorization and full-result reconciliation belong to the server. */
export type Period = { start: string; endExclusive: string };
export type EffectivePeriod = Period;
export type SalesScope = { regionId?: string };
export type SalesQuery = {
  scope: SalesScope;
  currentPeriod: Period;
  baselinePeriod?: Period;
};
export type TrustedAnalysisContext = {
  analysisId: string;
  analysisAsOf: string;
  datasetVersion: string;
  metricDefinitionVersion: string;
  authorizedScope: 'all_regions';
  timezone: 'Asia/Shanghai';
};
export type Dimension = 'region' | 'customer' | 'product';
export type DimensionSort =
  | 'sales_amount_asc' | 'sales_amount_desc' | 'change_asc' | 'change_desc';
export type DimensionQuery = SalesQuery & {
  dimension: Dimension;
  sortBy: DimensionSort;
  limit: number;
};
export type ComparisonBasis =
  | 'explicit_periods'
  | 'previous_full_month' | 'previous_full_quarter'
  | 'previous_month_same_progress' | 'previous_quarter_same_progress';
export type AnalysisResultContext = {
  analysisId: string;
  analysisAsOf: string;
  datasetVersion: string;
  metricDefinitionVersion: string;
  calculationVersion: string;
  timezone: 'Asia/Shanghai';
  currency: 'CNY';
  /** PAID orders, paidAt in [start, endExclusive); includes zero paidAmount. */
  metric: 'paid_sales_amount';
  scope: SalesScope;
  comparisonMode: 'single' | 'double';
  comparisonBasis: ComparisonBasis | null;
  currentPeriod: EffectivePeriod;
  baselinePeriod: EffectivePeriod | null;
  baselineTruncated: boolean;
  coverageStatus: 'complete';
};
export type SalesMetrics = {
  salesAmount: string;
  orderCount: string;
  averageOrderValue: string | null;
};
export type SalesMetricChange = {
  salesAmount: string;
  salesRatePercent: string | null;
  orderCount: string;
  orderCountRatePercent: string | null;
  averageOrderValue: string | null;
  averageOrderValueRatePercent: string | null;
};
export type SalesMetricsResult = {
  status: 'ok';
  tool: 'get_sales_metrics';
  context: AnalysisResultContext;
  current: SalesMetrics;
  baseline: SalesMetrics | null;
  change: SalesMetricChange | null;
  matching: {
    current: 'has_orders' | 'no_matching_orders';
    baseline: 'has_orders' | 'no_matching_orders' | null;
  };
  warnings: string[];
};
export type DimensionRow = {
  entityId: string;
  entityCode: string | null;
  entityName: string;
  currentAmount: string;
  baselineAmount: string | null;
  changeAmount: string | null;
  changeRatePercent: string | null;
  /** (entity current - entity baseline) / total net change * 100; null if net change = 0. */
  contributionToNetChangePercent: string | null;
  /** Region DENSE_RANK includes zero-sales entities and the full tie at the limit boundary. */
  rank: string | null;
};
export type DimensionResult = {
  status: 'ok';
  tool: 'analyze_sales_by_dimension';
  context: AnalysisResultContext & {
    dimension: Dimension;
    sortBy: DimensionSort;
    limit: number;
  };
  totals: {
    currentAmount: string;
    baselineAmount: string | null;
    netChangeAmount: string | null;
  };
  rows: DimensionRow[];
  remainder: {
    entityCount: string;
    currentAmount: string;
    baselineAmount: string | null;
    changeAmount: string | null;
  };
  /** Reconcile the full dimension before TopN; customer/product views must not be added together. */
  reconciliation: {
    currentMatched: boolean;
    baselineMatched: boolean | null;
    changeMatched: boolean | null;
  };
  truncated: boolean;
  warnings: string[];
};
export type RegionRankingToolResult = {
  status: 'ok';
  tool: 'analyze_sales_by_dimension';
  context: Pick<AnalysisResultContext, 'analysisId' | 'analysisAsOf' | 'datasetVersion' |
    'metricDefinitionVersion' | 'calculationVersion' | 'timezone' | 'currency' | 'metric' |
    'currentPeriod' | 'coverageStatus'>;
  salesAmount: string;
  regions: Array<{ regionId: string; regionName: string; salesAmount: string }>;
  truncated: false;
  remainingRegionCount: '0';
};

export type SalesToolErrorCode =
  | 'INVALID_ARGUMENT' | 'INVALID_SCOPE' | 'FORBIDDEN'
  | 'INCOMPARABLE_PERIODS' | 'COVERAGE_INSUFFICIENT' | 'COVERAGE_UNKNOWN'
  | 'RECONCILIATION_FAILED' | 'DATA_SOURCE_UNAVAILABLE' | 'QUERY_TIMEOUT';
export type SalesToolName = 'get_sales_metrics' | 'analyze_sales_by_dimension';
export type SalesToolError = {
  status: 'error';
  tool: SalesToolName;
  code: SalesToolErrorCode;
  message: string;
  analysisId: string | null;
  retryable: boolean;
};
