import assert from 'node:assert/strict';
import test from 'node:test';
import { Prisma } from '@prisma/client';
import {
  calculateSalesMetricChange, calculateSalesMetrics, contributionToNetChange,
  formatMoney, matchingStatus, percentageChange, serializeCount,
} from '../../src/sales/decimal.js';

test('AT-06: Decimal exact arithmetic, half-up positive/negative, normalized zero', () => {
  const before = Prisma.Decimal.precision;
  assert.equal(formatMoney(new Prisma.Decimal('0.1').plus('0.2')), '0.30');
  assert.equal(formatMoney('1.005'), '1.01');
  assert.equal(formatMoney('-1.005'), '-1.01');
  assert.equal(formatMoney('-0.004'), '0.00');
  assert.equal(formatMoney('0'), '0.00');
  assert.equal(formatMoney('9007199254740993.125'), '9007199254740993.13');
  assert.equal(Prisma.Decimal.precision, before);
  // @ts-expect-error Reject numeric money at runtime as well as at the type boundary.
  assert.throws(() => formatMoney(1.005));
  // @ts-expect-error Unsafe numeric counts must never be stringified after precision was lost.
  assert.throws(() => serializeCount(9007199254740993));
  for (const invalid of ['NaN', 'Infinity', '1e2', '']) assert.throws(() => formatMoney(invalid));
});

test('AT-07: counts above Number.MAX_SAFE_INTEGER are preserved through metrics and change', () => {
  assert.equal(serializeCount(9007199254740993n), '9007199254740993');
  assert.deepEqual(calculateSalesMetrics({ salesAmount: '9007199254740993', orderCount: '9007199254740993' }), {
    salesAmount: '9007199254740993.00', orderCount: '9007199254740993', averageOrderValue: '1.00',
  });
  const change = calculateSalesMetricChange(
    { salesAmount: '1', orderCount: '9007199254740993' },
    { salesAmount: '1', orderCount: '9007199254740992' },
  );
  assert.equal(change.orderCount, '1');
  for (const count of ['-1', '01', '1.0', '1e2', '']) assert.throws(() => serializeCount(count));
});

test('AT-06/08: AOV and AOV change/rate use unrounded intermediate values', () => {
  assert.equal(calculateSalesMetrics({ salesAmount: '2', orderCount: '3' }).averageOrderValue, '0.67');
  assert.deepEqual(calculateSalesMetricChange(
    { salesAmount: '2', orderCount: '3' }, { salesAmount: '1', orderCount: '3' },
  ), {
    salesAmount: '1.00', salesRatePercent: '100.00',
    orderCount: '0', orderCountRatePercent: '0.00',
    averageOrderValue: '0.33', averageOrderValueRatePercent: '100.00',
  });
  assert.equal(calculateSalesMetricChange(
    { salesAmount: '0.01', orderCount: '3' }, { salesAmount: '0.01', orderCount: '6' },
  ).averageOrderValueRatePercent, '100.00');
});

test('AT-08: negative changes, percent HALF_UP, zero denominator with explicit reasons', () => {
  assert.deepEqual(percentageChange('87.66', '100'), { value: '-12.34', reason: null });
  assert.deepEqual(percentageChange('101.005', '100'), { value: '1.01', reason: null });
  assert.deepEqual(percentageChange('98.995', '100'), { value: '-1.01', reason: null });
  assert.deepEqual(percentageChange('0', '0'), { value: null, reason: 'both_zero' });
  assert.deepEqual(percentageChange('100', '0'), { value: null, reason: 'baseline_zero' });
  assert.deepEqual(contributionToNetChange('-40', '-10'), { value: '400.00', reason: null });
  assert.deepEqual(contributionToNetChange('30', '-10'), { value: '-300.00', reason: null });
  assert.deepEqual(contributionToNetChange('10', '0'), { value: null, reason: 'net_change_zero' });
  const change = calculateSalesMetricChange(
    { salesAmount: '0', orderCount: '0' }, { salesAmount: '30', orderCount: '3' },
  );
  assert.equal(change.orderCount, '-3');
  assert.equal(change.salesRatePercent, '-100.00');
  assert.equal(change.orderCountRatePercent, '-100.00');
  assert.equal(change.averageOrderValue, null);
  assert.equal(change.averageOrderValueRatePercent, null);
});

test('AT-05/08: no orders differs from PAID zero-amount orders; inconsistent raw totals fail', () => {
  assert.deepEqual(calculateSalesMetrics({ salesAmount: '0', orderCount: '0' }), {
    salesAmount: '0.00', orderCount: '0', averageOrderValue: null,
  });
  assert.equal(matchingStatus('0'), 'no_matching_orders');
  assert.equal(matchingStatus('1'), 'has_orders');
  assert.equal(calculateSalesMetrics({ salesAmount: '0', orderCount: '1' }).averageOrderValue, '0.00');
  assert.throws(() => calculateSalesMetrics({ salesAmount: '1', orderCount: '0' }));
  assert.throws(() => calculateSalesMetrics({ salesAmount: '-1', orderCount: '1' }));
  const change = calculateSalesMetricChange(
    { salesAmount: '1', orderCount: '1' }, { salesAmount: '0', orderCount: '1' },
  );
  assert.equal(change.averageOrderValueRatePercent, null);
});
