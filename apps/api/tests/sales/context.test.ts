import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { AnalysisResultContext, DimensionResult, SalesMetricsResult, SalesToolError } from '@eaa/shared';
import {
  assertSameAnalysis, prepareAnalysis, validateTrustedContext, type AnalysisPolicy,
} from '../../src/sales/context.js';
import { calculateSalesMetrics, matchingStatus } from '../../src/sales/decimal.js';
import { SalesAnalysisError } from '../../src/sales/errors.js';
import { calendarComparison, DEMO_AS_OF, DEMO_COVERAGE } from '../../src/sales/periods.js';

const trusted = {
  analysisId: 'fixture-analysis', analysisAsOf: DEMO_AS_OF,
  datasetVersion: 'fixture-dataset-v1', metricDefinitionVersion: 'fixture-metric-v1',
  authorizedScope: 'all_regions', timezone: 'Asia/Shanghai',
};
const policy: AnalysisPolicy = {
  calculationVersion: 'fixture-calculation-v1', coverage: { status: 'known', period: DEMO_COVERAGE },
};
const query = {
  scope: {}, currentPeriod: { start: '2026-11-01T00:00:00+08:00', endExclusive: DEMO_AS_OF },
};
function rejects(run: () => unknown, code: string) {
  assert.throws(run, (error: unknown) => error instanceof SalesAnalysisError && error.code === code);
}

test('AT-05: exact coverage bounds succeed, either window outside bounds fails, unknown is distinct', () => {
  const context = prepareAnalysis({ ...query, currentPeriod: DEMO_COVERAGE }, trusted, policy).context;
  assert.equal(context.coverageStatus, 'complete');
  assert.equal(context.analysisAsOf, '2026-11-15T12:00:00.000Z');
  assert.equal(context.comparisonMode, 'single');
  assert.equal(context.baselinePeriod, null);
  assert.equal(context.comparisonBasis, null);
  rejects(() => prepareAnalysis(query, trusted, { ...policy, coverage: { status: 'unknown' } }), 'COVERAGE_UNKNOWN');
  for (const currentPeriod of [
    { start: '2024-10-31T23:59:59.999+08:00', endExclusive: DEMO_AS_OF },
    { ...query.currentPeriod, endExclusive: '2026-11-15T20:00:00.001+08:00' },
  ]) rejects(() => prepareAnalysis({ ...query, currentPeriod }, trusted, policy), 'COVERAGE_INSUFFICIENT');
  rejects(() => prepareAnalysis({ ...query, baselinePeriod: {
    start: '2024-10-01T00:00:00+08:00', endExclusive: '2024-11-01T00:00:00+08:00',
  } }, trusted, policy), 'COVERAGE_INSUFFICIENT');
  rejects(() => prepareAnalysis(query, { ...trusted, analysisAsOf: '2026-11-15T19:00:00+08:00' }, policy),
    'COVERAGE_INSUFFICIENT');
  rejects(() => prepareAnalysis(query, trusted, { ...policy, coverage: { status: 'known', period: {
    ...DEMO_COVERAGE, endExclusive: '2026-11-15T19:00:00+08:00',
  } } }), 'COVERAGE_INSUFFICIENT');
});

