import type { Dimension, DimensionQuery, DimensionSort, Period, SalesQuery, SalesScope } from '@eaa/shared';
import { SalesAnalysisError } from './errors.js';

const MAX_ID = 9223372036854775807n;
const dimensions: readonly Dimension[] = ['region', 'customer', 'product'];
const sorts: readonly DimensionSort[] = [
  'sales_amount_asc', 'sales_amount_desc', 'change_asc', 'change_desc',
];

export function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new SalesAnalysisError('INVALID_ARGUMENT');
  }
  return value as Record<string, unknown>;
}

export function onlyKeys(value: Record<string, unknown>, keys: readonly string[]): void {
  if (Object.keys(value).some(key => !keys.includes(key))) {
    throw new SalesAnalysisError('INVALID_ARGUMENT');
  }
}

export function validateRegionId(value: unknown): string {
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,18}$/.test(value)
    || BigInt(value) > MAX_ID) {
    throw new SalesAnalysisError('INVALID_SCOPE');
  }
  return value;
}

/** Reject Date's silent rollover (e.g. February 30), ambiguous local time and sub-milliseconds. */
export function parseTimestamp(value: unknown): number {
  if (typeof value !== 'string') throw new SalesAnalysisError('INVALID_ARGUMENT');
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!match) throw new SalesAnalysisError('INVALID_ARGUMENT');
  const [, y, mo, d, h, mi, s, fraction, zone] = match;
  const year = Number(y), month = Number(mo), day = Number(d);
  const hour = Number(h), minute = Number(mi), second = Number(s);
  const ms = Number((fraction ?? '').padEnd(3, '0'));
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second, ms);
  if (month < 1 || month > 12 || day < 1 || hour > 23 || minute > 59 || second > 59
    || date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1
    || date.getUTCDate() !== day) {
    throw new SalesAnalysisError('INVALID_ARGUMENT');
  }
  let offsetMinutes = 0;
  if (zone !== 'Z') {
    const offsetHour = Number(zone!.slice(1, 3));
    const offsetMinute = Number(zone!.slice(4, 6));
    if (offsetHour > 23 || offsetMinute > 59) throw new SalesAnalysisError('INVALID_ARGUMENT');
    offsetMinutes = (zone![0] === '+' ? 1 : -1) * (offsetHour * 60 + offsetMinute);
  }
  return date.getTime() - offsetMinutes * 60_000;
}

export function validatePeriod(value: unknown): Period {
  const input = record(value);
  onlyKeys(input, ['start', 'endExclusive']);
  const start = parseTimestamp(input.start);
  const end = parseTimestamp(input.endExclusive);
  if (start >= end) throw new SalesAnalysisError('INVALID_ARGUMENT');
  return { start: new Date(start).toISOString(), endExclusive: new Date(end).toISOString() };
}

function validateScope(value: unknown): SalesScope {
  try {
    const input = record(value);
    onlyKeys(input, ['regionId']);
    return input.regionId === undefined ? {} : { regionId: validateRegionId(input.regionId) };
  } catch {
    throw new SalesAnalysisError('INVALID_SCOPE');
  }
}

function queryFields(input: Record<string, unknown>): SalesQuery {
  return {
    scope: validateScope(input.scope),
    currentPeriod: validatePeriod(input.currentPeriod),
    ...(input.baselinePeriod === undefined ? {} : { baselinePeriod: validatePeriod(input.baselinePeriod) }),
  };
}

export function validateSalesQuery(value: unknown): SalesQuery {
  const input = record(value);
  onlyKeys(input, ['scope', 'currentPeriod', 'baselinePeriod']);
  return queryFields(input);
}

export function comparisonMode(query: SalesQuery): 'single' | 'double' {
  return query.baselinePeriod === undefined ? 'single' : 'double';
}

export function validateDimensionQuery(value: unknown): DimensionQuery {
  const input = record(value);
  onlyKeys(input, ['scope', 'currentPeriod', 'baselinePeriod', 'dimension', 'sortBy', 'limit']);
  const query = queryFields(input);
  if (!dimensions.includes(input.dimension as Dimension) || !sorts.includes(input.sortBy as DimensionSort)) {
    throw new SalesAnalysisError('INVALID_ARGUMENT');
  }
  const sortBy = input.sortBy as DimensionSort;
  if (comparisonMode(query) === 'single' && sortBy.startsWith('change_')) {
    throw new SalesAnalysisError('INVALID_ARGUMENT');
  }
  const limit = input.limit === undefined ? 20 : input.limit;
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 200) {
    throw new SalesAnalysisError('INVALID_ARGUMENT');
  }
  return { ...query, dimension: input.dimension as Dimension, sortBy, limit };
}
