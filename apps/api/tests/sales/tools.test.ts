import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { SalesRepository } from '../../src/sales/repository.js';
import { createSalesTools } from '../../src/sales/tools.js';
import { DEMO_AS_OF, DEMO_COVERAGE } from '../../src/sales/periods.js';

const trusted = {
  analysisId: 'analysis-001', analysisAsOf: DEMO_AS_OF,
  datasetVersion: 'm1.3-sales-data-v1',
  metricDefinitionVersion: 'm1.4-sales-metrics-v1',
  authorizedScope: 'all_regions' as const, timezone: 'Asia/Shanghai' as const,
};
const policy = {
  calculationVersion: 'm1.4-02-sales-tools-v1',
  coverage: { status: 'known' as const, period: DEMO_COVERAGE },
};
const period = { start: '2026-11-01T00:00:00+08:00', endExclusive: DEMO_AS_OF };

function fakeRepository(overrides: Partial<SalesRepository> = {}): SalesRepository {
  return {
    async getMetrics() {
      return {
        current: { salesAmount: '30.00', orderCount: '2' },
        baseline: null,
      };
    },
    async getDimension() {
      throw new Error('not used');
    },
    ...overrides,
  };
}

test('AT-01/20/21: closed registry exposes exactly two tools and injects trusted versions', async () => {
  const tools = createSalesTools({ repository: fakeRepository(), trustedContext: trusted, policy });
  assert.deepEqual(Object.keys(tools).sort(), ['analyze_sales_by_dimension', 'get_sales_metrics']);
  const result = await tools.get_sales_metrics({ scope: {}, currentPeriod: period });
  assert.equal(result.status, 'ok');
  if (result.status !== 'ok') return;
  assert.equal(result.context.datasetVersion, 'm1.3-sales-data-v1');
  assert.equal(result.context.metricDefinitionVersion, 'm1.4-sales-metrics-v1');
  assert.equal(result.context.calculationVersion, 'm1.4-02-sales-tools-v1');
  assert.deepEqual(result.current, {
    salesAmount: '30.00', orderCount: '2', averageOrderValue: '15.00',
  });
  assert.equal(result.baseline, null);
  assert.equal(result.change, null);
});

test('AT-01/04/21: invalid, unknown and SQL-shaped arguments fail before Repository access', async () => {
  let calls = 0;
  const repository = fakeRepository({
    async getMetrics() { calls++; throw new Error('must not query'); },
    async getDimension() { calls++; throw new Error('must not query'); },
  });
  const tools = createSalesTools({ repository, trustedContext: trusted, policy });
  for (const args of [
    { scope: {}, currentPeriod: period, sql: 'SELECT * FROM sales_orders' },
    { scope: {}, currentPeriod: period, table: 'sales_orders' },
    { scope: {}, currentPeriod: period, metric: 'revenue' },
    { scope: {}, currentPeriod: period, statementTimeoutMs: 1 },
    { scope: {}, currentPeriod: period, dimension: 'region', sortBy: 'sales_amount_desc' },
  ]) {
    const result = await tools.get_sales_metrics(args);
    assert.equal(result.status, 'error');
    if (result.status === 'error') assert.equal(result.code, 'INVALID_ARGUMENT');
  }
  const outside = await tools.get_sales_metrics({
    scope: {}, currentPeriod: { start: '2024-10-01T00:00:00+08:00', endExclusive: period.start },
  });
  assert.equal(outside.status, 'error');
  if (outside.status === 'error') assert.equal(outside.code, 'COVERAGE_INSUFFICIENT');
  assert.equal(calls, 0);
});