test('AT-05/09: covered no-orders metrics DTO and dimension DTO are typed separately from errors', () => {
  const { context } = prepareAnalysis(query, trusted, policy);
  const metrics: SalesMetricsResult = {
    status: 'ok', tool: 'get_sales_metrics', context,
    current: calculateSalesMetrics({ salesAmount: '0', orderCount: '0' }),
    baseline: null, change: null,
    matching: { current: matchingStatus('0'), baseline: null }, warnings: [],
  };
  const dimension: DimensionResult = {
    status: 'ok', tool: 'analyze_sales_by_dimension',
    context: { ...context, dimension: 'region', sortBy: 'sales_amount_desc', limit: 20 },
    totals: { currentAmount: '0.00', baselineAmount: null, netChangeAmount: null },
    rows: [{ entityId: '9007199254740993', entityCode: 'ZERO', entityName: 'Zero sales',
      currentAmount: '0.00', baselineAmount: null, changeAmount: null, changeRatePercent: null,
      contributionToNetChangePercent: null, rank: '1' }],
    remainder: { entityCount: '0', currentAmount: '0.00', baselineAmount: null, changeAmount: null },
    reconciliation: { currentMatched: true, baselineMatched: null, changeMatched: null },
    truncated: false, warnings: [],
  };
  assert.equal(metrics.matching.current, 'no_matching_orders');
  assert.equal(dimension.rows[0]?.rank, '1');
  assert.equal(dimension.rows[0]?.entityId, '9007199254740993');
  const error: SalesToolError = {
    status: 'error', tool: 'get_sales_metrics', code: 'COVERAGE_UNKNOWN',
    message: 'Dataset coverage is unknown.', analysisId: null, retryable: false,
  };
  assert.equal(error.status, 'error');
  // @ts-expect-error Amounts are decimal strings, never IEEE-754 numbers.
  const invalidAmount: SalesMetricsResult['current']['salesAmount'] = 1;
  // @ts-expect-error A failure cannot masquerade as a successful metrics result.
  const invalidResult: SalesMetricsResult = error;
  void invalidAmount;
  void invalidResult;
});

test('AT-01/04: trusted calendar recomputes comparison, rejects full baseline for partial current', () => {
  const comparison = calendarComparison('quarter', DEMO_AS_OF);
  const args = { scope: { regionId: '1' }, currentPeriod: comparison.currentPeriod, baselinePeriod: comparison.baselinePeriod };
  const result = prepareAnalysis(args, trusted, { ...policy, calendar: { kind: 'quarter' } });
  assert.equal(result.context.comparisonBasis, 'previous_quarter_same_progress');
  assert.equal(result.context.comparisonMode, 'double');
  assert.deepEqual(result.context.scope, { regionId: '1' });
  rejects(() => prepareAnalysis({ ...args, baselinePeriod: {
    ...args.baselinePeriod, endExclusive: '2026-10-01T00:00:00+08:00',
  } }, trusted, { ...policy, calendar: { kind: 'quarter' } }), 'INCOMPARABLE_PERIODS');
  rejects(() => prepareAnalysis(query, trusted, { ...policy, calendar: { kind: 'month' } }), 'INCOMPARABLE_PERIODS');
});

test('AT-09: dimension queries share trusted context validation without weakening argument checks', () => {
  const args = { ...query, dimension: 'product', sortBy: 'sales_amount_desc' };
  const result = prepareAnalysis(args, trusted, policy);
  assert.equal(result.context.metric, 'paid_sales_amount');
  assert.ok('dimension' in result.query);
  assert.equal(result.query.dimension, 'product');
  assert.equal(result.query.limit, 20);
  rejects(() => prepareAnalysis({ ...args, sortBy: 'change_desc' }, trusted, policy), 'INVALID_ARGUMENT');
  rejects(() => prepareAnalysis({ ...args, authorizedScope: 'all_regions' }, trusted, policy), 'INVALID_ARGUMENT');
});

test('AT-04: calendar truncation warning and deterministic explicit-period basis', () => {
  const asOf = '2026-03-31T20:00:00+08:00';
  const comparison = calendarComparison('month', asOf);
  const result = prepareAnalysis({
    scope: {}, currentPeriod: comparison.currentPeriod, baselinePeriod: comparison.baselinePeriod,
  }, { ...trusted, analysisAsOf: asOf }, { ...policy, calendar: { kind: 'month' } });
  assert.equal(result.context.baselineTruncated, true);
  assert.deepEqual(result.warnings, ['BASELINE_TRUNCATED']);
  const explicit = prepareAnalysis({
    ...query, baselinePeriod: { start: '2026-10-01T00:00:00+08:00', endExclusive: '2026-11-01T00:00:00+08:00' },
  }, trusted, policy);
  assert.equal(explicit.context.comparisonBasis, 'explicit_periods');
});

