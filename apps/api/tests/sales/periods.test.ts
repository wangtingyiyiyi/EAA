import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calendarComparison, DEMO_AS_OF, DEMO_COVERAGE, naturalPeriod,
} from '../../src/sales/periods.js';

test('AT-03: Shanghai natural month and quarter, UTC date crossing midnight', () => {
  assert.deepEqual(naturalPeriod('month', '2026-10-31T16:00:00Z'), {
    start: '2026-11-01T00:00:00.000+08:00',
    endExclusive: '2026-12-01T00:00:00.000+08:00',
  });
  assert.deepEqual(naturalPeriod('quarter', DEMO_AS_OF), {
    start: '2026-10-01T00:00:00.000+08:00',
    endExclusive: '2027-01-01T00:00:00.000+08:00',
  });
  assert.equal(DEMO_COVERAGE.start, '2024-11-01T00:00:00+08:00');
  assert.equal(DEMO_COVERAGE.endExclusive, DEMO_AS_OF);
  assert.throws(() => naturalPeriod('year' as 'month', DEMO_AS_OF));
});

test('AT-04: exact demo month and quarter same-progress windows, no live clock', () => {
  const month = calendarComparison('month', DEMO_AS_OF);
  assert.deepEqual(month, {
    currentPeriod: { start: '2026-11-01T00:00:00.000+08:00', endExclusive: '2026-11-15T20:00:00.000+08:00' },
    baselinePeriod: { start: '2026-10-01T00:00:00.000+08:00', endExclusive: '2026-10-15T20:00:00.000+08:00' },
    comparisonBasis: 'previous_month_same_progress', baselineTruncated: false, warnings: [],
  });
  const quarter = calendarComparison('quarter', DEMO_AS_OF);
  assert.deepEqual(quarter.baselinePeriod, {
    start: '2026-07-01T00:00:00.000+08:00', endExclusive: '2026-08-15T20:00:00.000+08:00',
  });
  assert.equal(quarter.comparisonBasis, 'previous_quarter_same_progress');
});

test('AT-04: cross-year and leap-day same-progress, short baseline truncates with warning', () => {
  assert.deepEqual(calendarComparison('month', '2026-01-15T12:34:56.789+08:00').baselinePeriod, {
    start: '2025-12-01T00:00:00.000+08:00', endExclusive: '2025-12-15T12:34:56.789+08:00',
  });
  const leap = calendarComparison('month', '2024-03-29T12:00:00+08:00');
  assert.equal(leap.baselinePeriod.endExclusive, '2024-02-29T12:00:00.000+08:00');
  assert.equal(leap.baselineTruncated, false);
  for (const stamp of ['2024-03-30T00:00:00+08:00', '2026-03-29T00:00:00+08:00']) {
    const comparison = calendarComparison('month', stamp);
    // At exactly the previous natural end, no overflow/truncation is needed.
    assert.equal(comparison.baselineTruncated, false);
  }
  const truncated = calendarComparison('month', '2026-03-31T20:00:00+08:00');
  assert.equal(truncated.baselinePeriod.endExclusive, '2026-03-01T00:00:00.000+08:00');
  assert.equal(truncated.baselineTruncated, true);
  assert.deepEqual(truncated.warnings, ['BASELINE_TRUNCATED']);
  const quarter = calendarComparison('quarter', '2026-09-30T20:00:00+08:00');
  assert.equal(quarter.baselinePeriod.endExclusive, '2026-07-01T00:00:00.000+08:00');
  assert.equal(quarter.baselineTruncated, true);
});

test('AT-04: completed historical periods compare full calendar periods of unequal lengths', () => {
  const february = calendarComparison('month', DEMO_AS_OF, '2024-02-15T12:00:00+08:00');
  assert.equal(february.currentPeriod.endExclusive, '2024-03-01T00:00:00.000+08:00');
  assert.deepEqual(february.baselinePeriod, {
    start: '2024-01-01T00:00:00.000+08:00', endExclusive: '2024-02-01T00:00:00.000+08:00',
  });
  assert.equal(february.comparisonBasis, 'previous_full_month');
  const q3 = calendarComparison('quarter', DEMO_AS_OF, '2026-08-01T00:00:00+08:00');
  assert.equal(q3.comparisonBasis, 'previous_full_quarter');
  assert.equal(q3.currentPeriod.endExclusive, '2026-10-01T00:00:00.000+08:00');
  assert.equal(q3.baselineTruncated, false);
  assert.throws(() => calendarComparison('month', '2026-11-01T00:00:00+08:00'));
  assert.throws(() => calendarComparison('month', DEMO_AS_OF, '2026-12-01T00:00:00+08:00'));
});

test('AT-03/04: frozen modern Shanghai +08 rules ignore host DST and timezone', () => {
  const original = process.env.TZ;
  try {
    for (const tz of ['America/New_York', 'Pacific/Honolulu', 'Asia/Shanghai']) {
      process.env.TZ = tz;
      assert.deepEqual(naturalPeriod('month', '2026-03-08T07:00:00Z'), {
        start: '2026-03-01T00:00:00.000+08:00', endExclusive: '2026-04-01T00:00:00.000+08:00',
      });
      assert.equal(calendarComparison('month', '2026-03-08T07:00:00Z').baselinePeriod.endExclusive,
        '2026-02-08T15:00:00.000+08:00');
    }
  } finally {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  }
});
