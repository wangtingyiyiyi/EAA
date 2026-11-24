import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Prisma } from '@prisma/client';
import { SalesAnalysisError } from '../../src/sales/errors.js';
import {
  createBoundSalesRepository, createSalesRepository,
  type SalesQueryExecutor,
} from '../../src/sales/repository.js';

const current = { start: '2026-11-01T00:00:00+08:00', endExclusive: '2026-11-15T20:00:00+08:00' };
const baseline = { start: '2026-10-01T00:00:00+08:00', endExclusive: '2026-10-15T20:00:00+08:00' };

type DatabaseEntryModule = {
  verifyTestDatabase: (
    env: Record<string, string | undefined>,
    createClient?: (url: string) => {
      $queryRaw<T>(sql: Prisma.Sql): Promise<T>;
      $disconnect(): Promise<void>;
    },
  ) => Promise<void>;
  runDatabaseTests: (
    env: Record<string, string | undefined>,
    dependencies?: {
      verify?: (env: Record<string, string | undefined>) => Promise<void>;
      spawn?: (command: string, args: string[], options: unknown) => {
        status: number | null; error?: Error;
      };
    },
  ) => Promise<number>;
};

type ResultFactory = (sql: Prisma.Sql) => unknown[];

function fakeTx(results: ResultFactory) {
  const queries: Prisma.Sql[] = [];
  const executions: Prisma.Sql[] = [];
  const tx: SalesQueryExecutor = {
    async $queryRaw<T>(sql: Prisma.Sql) {
      queries.push(sql);
      if (sql.text.includes('current_setting')) {
        return [{ isolation: 'repeatable read', readOnly: 'on' }] as T;
      }
      if (sql.text.includes('set_config')) return [{ set_config: '5000ms' }] as T;
      return results(sql) as T;
    },
    async $executeRaw(sql: Prisma.Sql) { executions.push(sql); return 0; },
  };
  return { tx, queries, executions };
}

test('QA-01/03: database gate failure starts no fixture process; success runs files serially and stops on failure', async () => {
  // @ts-expect-error The repository intentionally has no declarations for this executable .mjs entry.
  const entry = await import('../../../../scripts/database.mjs') as DatabaseEntryModule;
  const env = {
    DATABASE_URL: 'postgresql://app@127.0.0.1:55432/enterprise_analytics?schema=public',
    TEST_DATABASE_URL: 'postgresql://test@127.0.0.1:55432/enterprise_analytics_test?schema=public',
  };
  const migrations = [
    { migrationName: '20261112020000_m12_initial', finished: true, notRolledBack: true },
    { migrationName: '20261117030000_m13_product_dimensions', finished: true, notRolledBack: true },
  ];
  const privileges = [{ allowed: true }];
  const validIdentity = {
    database: 'enterprise_analytics_test', role: 'eaa', address: '127.0.0.1/32',
    port: 55432, schema: 'public', superuser: false,
  };
  const gateFailures = [
    {
      identity: { ...validIdentity, database: 'wrong_test' }, migrations, privileges,
      expectedQueries: 1, expectedError: /database identity/,
    },
    {
      identity: { ...validIdentity, superuser: true }, migrations, privileges,
      expectedQueries: 1, expectedError: /database identity/,
    },
    {
      identity: validIdentity, migrations: migrations.slice(0, 1), privileges,
      expectedQueries: 2, expectedError: /migration history/,
    },
    {
      identity: validIdentity, migrations, privileges: [{ allowed: false }],
      expectedQueries: 3, expectedError: /lacks required limited fixture permissions/,
    },
  ];
  for (const scenario of gateFailures) {
    let query = 0;
    let disconnects = 0;
    const createClient = () => ({
      async $queryRaw<T>() {
        return [[scenario.identity], scenario.migrations, scenario.privileges][query++] as T;
      },
      async $disconnect() { disconnects++; },
    });
    let fixtureProcesses = 0;
    await assert.rejects(entry.runDatabaseTests(env, {
      verify: value => entry.verifyTestDatabase(value, createClient),
      spawn: () => { fixtureProcesses++; return { status: 0 }; },
    }), scenario.expectedError);
    assert.equal(query, scenario.expectedQueries);
    assert.equal(disconnects, 1);
    assert.equal(fixtureProcesses, 0);
  }

  let isolatedTargetProcesses = 0;
  await assert.rejects(entry.runDatabaseTests({
    ...env,
    DATABASE_URL: env.TEST_DATABASE_URL,
  }, {
    spawn: () => { isolatedTargetProcesses++; return { status: 0 }; },
  }));
  assert.equal(isolatedTargetProcesses, 0);

  const calls: string[][] = [];
  const failed = await entry.runDatabaseTests(env, {
    verify: async () => {},
    spawn: (_command, args) => { calls.push(args); return { status: calls.length === 1 ? 7 : 0 }; },
  });
  assert.equal(failed, 7);
  assert.equal(calls.length, 1);
  assert.ok(calls[0]?.includes('--test-concurrency=1'));
  assert.ok(calls[0]?.includes('database-tests/constraints.test.ts'));

  let successQueries = 0;
  let successDisconnects = 0;
  const createSuccessfulClient = () => ({
    async $queryRaw<T>() {
      return [[validIdentity], migrations, privileges][successQueries++] as T;
    },
    async $disconnect() { successDisconnects++; },
  });
  calls.length = 0;
  const passed = await entry.runDatabaseTests(env, {
    verify: value => entry.verifyTestDatabase(value, createSuccessfulClient),
    spawn: (_command, args) => { calls.push(args); return { status: 0 }; },
  });
  assert.equal(passed, 0);
  assert.equal(successQueries, 3);
  assert.equal(successDisconnects, 1);
  assert.equal(calls.length, 2);
  assert.ok(calls[0]?.includes('database-tests/constraints.test.ts'));
  assert.ok(calls[1]?.includes('database-tests/sales-tools.test.ts'));
});