test('AT-23: unequal overlapping explicit periods pass through independently', async () => {
  let received: unknown;
  const repository = fakeRepository({
    async getMetrics(query) {
      received = query;
      return {
        current: { salesAmount: '10.00', orderCount: '1' },
        baseline: { salesAmount: '10.00', orderCount: '1' },
      };
    },
  });
  const tools = createSalesTools({ repository, trustedContext: trusted, policy });
  const args = {
    scope: {},
    currentPeriod: { start: '2026-11-01T00:00:00+08:00', endExclusive: '2026-11-10T00:00:00+08:00' },
    baselinePeriod: { start: '2026-11-05T00:00:00+08:00', endExclusive: '2026-11-15T20:00:00+08:00' },
  };
  const result = await tools.get_sales_metrics(args);
  assert.equal(result.status, 'ok');
  if (result.status === 'ok') assert.equal(result.context.comparisonBasis, 'explicit_periods');
  assert.deepEqual(received, {
    scope: {},
    currentPeriod: { start: '2026-10-31T16:00:00.000Z', endExclusive: '2026-11-09T16:00:00.000Z' },
    baselinePeriod: { start: '2026-11-04T16:00:00.000Z', endExclusive: '2026-11-15T12:00:00.000Z' },
  });
});

test('AT-06/10/11: dimension output keeps full totals, remainder and view-specific rows', async () => {
  const repository = fakeRepository({
    async getDimension() {
      return {
        totals: { currentAmount: '150.00', baselineAmount: '120.00', netChangeAmount: '30.00' },
        rows: [{
          entityId: '1', entityCode: 'EC', entityName: 'East',
          currentAmount: '100.00', baselineAmount: '80.00', changeAmount: '20.00',
          changeRatePercent: '25.00', contributionToNetChangePercent: '66.67', rank: '1',
        }],
        remainder: {
          entityCount: '1', currentAmount: '50.00', baselineAmount: '40.00', changeAmount: '10.00',
        },
        reconciliation: { currentMatched: true, baselineMatched: true, changeMatched: true },
        truncated: true,
      };
    },
  });
  const tools = createSalesTools({ repository, trustedContext: trusted, policy });
  const result = await tools.analyze_sales_by_dimension({
    scope: {}, currentPeriod: period,
    baselinePeriod: { start: '2026-10-01T00:00:00+08:00', endExclusive: '2026-10-15T20:00:00+08:00' },
    dimension: 'region', sortBy: 'change_desc', limit: 1,
  });
  assert.equal(result.status, 'ok');
  if (result.status !== 'ok') return;
  assert.equal(result.context.dimension, 'region');
  assert.equal(result.context.sortBy, 'change_desc');
  assert.equal(result.context.limit, 1);
  assert.equal(result.rows[0]?.rank, '1');
  assert.equal(result.remainder.changeAmount, '10.00');
  assert.equal(result.reconciliation.changeMatched, true);
});

test('AT-05/11: null rates and non-additive contribution views emit stable warnings', async () => {
  const repository = fakeRepository({
    async getMetrics() {
      return {
        current: { salesAmount: '0.00', orderCount: '0' },
        baseline: { salesAmount: '0.00', orderCount: '0' },
      };
    },
    async getDimension() {
      return {
        totals: { currentAmount: '0.00', baselineAmount: '0.00', netChangeAmount: '0.00' },
        rows: [],
        remainder: { entityCount: '0', currentAmount: '0.00', baselineAmount: '0.00', changeAmount: '0.00' },
        reconciliation: { currentMatched: true, baselineMatched: true, changeMatched: true },
        truncated: false,
      };
    },
  });
  const tools = createSalesTools({ repository, trustedContext: trusted, policy });
  const args = { ...({ scope: {}, currentPeriod: period }), baselinePeriod: {
    start: '2026-10-01T00:00:00+08:00', endExclusive: '2026-10-15T20:00:00+08:00',
  } };
  const metrics = await tools.get_sales_metrics(args);
  assert.equal(metrics.status, 'ok');
  if (metrics.status === 'ok') assert.deepEqual(metrics.warnings, [
    'SALES_RATE_BASELINE_ZERO', 'ORDER_COUNT_RATE_BASELINE_ZERO',
    'AVERAGE_ORDER_VALUE_CHANGE_UNAVAILABLE',
  ]);
  const dimension = await tools.analyze_sales_by_dimension({
    ...args, dimension: 'product', sortBy: 'change_desc', limit: 20,
  });
  assert.equal(dimension.status, 'ok');
  if (dimension.status === 'ok') assert.deepEqual(dimension.warnings, [
    'NET_CHANGE_ZERO_CONTRIBUTION_UNAVAILABLE', 'DIMENSION_CONTRIBUTIONS_ARE_NON_ADDITIVE',
  ]);
});

