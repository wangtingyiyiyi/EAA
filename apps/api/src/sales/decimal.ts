import { Prisma } from '@prisma/client';
import type { SalesMetricChange, SalesMetrics } from '@eaa/shared';
import { SalesAnalysisError } from './errors.js';

// Isolated configuration: do not mutate Prisma.Decimal's process-wide precision/rounding.
// 80 significant digits exceed the database's money and signed BIGINT precision.
const Decimal = Prisma.Decimal.clone({ precision: 80, rounding: Prisma.Decimal.ROUND_HALF_UP });
export type DecimalInput = string | bigint | Prisma.Decimal;
export type CountInput = string | bigint;
export type RawSalesMetrics = { salesAmount: DecimalInput; orderCount: CountInput };
export type RatioResult = {
  value: string | null;
  reason: 'both_zero' | 'baseline_zero' | 'net_change_zero' | null;
};

function decimal(value: DecimalInput): Prisma.Decimal {
  try {
    if (typeof value === 'number' || (typeof value === 'string' && !/^[+-]?\d+(?:\.\d+)?$/.test(value))) {
      throw new Error();
    }
    const result = new Decimal(typeof value === 'bigint' ? value.toString() : value);
    if (!result.isFinite()) throw new Error();
    return result;
  } catch {
    throw new SalesAnalysisError('INVALID_ARGUMENT');
  }
}

export function serializeCount(value: CountInput): string {
  if (typeof value !== 'string' && typeof value !== 'bigint') throw new SalesAnalysisError('INVALID_ARGUMENT');
  const text = value.toString();
  if (!/^(0|[1-9]\d*)$/.test(text)) throw new SalesAnalysisError('INVALID_ARGUMENT');
  return text;
}

export function formatMoney(value: DecimalInput): string {
  const rounded = decimal(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  return rounded.isZero() ? '0.00' : rounded.toFixed(2);
}

export function percentageChange(current: DecimalInput, baseline: DecimalInput): RatioResult {
  const c = decimal(current), b = decimal(baseline);
  if (b.isZero()) return { value: null, reason: c.isZero() ? 'both_zero' : 'baseline_zero' };
  return { value: formatMoney(c.minus(b).div(b).times(100)), reason: null };
}

export function contributionToNetChange(change: DecimalInput, netChange: DecimalInput): RatioResult {
  const denominator = decimal(netChange);
  const numerator = decimal(change);
  return denominator.isZero()
    ? { value: null, reason: 'net_change_zero' }
    : { value: formatMoney(numerator.div(denominator).times(100)), reason: null };
}

function rawMetrics(input: RawSalesMetrics) {
  const amount = decimal(input.salesAmount);
  const count = BigInt(serializeCount(input.orderCount));
  if (amount.isNegative()) throw new SalesAnalysisError('INVALID_ARGUMENT');
  if (count === 0n && !amount.isZero()) throw new SalesAnalysisError('RECONCILIATION_FAILED');
  return {
    amount, count,
    average: count === 0n ? null : amount.div(count.toString()),
  };
}

export function calculateSalesMetrics(input: RawSalesMetrics): SalesMetrics {
  const raw = rawMetrics(input);
  return {
    salesAmount: formatMoney(raw.amount),
    orderCount: raw.count.toString(),
    averageOrderValue: raw.average === null ? null : formatMoney(raw.average),
  };
}

export function calculateSalesMetricChange(current: RawSalesMetrics, baseline: RawSalesMetrics): SalesMetricChange {
  const c = rawMetrics(current), b = rawMetrics(baseline);
  return {
    salesAmount: formatMoney(c.amount.minus(b.amount)),
    salesRatePercent: percentageChange(c.amount, b.amount).value,
    orderCount: (c.count - b.count).toString(),
    orderCountRatePercent: percentageChange(c.count, b.count).value,
    averageOrderValue: c.average === null || b.average === null ? null : formatMoney(c.average.minus(b.average)),
    averageOrderValueRatePercent: c.average === null || b.average === null
      ? null : percentageChange(c.average, b.average).value,
  };
}

export function matchingStatus(orderCount: CountInput): 'has_orders' | 'no_matching_orders' {
  return serializeCount(orderCount) === '0' ? 'no_matching_orders' : 'has_orders';
}
