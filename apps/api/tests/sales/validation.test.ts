import assert from 'node:assert/strict';
import test from 'node:test';
import { SalesAnalysisError, toSalesToolError } from '../../src/sales/errors.js';
import {
  comparisonMode, parseTimestamp, validateDimensionQuery, validatePeriod,
  validateRegionId, validateSalesQuery,
} from '../../src/sales/validation.js';

const period = { start: '2026-11-01T00:00:00+08:00', endExclusive: '2026-11-15T20:00:00+08:00' };
const baseline = { start: '2026-10-01T00:00:00+08:00', endExclusive: '2026-10-15T20:00:00+08:00' };
const query = { scope: {}, currentPeriod: period };
function rejects(run: () => unknown, code = 'INVALID_ARGUMENT') {
  assert.throws(run, (error: unknown) => error instanceof SalesAnalysisError && error.code === code);
}

test('AT-01: baseline presence is the only mode; no conflicting model-declared fields', () => {
  assert.equal(comparisonMode(validateSalesQuery(query)), 'single');
  assert.equal(comparisonMode(validateSalesQuery({ ...query, baselinePeriod: baseline })), 'double');
  rejects(() => validateSalesQuery({ ...query, baselinePeriod: null }));
  for (const extra of [
    { comparisonMode: 'double' }, { authorizedScope: 'all_regions' },
    { datasetVersion: 'invented' }, { analysisAsOf: period.endExclusive },
  ]) rejects(() => validateSalesQuery({ ...query, ...extra }));
});

test('AT-02/07: positive signed BIGINT IDs, no Number conversion', () => {
  assert.equal(validateRegionId('9007199254740993'), '9007199254740993');
  assert.equal(validateRegionId('9223372036854775807'), '9223372036854775807');
  for (const id of ['0', '-1', '+1', '01', '1.0', '1e3', ' 1', '', '9223372036854775808', 1, 1n, null]) {
    rejects(() => validateRegionId(id), 'INVALID_SCOPE');
  }
  for (const scope of [undefined, null, [], { customerId: '1' }, { regionId: 'x' }]) {
    rejects(() => validateSalesQuery({ ...query, scope }), 'INVALID_SCOPE');
  }
});

test('AT-02: strict real timestamps with explicit offset and at most millisecond precision', () => {
  assert.equal(parseTimestamp('2026-11-15T20:00:00.123+08:00'), Date.UTC(2026, 10, 15, 12, 0, 0, 123));
  assert.equal(parseTimestamp('2026-11-15T12:00:00.1Z'), Date.UTC(2026, 10, 15, 12, 0, 0, 100));
  assert.equal(parseTimestamp('2024-02-29T00:00:00Z'), Date.UTC(2024, 1, 29));
  for (const stamp of [
    '2026-02-29T00:00:00Z', '2026-04-31T00:00:00Z', '2026-13-01T00:00:00Z',
    '2026-01-00T00:00:00Z', '2026-01-01T24:00:00Z', '2026-01-01T00:60:00Z',
    '2026-01-01T00:00:60Z', '2026-01-01T00:00:00.1234Z',
    '2026-01-01T00:00:00', '2026-01-01', '2026-01-01T00:00:00+24:00',
    '2026-01-01T00:00:00+08:60', '', null, 123,
  ]) rejects(() => parseTimestamp(stamp));
  rejects(() => validatePeriod({ start: period.start, endExclusive: period.start }));
  rejects(() => validatePeriod({ start: period.endExclusive, endExclusive: period.start }));
  rejects(() => validatePeriod({ ...period, inclusive: true }));
});

test('AT-02: all dimensions/sorts and single-period restrictions; default and bounded limit', () => {
  for (const dimension of ['region', 'customer', 'product']) {
    for (const sortBy of ['sales_amount_asc', 'sales_amount_desc', 'change_asc', 'change_desc']) {
      assert.equal(validateDimensionQuery({ ...query, baselinePeriod: baseline, dimension, sortBy }).limit, 20);
      if (sortBy.startsWith('change_')) {
        rejects(() => validateDimensionQuery({ ...query, dimension, sortBy }));
      } else {
        assert.equal(validateDimensionQuery({ ...query, dimension, sortBy, limit: 200 }).limit, 200);
      }
    }
  }
  const args = { ...query, dimension: 'region', sortBy: 'sales_amount_desc' };
  for (const limit of [0, -1, 1.5, 201, NaN, Infinity, '20', null]) {
    rejects(() => validateDimensionQuery({ ...args, limit }));
  }
  rejects(() => validateDimensionQuery({ ...args, dimension: 'brand' }));
  rejects(() => validateDimensionQuery({ ...args, sortBy: 'paid_amount' }));
  rejects(() => validateDimensionQuery({ ...args, extra: true }));
  for (const value of [undefined, null, [], 'query']) rejects(() => validateSalesQuery(value));
});

test('AT-10: fixed safe error DTO, all codes, retryability and unknown exception redaction', () => {
  const codes = [
    'INVALID_ARGUMENT', 'INVALID_SCOPE', 'FORBIDDEN', 'INCOMPARABLE_PERIODS',
    'COVERAGE_INSUFFICIENT', 'COVERAGE_UNKNOWN', 'RECONCILIATION_FAILED',
    'DATA_SOURCE_UNAVAILABLE', 'QUERY_TIMEOUT',
  ] as const;
  for (const code of codes) {
    const output = toSalesToolError(new SalesAnalysisError(code), 'get_sales_metrics', 'analysis-1');
    assert.deepEqual(Object.keys(output).sort(), ['status', 'tool', 'code', 'message', 'analysisId', 'retryable'].sort());
    assert.equal(output.code, code);
    assert.equal(output.status, 'error');
    assert.equal(output.retryable, code === 'QUERY_TIMEOUT' || code === 'DATA_SOURCE_UNAVAILABLE');
    assert.equal(output.analysisId, 'analysis-1');
  }
  const error = new Error('SELECT secret FROM private; postgres://user:password@host/db');
  error.stack = 'PRIVATE_STACK';
  for (const failure of [error, { code: 'QUERY_TIMEOUT', message: error.message }, null, 'password']) {
    const output = toSalesToolError(failure, 'analyze_sales_by_dimension');
    assert.equal(output.code, 'DATA_SOURCE_UNAVAILABLE');
    assert.equal(output.analysisId, null);
    assert.doesNotMatch(JSON.stringify(output), /SELECT|postgres:|password|PRIVATE_STACK/);
  }
});
