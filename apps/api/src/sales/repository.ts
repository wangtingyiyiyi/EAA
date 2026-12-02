import { Prisma, type PrismaClient } from '@prisma/client';
import type { DimensionQuery, DimensionRow, SalesQuery } from '@eaa/shared';
import {
  contributionToNetChange, formatMoney, percentageChange, type RawSalesMetrics,
} from './decimal.js';
import { SalesAnalysisError } from './errors.js';

const Decimal = Prisma.Decimal.clone({ precision: 80, rounding: Prisma.Decimal.ROUND_HALF_UP });
const DEFAULT_STATEMENT_TIMEOUT_MS = 5000;
const MAX_WAIT_MS = 2000;

export type RepositoryMetricsData = {
  current: RawSalesMetrics;
  baseline: RawSalesMetrics | null;
};

export type RepositoryDimensionData = {
  totals: { currentAmount: string; baselineAmount: string | null; netChangeAmount: string | null };
  rows: DimensionRow[];
  remainder: {
    entityCount: string; currentAmount: string;
    baselineAmount: string | null; changeAmount: string | null;
  };
  reconciliation: {
    currentMatched: true; baselineMatched: true | null; changeMatched: true | null;
  };
  truncated: boolean;
};

export interface SalesRepository {
  getMetrics(query: SalesQuery): Promise<RepositoryMetricsData>;
  getDimension(query: DimensionQuery): Promise<RepositoryDimensionData>;
}

export interface SalesQueryExecutor {
  $queryRaw<T = unknown>(query: Prisma.Sql): Promise<T>;
  $executeRaw(query: Prisma.Sql): Promise<number>;
}

export type SalesRepositoryOptions = { statementTimeoutMs?: number };

type WindowKey = 'current' | 'baseline';
type Totals = { amount: Prisma.Decimal; count: bigint };
type Entity = {
  id: bigint; code: string | null; name: string;
  current: Prisma.Decimal; baseline: Prisma.Decimal;
};

function statementTimeout(options: SalesRepositoryOptions): number {
  const value = options.statementTimeoutMs ?? DEFAULT_STATEMENT_TIMEOUT_MS;
  if (!Number.isInteger(value) || value < 1000 || value > 30000) {
    throw new SalesAnalysisError('INVALID_ARGUMENT');
  }
  return value;
}

function windows(query: SalesQuery): Prisma.Sql {
  const current = Prisma.sql`SELECT 'current'::text AS window_key,
    ${query.currentPeriod.start}::timestamptz AS starts_at,
    ${query.currentPeriod.endExclusive}::timestamptz AS ends_at`;
  if (!query.baselinePeriod) return current;
  return Prisma.sql`${current} UNION ALL SELECT 'baseline'::text,
    ${query.baselinePeriod.start}::timestamptz,
    ${query.baselinePeriod.endExclusive}::timestamptz`;
}

function orderScope(query: SalesQuery, alias = 'o'): Prisma.Sql {
  if (!query.scope.regionId) return Prisma.empty;
  const regionId = BigInt(query.scope.regionId);
  return alias === 'r'
    ? Prisma.sql`WHERE r.id = ${regionId}`
    : Prisma.sql`AND o.region_id = ${regionId}`;
}

function orderIntegritySql(query: SalesQuery): Prisma.Sql {
  return Prisma.sql`WITH windows(window_key,starts_at,ends_at) AS (${windows(query)})
    SELECT w.window_key, o.id AS order_id, o.paid_amount,
      count(i.id)::bigint AS item_count,
      coalesce(sum(i.line_amount),0::numeric) AS item_total
    FROM windows w
    JOIN sales_orders o ON o.status = 'PAID'
      AND o.paid_at >= w.starts_at AND o.paid_at < w.ends_at
      ${orderScope(query)}
    LEFT JOIN sales_order_items i ON i.order_id = o.id
    GROUP BY w.window_key,o.id,o.paid_amount
    ORDER BY w.window_key,o.id`;
}