test('QA-04: dimension null change rates distinguish baseline-zero and both-zero reasons', async () => {
  const repository = fakeRepository({
    async getDimension() {
      return {
        totals: { currentAmount: '100.00', baselineAmount: '0.00', netChangeAmount: '100.00' },
        rows: [
          {
            entityId: '1', entityCode: 'ONE', entityName: 'One', currentAmount: '100.00',
            baselineAmount: '0.00', changeAmount: '100.00', changeRatePercent: null,
            contributionToNetChangePercent: '100.00', rank: '1',
          },
          {
            entityId: '2', entityCode: 'ZERO', entityName: 'Zero', currentAmount: '0.00',
            baselineAmount: '0.00', changeAmount: '0.00', changeRatePercent: null,
            contributionToNetChangePercent: '0.00', rank: '2',
          },
        ],
        remainder: { entityCount: '0', currentAmount: '0.00', baselineAmount: '0.00', changeAmount: '0.00' },
        reconciliation: { currentMatched: true, baselineMatched: true, changeMatched: true },
        truncated: false,
      };
    },
  });
  const tools = createSalesTools({ repository, trustedContext: trusted, policy });
  const result = await tools.analyze_sales_by_dimension({
    scope: {}, currentPeriod: period,
    baselinePeriod: { start: '2026-10-01T00:00:00+08:00', endExclusive: '2026-10-15T20:00:00+08:00' },
    dimension: 'region', sortBy: 'change_desc', limit: 20,
  });
  assert.equal(result.status, 'ok');
  if (result.status === 'ok') assert.deepEqual(result.warnings, [
    'DIMENSION_CHANGE_RATE_BASELINE_ZERO',
    'DIMENSION_CHANGE_RATE_BOTH_ZERO',
  ]);
});

test('AT-13: Repository failures are redacted into the safe public error protocol', async () => {
  const secret = new Error('SELECT private FROM table; postgresql://user:password@host/db');
  const tools = createSalesTools({
    repository: fakeRepository({ async getMetrics() { throw secret; } }),
    trustedContext: trusted, policy,
  });
  const result = await tools.get_sales_metrics({ scope: {}, currentPeriod: period });
  assert.equal(result.status, 'error');
  if (result.status === 'error') {
    assert.equal(result.code, 'DATA_SOURCE_UNAVAILABLE');
    assert.equal(result.retryable, true);
    assert.doesNotMatch(JSON.stringify(result), /SELECT|postgresql|password/);
  }
});

test('AT-20: fresh Repository and tools imports do not connect, write or start a service', () => {
  const names = ['repository', 'tools'];
  for (const name of names) {
    const source = readFileSync(new URL(`../../src/sales/${name}.ts`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /scripts\/seed|from\s+['"][^'"]*database|process\.env|Date\.now\(/);
  }
  const urls = names.map(name => new URL(`../../src/sales/${name}.ts`, import.meta.url).href);
  const script = `
    import fs from 'node:fs';
    import net from 'node:net';
    import { syncBuiltinESMExports } from 'node:module';
    const forbid = () => { throw new Error('Forbidden import side effect'); };
    for (const key of ['writeFileSync','appendFileSync','mkdirSync','rmSync','renameSync','unlinkSync','createWriteStream']) fs[key] = forbid;
    for (const key of ['writeFile','appendFile','mkdir','rm','rename','unlink']) fs.promises[key] = forbid;
    net.Socket.prototype.connect = forbid;
    syncBuiltinESMExports();
    for (const url of ${JSON.stringify(urls)}) await import(url);
    console.log('import-only:ok');
  `;
  const output = execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
    cwd: new URL('../../', import.meta.url),
    env: { ...process.env, TSX_DISABLE_CACHE: '1' }, encoding: 'utf8',
  });
  assert.equal(output.trim(), 'import-only:ok');
});