const orderRows = [
  { windowKey: 'current', orderId: 1n, paidAmount: '100.00', itemCount: 2n, itemTotal: '100.00' },
  { windowKey: 'current', orderId: 2n, paidAmount: '50.00', itemCount: 1n, itemTotal: '50.00' },
  { windowKey: 'baseline', orderId: 3n, paidAmount: '90.00', itemCount: 1n, itemTotal: '90.00' },
  { windowKey: 'baseline', orderId: 4n, paidAmount: '30.00', itemCount: 1n, itemTotal: '30.00' },
];

test('AT-02/03/05/12: fixed bound queries preserve parameters and exact metrics in one transaction', async () => {
  const { tx, queries } = fakeTx(sql => sql.text.includes('item_count') ? orderRows : []);
  const repository = createBoundSalesRepository(tx);
  const result = await repository.getMetrics({ scope: { regionId: '9007199254740993' }, currentPeriod: current, baselinePeriod: baseline });
  assert.deepEqual(result, {
    current: { salesAmount: '150.00', orderCount: '2' },
    baseline: { salesAmount: '120.00', orderCount: '2' },
  });
  const business = queries.find(sql => sql.text.includes('item_count'))!;
  assert.ok(business);
  assert.doesNotMatch(business.text, /9007199254740993|2026-11-01/);
  assert.ok(business.values.includes(9007199254740993n));
  assert.ok(business.values.includes(current.start));
  assert.match(business.text, /status = 'PAID'/);
  assert.doesNotMatch(business.text, /unsafe|LIMIT/);
});