function dimensionSql(query: DimensionQuery): Prisma.Sql {
  const windowCte = Prisma.sql`WITH windows(window_key,starts_at,ends_at) AS (${windows(query)})`;
  if (query.dimension === 'region') {
    return Prisma.sql`${windowCte}
      SELECT w.window_key,r.id AS entity_id,r.code AS entity_code,r.name AS entity_name,
        coalesce(sum(o.paid_amount),0::numeric) AS amount
      FROM regions r CROSS JOIN windows w
      LEFT JOIN sales_orders o ON o.region_id=r.id AND o.status='PAID'
        AND o.paid_at >= w.starts_at AND o.paid_at < w.ends_at
      ${orderScope(query, 'r')}
      GROUP BY w.window_key,r.id,r.code,r.name
      ORDER BY w.window_key,r.id`;
  }
  if (query.dimension === 'customer') {
    return Prisma.sql`${windowCte}
      SELECT w.window_key,c.id AS entity_id,c.code AS entity_code,c.name AS entity_name,
        sum(o.paid_amount) AS amount
      FROM windows w
      JOIN sales_orders o ON o.status='PAID'
        AND o.paid_at >= w.starts_at AND o.paid_at < w.ends_at
        ${orderScope(query)}
      JOIN customers c ON c.id=o.customer_id
      GROUP BY w.window_key,c.id,c.code,c.name
      ORDER BY w.window_key,c.id`;
  }
  return Prisma.sql`${windowCte}
    SELECT w.window_key,p.id AS entity_id,p.code AS entity_code,p.name AS entity_name,
      sum(i.line_amount) AS amount
    FROM windows w
    JOIN sales_orders o ON o.status='PAID'
      AND o.paid_at >= w.starts_at AND o.paid_at < w.ends_at
      ${orderScope(query)}
    JOIN sales_order_items i ON i.order_id=o.id
    JOIN products p ON p.id=i.product_id
    GROUP BY w.window_key,p.id,p.code,p.name
    ORDER BY w.window_key,p.id`;
}

function field(row: Record<string, unknown>, camel: string, snake: string): unknown {
  return Object.hasOwn(row, camel) ? row[camel] : row[snake];
}

function windowKey(value: unknown): WindowKey {
  if (value !== 'current' && value !== 'baseline') throw new SalesAnalysisError('RECONCILIATION_FAILED');
  return value;
}

function positiveId(value: unknown): bigint {
  if (typeof value === 'bigint' && value > 0n) return value;
  if (typeof value === 'string' && /^[1-9]\d*$/.test(value)) return BigInt(value);
  throw new SalesAnalysisError('RECONCILIATION_FAILED');
}

function exactCount(value: unknown): bigint {
  if (typeof value === 'bigint' && value >= 0n) return value;
  if (typeof value === 'string' && /^(0|[1-9]\d*)$/.test(value)) return BigInt(value);
  throw new SalesAnalysisError('RECONCILIATION_FAILED');
}

function exactAmount(value: unknown): Prisma.Decimal {
  if (typeof value !== 'string' && !Prisma.Decimal.isDecimal(value)) {
    throw new SalesAnalysisError('RECONCILIATION_FAILED');
  }
  try {
    const result = new Decimal(value as string | Prisma.Decimal);
    if (!result.isFinite() || result.isNegative()) throw new Error();
    return result;
  } catch {
    throw new SalesAnalysisError('RECONCILIATION_FAILED');
  }
}

function emptyTotals(): Record<WindowKey, Totals> {
  return {
    current: { amount: new Decimal(0), count: 0n },
    baseline: { amount: new Decimal(0), count: 0n },
  };
}

async function readOrderTotals(executor: SalesQueryExecutor, query: SalesQuery): Promise<Record<WindowKey, Totals>> {
  const rows = await executor.$queryRaw<Record<string, unknown>[]>(orderIntegritySql(query));
  const totals = emptyTotals();
  const seen = new Set<string>();
  for (const row of rows) {
    const window = windowKey(field(row, 'windowKey', 'window_key'));
    if (window === 'baseline' && !query.baselinePeriod) throw new SalesAnalysisError('RECONCILIATION_FAILED');
    const orderId = positiveId(field(row, 'orderId', 'order_id'));
    const identity = `${window}:${orderId}`;
    if (seen.has(identity)) throw new SalesAnalysisError('RECONCILIATION_FAILED');
    seen.add(identity);
    const paid = exactAmount(field(row, 'paidAmount', 'paid_amount'));
    const itemCount = exactCount(field(row, 'itemCount', 'item_count'));
    const itemTotal = exactAmount(field(row, 'itemTotal', 'item_total'));
    if (itemCount === 0n || !paid.eq(itemTotal)) throw new SalesAnalysisError('RECONCILIATION_FAILED');
    totals[window].amount = totals[window].amount.plus(paid);
    totals[window].count++;
  }
  return totals;
}

function rawMetrics(totals: Totals): RawSalesMetrics {
  return { salesAmount: formatMoney(totals.amount), orderCount: totals.count.toString() };
}