test('AT-09/10: versions and authority must come from trusted service input; no invented defaults', () => {
  for (const field of ['analysisId', 'datasetVersion', 'metricDefinitionVersion']) {
    rejects(() => validateTrustedContext({ ...trusted, [field]: '' }), 'INVALID_ARGUMENT');
    const missing = { ...trusted } as Record<string, unknown>;
    delete missing[field];
    rejects(() => validateTrustedContext(missing), 'INVALID_ARGUMENT');
  }
  rejects(() => prepareAnalysis(query, trusted, { ...policy, calculationVersion: '' }), 'INVALID_ARGUMENT');
  rejects(() => validateTrustedContext({ ...trusted, authorizedScope: 'model_admin' }), 'FORBIDDEN');
  rejects(() => validateTrustedContext({ ...trusted, timezone: 'UTC' }), 'INVALID_ARGUMENT');
  rejects(() => prepareAnalysis({ ...query, datasetVersion: 'model_version' }, trusted, policy), 'INVALID_ARGUMENT');
  const { context } = prepareAnalysis(query, trusted, policy);
  assert.equal(context.datasetVersion, trusted.datasetVersion);
  assert.equal(context.metricDefinitionVersion, trusted.metricDefinitionVersion);
  assert.equal(context.calculationVersion, policy.calculationVersion);
});

test('AT-09: cross-tool analysis context consistency and no input mutation', () => {
  const args = structuredClone(query);
  const left = prepareAnalysis(args, trusted, policy).context;
  const right = prepareAnalysis(args, trusted, policy).context;
  assertSameAnalysis(left, right);
  for (const difference of [
    { datasetVersion: 'other' }, { calculationVersion: 'other' }, { analysisId: 'other' },
    { scope: { regionId: '1' } }, { analysisAsOf: '2026-11-15T11:00:00.000Z' },
  ]) rejects(() => assertSameAnalysis(left, { ...right, ...difference }), 'INCOMPARABLE_PERIODS');
  assert.deepEqual(args, query);
});

for (const mode of ['single', 'double'] as const) {
  const args = mode === 'single' ? query : {
    ...query,
    baselinePeriod: { start: '2026-10-01T00:00:00+08:00', endExclusive: '2026-11-01T00:00:00+08:00' },
  };
  for (const direction of ['base-to-dimension', 'dimension-to-base'] as const) {
    test(`FIX-AT-01/02: ${mode} ${direction} accepts the same public analysis`, () => {
      const base = prepareAnalysis(args, trusted, policy).context;
      const dimension: DimensionResult['context'] = {
        ...structuredClone(base), dimension: 'region', sortBy: 'sales_amount_desc', limit: 20,
      };
      const left = direction === 'base-to-dimension' ? base : dimension;
      const right = direction === 'base-to-dimension' ? dimension : base;
      const before = structuredClone([left, right]);
      assert.doesNotThrow(() => assertSameAnalysis(left, right));
      assert.deepEqual([left, right], before);
    });
  }

  test(`FIX-AT-03: ${mode} same-kind contexts ignore dimension query options`, () => {
    const base = prepareAnalysis(args, trusted, policy).context;
    assertSameAnalysis(base, structuredClone(base));
    const left: DimensionResult['context'] = {
      ...structuredClone(base), dimension: 'region', sortBy: 'sales_amount_desc', limit: 20,
    };
    const right: DimensionResult['context'] = {
      ...structuredClone(base), dimension: 'customer', sortBy: 'sales_amount_asc', limit: 5,
    };
    const before = structuredClone([left, right]);
    assertSameAnalysis(left, right);
    assertSameAnalysis(right, left);
    assert.deepEqual([left, right], before);
  });

  test(`FIX-AT-05/06: ${mode} property order and absent region representations are equivalent`, () => {
    const base = prepareAnalysis(args, trusted, policy).context;
    const { scope, ...rest } = structuredClone(base);
    const reordered = {
      scope: { ...scope, regionId: undefined }, ...rest,
      currentPeriod: { endExclusive: base.currentPeriod.endExclusive, start: base.currentPeriod.start },
      baselinePeriod: base.baselinePeriod === null ? null : {
        endExclusive: base.baselinePeriod.endExclusive, start: base.baselinePeriod.start,
      },
    };
    const before = structuredClone([base, reordered]);
    assertSameAnalysis(base, reordered);
    assertSameAnalysis(reordered, base);
    assert.deepEqual([base, reordered], before);
  });
}