test('AT-02/21: Repository contains no unsafe raw or dynamic model-controlled SQL structure', () => {
  const source = readFileSync(new URL('../../src/sales/repository.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /\$queryRawUnsafe|\$executeRawUnsafe|Prisma\.raw|execute_sql|run_query/);
  assert.doesNotMatch(source, /process\.env|scripts\/seed/);
});

test('AT-06/10/24: region rank is current DESC while change display expands the boundary tie', async () => {
  const dimensionRows = [
    { windowKey: 'current', entityId: 1n, entityCode: 'A', entityName: 'A', amount: '100.00' },
    { windowKey: 'baseline', entityId: 1n, entityCode: 'A', entityName: 'A', amount: '90.00' },
    { windowKey: 'current', entityId: 2n, entityCode: 'B', entityName: 'B', amount: '100.00' },
    { windowKey: 'baseline', entityId: 2n, entityCode: 'B', entityName: 'B', amount: '80.00' },
    { windowKey: 'current', entityId: 3n, entityCode: 'C', entityName: 'C', amount: '50.00' },
    { windowKey: 'baseline', entityId: 3n, entityCode: 'C', entityName: 'C', amount: '40.00' },
    { windowKey: 'current', entityId: 4n, entityCode: 'D', entityName: 'D', amount: '0.00' },
    { windowKey: 'baseline', entityId: 4n, entityCode: 'D', entityName: 'D', amount: '0.00' },
  ];
  const rows = [
    ...orderRows,
    { windowKey: 'current', orderId: 5n, paidAmount: '100.00', itemCount: 1n, itemTotal: '100.00' },
    { windowKey: 'baseline', orderId: 6n, paidAmount: '80.00', itemCount: 1n, itemTotal: '80.00' },
    { windowKey: 'baseline', orderId: 7n, paidAmount: '10.00', itemCount: 1n, itemTotal: '10.00' },
  ];
  const { tx } = fakeTx(sql => sql.text.includes('item_count') ? rows : dimensionRows);
  const result = await createBoundSalesRepository(tx).getDimension({
    scope: {}, currentPeriod: current, baselinePeriod: baseline,
    dimension: 'region', sortBy: 'change_desc', limit: 2,
  });
  assert.deepEqual(result.rows.map(row => [row.entityCode, row.rank, row.changeAmount]), [
    ['B', '1', '20.00'], ['A', '1', '10.00'], ['C', '2', '10.00'],
  ]);
  assert.deepEqual(result.totals, {
    currentAmount: '250.00', baselineAmount: '210.00', netChangeAmount: '40.00',
  });
  assert.deepEqual(result.remainder, {
    entityCount: '1', currentAmount: '0.00', baselineAmount: '0.00', changeAmount: '0.00',
  });
  assert.equal(result.truncated, true);
  assert.deepEqual(result.reconciliation, {
    currentMatched: true, baselineMatched: true, changeMatched: true,
  });

  const ascending = await createBoundSalesRepository(tx).getDimension({
    scope: {}, currentPeriod: current, baselinePeriod: baseline,
    dimension: 'region', sortBy: 'sales_amount_asc', limit: 3,
  });
  assert.deepEqual(ascending.rows.map(row => [row.entityCode, row.rank]), [
    ['D', '3'], ['C', '2'], ['A', '1'], ['B', '1'],
  ]);
  assert.equal(ascending.truncated, false);

  const changeAscending = await createBoundSalesRepository(tx).getDimension({
    scope: {}, currentPeriod: current, baselinePeriod: baseline,
    dimension: 'region', sortBy: 'change_asc', limit: 2,
  });
  assert.deepEqual(changeAscending.rows.map(row => [row.entityCode, row.rank]), [
    ['D', '3'], ['A', '1'], ['C', '2'],
  ]);
});

test('AT-05: aggregation can exceed one NUMERIC(12,2) row without losing precision', async () => {
  const rows = [
    { windowKey: 'current', orderId: 1n, paidAmount: '9999999999.99', itemCount: 1n, itemTotal: '9999999999.99' },
    { windowKey: 'current', orderId: 2n, paidAmount: '9999999999.99', itemCount: 1n, itemTotal: '9999999999.99' },
  ];
  const { tx } = fakeTx(sql => sql.text.includes('item_count') ? rows : []);
  const result = await createBoundSalesRepository(tx).getMetrics({ scope: {}, currentPeriod: current });
  assert.deepEqual(result.current, { salesAmount: '19999999999.98', orderCount: '2' });
});

test('AT-09: empty items, per-order mismatch and cross-order cancellation all fail reconciliation', async () => {
  for (const rows of [
    [{ windowKey: 'current', orderId: 1n, paidAmount: '0.00', itemCount: 0n, itemTotal: '0.00' }],
    [{ windowKey: 'current', orderId: 1n, paidAmount: '10.00', itemCount: 1n, itemTotal: '9.00' }],
    [
      { windowKey: 'current', orderId: 1n, paidAmount: '10.00', itemCount: 1n, itemTotal: '9.00' },
      { windowKey: 'current', orderId: 2n, paidAmount: '10.00', itemCount: 1n, itemTotal: '11.00' },
    ],
  ]) {
    const { tx } = fakeTx(sql => sql.text.includes('item_count') ? rows : []);
    await assert.rejects(
      createBoundSalesRepository(tx).getMetrics({ scope: {}, currentPeriod: current }),
      (error: unknown) => error instanceof SalesAnalysisError && error.code === 'RECONCILIATION_FAILED',
    );
  }
});

test('AT-07/08/24: one-sided entities zero-fill and an all-zero region tie returns the full boundary', async () => {
  const oneSidedOrders = [
    { windowKey: 'current', orderId: 1n, paidAmount: '5.00', itemCount: 1n, itemTotal: '5.00' },
    { windowKey: 'baseline', orderId: 2n, paidAmount: '3.00', itemCount: 1n, itemTotal: '3.00' },
  ];
  const oneSidedProducts = [
    { windowKey: 'current', entityId: 10n, entityCode: 'CURRENT', entityName: 'Current', amount: '5.00' },
    { windowKey: 'baseline', entityId: 20n, entityCode: 'BASELINE', entityName: 'Baseline', amount: '3.00' },
  ];
  const oneSided = fakeTx(sql => sql.text.includes('item_count') ? oneSidedOrders : oneSidedProducts);
  const product = await createBoundSalesRepository(oneSided.tx).getDimension({
    scope: {}, currentPeriod: current, baselinePeriod: baseline,
    dimension: 'product', sortBy: 'change_desc', limit: 20,
  });
  assert.deepEqual(product.rows.map(row => [
    row.entityCode, row.currentAmount, row.baselineAmount, row.changeAmount, row.rank,
  ]), [
    ['CURRENT', '5.00', '0.00', '5.00', null],
    ['BASELINE', '0.00', '3.00', '-3.00', null],
  ]);

  const zeroRegions = [
    { windowKey: 'current', entityId: 1n, entityCode: 'A', entityName: 'A', amount: '0.00' },
    { windowKey: 'current', entityId: 2n, entityCode: 'B', entityName: 'B', amount: '0.00' },
  ];
  const zero = fakeTx(sql => sql.text.includes('item_count') ? [] : zeroRegions);
  const region = await createBoundSalesRepository(zero.tx).getDimension({
    scope: {}, currentPeriod: current,
    dimension: 'region', sortBy: 'sales_amount_desc', limit: 1,
  });
  assert.equal(region.rows.length, 2);
  assert.deepEqual(region.rows.map(row => row.rank), ['1', '1']);
  assert.equal(region.truncated, false);
  assert.equal(region.remainder.entityCount, '0');
});

test('AT-22: timeout policy bounds and production transaction options are explicit', async () => {
  for (const value of [999, 30001, 1.5, Number.NaN]) {
    assert.throws(() => createSalesRepository({} as never, { statementTimeoutMs: value }));
  }
  let options: unknown;
  const fakeClient = {
    async $transaction(callback: (tx: SalesQueryExecutor) => Promise<unknown>, received: unknown) {
      options = received;
      const { tx } = fakeTx(sql => sql.text.includes('item_count') ? [] : []);
      return callback(tx);
    },
  };
  const result = await createSalesRepository(fakeClient as never, { statementTimeoutMs: 1000 })
    .getMetrics({ scope: {}, currentPeriod: current });
  assert.deepEqual(result.current, { salesAmount: '0.00', orderCount: '0' });
  assert.deepEqual(options, { isolationLevel: 'RepeatableRead', maxWait: 2000, timeout: 6000 });
});

test('AT-13: unknown connection/query failures use the safe generic data-source error', async () => {
  const { tx } = fakeTx(sql => {
    if (sql.text.includes('item_count')) throw new Error('postgresql://user:secret@host/db SELECT private');
    return [];
  });
  await assert.rejects(
    createBoundSalesRepository(tx).getMetrics({ scope: {}, currentPeriod: current }),
    error => error instanceof SalesAnalysisError
      && error.code === 'DATA_SOURCE_UNAVAILABLE'
      && !/secret|SELECT|postgresql/.test(error.message),
  );
});

test('QA-02: only confirmed query/commit expired P2028 errors map to QUERY_TIMEOUT', async () => {
  const failure = (code: string, meta: Record<string, unknown>) =>
    new Prisma.PrismaClientKnownRequestError('safe test failure', {
      code, clientVersion: Prisma.prismaVersion.client, meta,
    });
  const expired = (operation: 'query' | 'commit') => failure('P2028', {
    error: `Transaction already closed: A ${operation} cannot be executed on an expired transaction.`,
  });
  for (const error of [expired('query'), expired('commit')]) {
    const client = { async $transaction() { throw error; } };
    await assert.rejects(
      createSalesRepository(client as never).getMetrics({ scope: {}, currentPeriod: current }),
      caught => caught instanceof SalesAnalysisError && caught.code === 'QUERY_TIMEOUT',
    );
  }
  for (const error of [
    failure('P2028', { error: 'Transaction failed for another reason containing timeout text' }),
    failure('P2024', { timeout: 5 }),
    failure('P2010', { code: '57014', message: 'canceling statement due to user request' }),
  ]) {
    const client = { async $transaction() { throw error; } };
    await assert.rejects(
      createSalesRepository(client as never).getMetrics({ scope: {}, currentPeriod: current }),
      caught => caught instanceof SalesAnalysisError && caught.code === 'DATA_SOURCE_UNAVAILABLE',
    );
  }
});