async function readMetrics(executor: SalesQueryExecutor, query: SalesQuery): Promise<RepositoryMetricsData> {
  const totals = await readOrderTotals(executor, query);
  return {
    current: rawMetrics(totals.current),
    baseline: query.baselinePeriod ? rawMetrics(totals.baseline) : null,
  };
}

async function readDimension(executor: SalesQueryExecutor, query: DimensionQuery): Promise<RepositoryDimensionData> {
  const headers = await readOrderTotals(executor, query);
  const rawRows = await executor.$queryRaw<Record<string, unknown>[]>(dimensionSql(query));
  const entities = new Map<string, Entity>();
  const seen = new Set<string>();
  for (const row of rawRows) {
    const window = windowKey(field(row, 'windowKey', 'window_key'));
    if (window === 'baseline' && !query.baselinePeriod) throw new SalesAnalysisError('RECONCILIATION_FAILED');
    const entityId = positiveId(field(row, 'entityId', 'entity_id'));
    const identity = `${window}:${entityId}`;
    if (seen.has(identity)) throw new SalesAnalysisError('RECONCILIATION_FAILED');
    seen.add(identity);
    const codeValue = field(row, 'entityCode', 'entity_code');
    const nameValue = field(row, 'entityName', 'entity_name');
    if ((codeValue !== null && typeof codeValue !== 'string') || typeof nameValue !== 'string') {
      throw new SalesAnalysisError('RECONCILIATION_FAILED');
    }
    const entity = entities.get(entityId.toString()) ?? {
      id: entityId, code: codeValue, name: nameValue,
      current: new Decimal(0), baseline: new Decimal(0),
    };
    if (entity.code !== codeValue || entity.name !== nameValue) throw new SalesAnalysisError('RECONCILIATION_FAILED');
    entity[window] = exactAmount(row.amount);
    entities.set(entityId.toString(), entity);
  }

  const all = [...entities.values()];
  const dimensionCurrent = all.reduce((sum, entity) => sum.plus(entity.current), new Decimal(0));
  const dimensionBaseline = all.reduce((sum, entity) => sum.plus(entity.baseline), new Decimal(0));
  if (!dimensionCurrent.eq(headers.current.amount)
    || (query.baselinePeriod && !dimensionBaseline.eq(headers.baseline.amount))) {
    throw new SalesAnalysisError('RECONCILIATION_FAILED');
  }

  const rankOrder = [...all].sort((left, right) => {
    const compared = right.current.comparedTo(left.current);
    return compared || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0);
  });
  const ranks = new Map<string, string>();
  let denseRank = 0n;
  let previous: Prisma.Decimal | null = null;
  for (const entity of rankOrder) {
    if (previous === null || !entity.current.eq(previous)) denseRank++;
    ranks.set(entity.id.toString(), denseRank.toString());
    previous = entity.current;
  }

  const metric = (entity: Entity) => query.sortBy.startsWith('change_')
    ? entity.current.minus(entity.baseline) : entity.current;
  const direction = query.sortBy.endsWith('_asc') ? 1 : -1;
  const sorted = [...all].sort((left, right) => {
    const compared = metric(left).comparedTo(metric(right));
    if (compared !== 0) return compared * direction;
    return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
  });
  let selected = sorted.slice(0, query.limit);
  if (query.dimension === 'region' && selected.length > 0 && selected.length < sorted.length) {
    const boundary = metric(selected[selected.length - 1]!);
    selected = sorted.filter((entity, index) => index < query.limit || metric(entity).eq(boundary));
  }

  const netChange = query.baselinePeriod ? headers.current.amount.minus(headers.baseline.amount) : null;
  const rows: DimensionRow[] = selected.map(entity => {
    const change = query.baselinePeriod ? entity.current.minus(entity.baseline) : null;
    return {
      entityId: entity.id.toString(), entityCode: entity.code, entityName: entity.name,
      currentAmount: formatMoney(entity.current),
      baselineAmount: query.baselinePeriod ? formatMoney(entity.baseline) : null,
      changeAmount: change === null ? null : formatMoney(change),
      changeRatePercent: change === null ? null : percentageChange(entity.current, entity.baseline).value,
      contributionToNetChangePercent: change === null || netChange === null
        ? null : contributionToNetChange(change, netChange).value,
      rank: query.dimension === 'region' ? ranks.get(entity.id.toString())! : null,
    };
  });
  const selectedCurrent = selected.reduce((sum, entity) => sum.plus(entity.current), new Decimal(0));
  const selectedBaseline = selected.reduce((sum, entity) => sum.plus(entity.baseline), new Decimal(0));
  const remainderCurrent = headers.current.amount.minus(selectedCurrent);
  const remainderBaseline = headers.baseline.amount.minus(selectedBaseline);
  const remainderChange = query.baselinePeriod
    ? headers.current.amount.minus(headers.baseline.amount)
      .minus(selectedCurrent.minus(selectedBaseline))
    : null;
  return {
    totals: {
      currentAmount: formatMoney(headers.current.amount),
      baselineAmount: query.baselinePeriod ? formatMoney(headers.baseline.amount) : null,
      netChangeAmount: netChange === null ? null : formatMoney(netChange),
    },
    rows,
    remainder: {
      entityCount: BigInt(all.length - selected.length).toString(),
      currentAmount: formatMoney(remainderCurrent),
      baselineAmount: query.baselinePeriod ? formatMoney(remainderBaseline) : null,
      changeAmount: remainderChange === null ? null : formatMoney(remainderChange),
    },
    reconciliation: {
      currentMatched: true,
      baselineMatched: query.baselinePeriod ? true : null,
      changeMatched: query.baselinePeriod ? true : null,
    },
    truncated: selected.length < all.length,
  };
}