test('FIX-AT-04/06: public analysis differences reject in both directions without mutation', () => {
  const base = prepareAnalysis({
    ...query, baselinePeriod: { start: '2026-10-01T00:00:00+08:00', endExclusive: '2026-11-01T00:00:00+08:00' },
  }, trusted, policy).context;
  assert.ok(base.baselinePeriod);
  const differences: Partial<AnalysisResultContext>[] = [
    { analysisId: 'fixture-other-analysis' },
    { analysisAsOf: '2026-11-15T11:00:00.000Z' },
    { datasetVersion: 'fixture-other-dataset' },
    { metricDefinitionVersion: 'fixture-other-metric' },
    { calculationVersion: 'fixture-other-calculation' },
    { scope: { regionId: '1' } },
    { comparisonMode: 'single', comparisonBasis: null, baselinePeriod: null },
    { comparisonBasis: 'previous_month_same_progress' },
    { currentPeriod: { ...base.currentPeriod, start: '2026-11-02T00:00:00.000Z' } },
    { currentPeriod: { ...base.currentPeriod, endExclusive: '2026-11-15T11:00:00.000Z' } },
    { baselinePeriod: { ...base.baselinePeriod, start: '2026-10-02T00:00:00.000Z' } },
    { baselinePeriod: { ...base.baselinePeriod, endExclusive: '2026-10-30T16:00:00.000Z' } },
    { baselineTruncated: true },
  ];
  for (const difference of differences) {
    const left: DimensionResult['context'] = {
      ...structuredClone(base), dimension: 'region', sortBy: 'sales_amount_desc', limit: 20,
    };
    const right = { ...structuredClone(base), ...difference };
    const before = structuredClone([left, right]);
    rejects(() => assertSameAnalysis(left, right), 'INCOMPARABLE_PERIODS');
    rejects(() => assertSameAnalysis(right, left), 'INCOMPARABLE_PERIODS');
    assert.deepEqual([left, right], before);
  }
});


test('AT-11: fresh imports cannot write files/connect sockets; no Seed or database module dependency', () => {
  const names = ['validation', 'periods', 'decimal', 'context', 'errors'];
  for (const name of names) {
    const source = readFileSync(new URL('../../src/sales/' + name + '.ts', import.meta.url), 'utf8');
    assert.doesNotMatch(source, /scripts\/seed|from\s+['"][^'"]*database|Date\.now\(/);
  }
  const moduleUrls = names.map(name => new URL('../../src/sales/' + name + '.ts', import.meta.url).href);
  moduleUrls.push(new URL('../../../../packages/shared/src/index.ts', import.meta.url).href);
  const script = `
    import fs from 'node:fs';
    import net from 'node:net';
    import { syncBuiltinESMExports } from 'node:module';
    const forbid = () => { throw new Error('Forbidden import side effect'); };
    for (const key of ['writeFileSync','appendFileSync','mkdirSync','rmSync','renameSync','unlinkSync','createWriteStream']) fs[key] = forbid;
    for (const key of ['writeFile','appendFile','mkdir','rm','rename','unlink']) fs.promises[key] = forbid;
    net.Socket.prototype.connect = forbid;
    syncBuiltinESMExports();
    for (const url of ${JSON.stringify(moduleUrls)}) await import(url);
    console.log('import-only:ok');
  `;
  const output = execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
    cwd: new URL('../../', import.meta.url),
    env: { ...process.env, TSX_DISABLE_CACHE: '1' }, encoding: 'utf8',
  });
  assert.equal(output.trim(), 'import-only:ok');
});
