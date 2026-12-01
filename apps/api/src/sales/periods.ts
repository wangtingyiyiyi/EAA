import { SALES_DEMO_AS_OF, SALES_DEMO_COVERAGE_START, type ComparisonBasis, type Period } from '@eaa/shared';
import { SalesAnalysisError } from './errors.js';
import { onlyKeys, parseTimestamp, record } from './validation.js';

export const SALES_TIMEZONE = 'Asia/Shanghai' as const;
export const DEMO_AS_OF = SALES_DEMO_AS_OF;
export const DEMO_COVERAGE: Readonly<Period> = Object.freeze({
  start: SALES_DEMO_COVERAGE_START, endExclusive: DEMO_AS_OF,
});
const OFFSET = 8 * 60 * 60 * 1000;
export type CalendarKind = 'month' | 'quarter';
export type CalendarComparison = {
  currentPeriod: Period;
  baselinePeriod: Period;
  comparisonBasis: Exclude<ComparisonBasis, 'explicit_periods'>;
  baselineTruncated: boolean;
  warnings: string[];
};

function shanghaiTimestamp(ms: number): string {
  return new Date(ms + OFFSET).toISOString().replace('Z', '+08:00');
}

function monthBoundary(year: number, monthIndex: number): number {
  const date = new Date(0);
  date.setUTCFullYear(year, monthIndex, 1);
  date.setUTCHours(0, 0, 0, 0);
  return date.getTime() - OFFSET;
}

/** Frozen modern Shanghai calendar: fixed UTC+08, never the host timezone or a DST calendar. */
export function naturalPeriod(kind: CalendarKind, containing: string): Period {
  if (kind !== 'month' && kind !== 'quarter') throw new SalesAnalysisError('INVALID_ARGUMENT');
  const local = new Date(parseTimestamp(containing) + OFFSET);
  const months = kind === 'month' ? 1 : 3;
  const month = Math.floor(local.getUTCMonth() / months) * months;
  return {
    start: shanghaiTimestamp(monthBoundary(local.getUTCFullYear(), month)),
    endExclusive: shanghaiTimestamp(monthBoundary(local.getUTCFullYear(), month + months)),
  };
}

/** Resolve one month against the trusted snapshot. No comparison window is added. */
export function resolveSalesMonth(value: unknown, analysisAsOf: string): Period {
  const intent = record(value);
  if (intent.kind === 'explicit_month') {
    onlyKeys(intent, ['kind', 'year', 'month']);
    const { year, month } = intent;
    if (typeof year !== 'number' || !Number.isInteger(year) || year < 1900 || year > 9998
        || typeof month !== 'number' || !Number.isInteger(month) || month < 1 || month > 12) {
      throw new SalesAnalysisError('INVALID_ARGUMENT');
    }
    return { start: shanghaiTimestamp(monthBoundary(year, month - 1)), endExclusive: shanghaiTimestamp(monthBoundary(year, month)) };
  }
  onlyKeys(intent, ['kind']);
  const start = parseTimestamp(naturalPeriod('month', analysisAsOf).start);
  if (intent.kind === 'current_month') {
    if (start >= parseTimestamp(analysisAsOf)) throw new SalesAnalysisError('COVERAGE_INSUFFICIENT');
    return { start: shanghaiTimestamp(start), endExclusive: analysisAsOf };
  }
  if (intent.kind === 'previous_month') {
    const local = new Date(start + OFFSET);
    return {
      start: shanghaiTimestamp(monthBoundary(local.getUTCFullYear(), local.getUTCMonth() - 1)),
      endExclusive: shanghaiTimestamp(start),
    };
  }
  throw new SalesAnalysisError('INVALID_ARGUMENT');
}

/** Elapsed Shanghai calendar days plus time-of-day equals elapsed milliseconds under the fixed +08 rule. */
export function calendarComparison(
  kind: CalendarKind,
  analysisAsOf: string,
  containing: string = analysisAsOf,
): CalendarComparison {
  const natural = naturalPeriod(kind, containing);
  const start = parseTimestamp(natural.start);
  const naturalEnd = parseTimestamp(natural.endExclusive);
  const end = Math.min(parseTimestamp(analysisAsOf), naturalEnd);
  if (end <= start) throw new SalesAnalysisError('INVALID_ARGUMENT');
  const local = new Date(start + OFFSET);
  const previousStart = monthBoundary(local.getUTCFullYear(), local.getUTCMonth() - (kind === 'month' ? 1 : 3));
  const complete = end === naturalEnd;
  const proposedEnd = complete ? start : previousStart + (end - start);
  const previousEnd = Math.min(proposedEnd, start);
  const baselineTruncated = proposedEnd > start;
  return {
    currentPeriod: { start: natural.start, endExclusive: shanghaiTimestamp(end) },
    baselinePeriod: { start: shanghaiTimestamp(previousStart), endExclusive: shanghaiTimestamp(previousEnd) },
    comparisonBasis: complete
      ? (kind === 'month' ? 'previous_full_month' : 'previous_full_quarter')
      : (kind === 'month' ? 'previous_month_same_progress' : 'previous_quarter_same_progress'),
    baselineTruncated,
    warnings: baselineTruncated ? ['BASELINE_TRUNCATED'] : [],
  };
}