function databaseFailure(error: unknown): SalesAnalysisError {
  if (error instanceof SalesAnalysisError) return error;
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    const meta = error.meta as Record<string, unknown> | undefined;
    if (error.code === 'P2010' && meta?.code === '57014'
      && typeof meta.message === 'string' && meta.message.includes('statement timeout')) {
      return new SalesAnalysisError('QUERY_TIMEOUT');
    }
    if (error.code === 'P2028' && typeof meta?.error === 'string'
      && (meta.error.startsWith('Transaction already closed: A query cannot be executed on an expired transaction')
        || meta.error.startsWith('Transaction already closed: A commit cannot be executed on an expired transaction'))) {
      return new SalesAnalysisError('QUERY_TIMEOUT');
    }
  }
  return new SalesAnalysisError('DATA_SOURCE_UNAVAILABLE');
}

async function verifiedBound(executor: SalesQueryExecutor, timeoutMs: number): Promise<void> {
  await executor.$queryRaw(Prisma.sql`SELECT set_config('statement_timeout',${`${timeoutMs}ms`},true)`);
  const [settings] = await executor.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
    SELECT current_setting('transaction_isolation') AS isolation,
      current_setting('transaction_read_only') AS "readOnly"`);
  if (settings?.isolation !== 'repeatable read' || settings.readOnly !== 'on') {
    throw new SalesAnalysisError('DATA_SOURCE_UNAVAILABLE');
  }
}

function boundRepository(executor: SalesQueryExecutor, before: () => Promise<void>): SalesRepository {
  return {
    async getMetrics(query) {
      try { await before(); return await readMetrics(executor, query); }
      catch (error) { throw databaseFailure(error); }
    },
    async getDimension(query) {
      try { await before(); return await readDimension(executor, query); }
      catch (error) { throw databaseFailure(error); }
    },
  };
}

/** Trusted adapter for tests that already own a RepeatableRead transaction switched to READ ONLY. */
export function createBoundSalesRepository(
  executor: SalesQueryExecutor,
  options: SalesRepositoryOptions = {},
): SalesRepository {
  const timeoutMs = statementTimeout(options);
  return boundRepository(executor, () => verifiedBound(executor, timeoutMs));
}

export function createSalesRepository(
  client: PrismaClient,
  options: SalesRepositoryOptions = {},
): SalesRepository & { findEastChinaRegionId(): Promise<string> } {
  const timeoutMs = statementTimeout(options);
  const run = async <T>(work: (executor: SalesQueryExecutor) => Promise<T>): Promise<T> => {
    try {
      return await client.$transaction(async transaction => {
        const executor = transaction as unknown as SalesQueryExecutor;
        await executor.$executeRaw(Prisma.sql`SET TRANSACTION READ ONLY`);
        await verifiedBound(executor, timeoutMs);
        return work(executor);
      }, {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        maxWait: MAX_WAIT_MS,
        timeout: timeoutMs + 5000,
      });
    } catch (error) {
      throw databaseFailure(error);
    }
  };
  return {
    getMetrics: query => run(executor => readMetrics(executor, query)),
    getDimension: query => run(executor => readDimension(executor, query)),
    findEastChinaRegionId: () => run(async executor => {
      const [region] = await executor.$queryRaw<{ id: bigint }[]>(Prisma.sql`
        SELECT id FROM regions WHERE code = ${'EC'} AND name = ${'华东'}`);
      if (!region) throw new SalesAnalysisError('DATA_SOURCE_UNAVAILABLE');
      return positiveId(region.id).toString();
    }),
  };
}
