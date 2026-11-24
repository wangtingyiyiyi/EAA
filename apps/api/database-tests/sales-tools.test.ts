import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { Prisma } from '@prisma/client';
import { createDatabaseClient } from '../src/database.js';
import { createBoundSalesRepository, createSalesRepository, type SalesQueryExecutor } from '../src/sales/repository.js';
import { createSalesTools } from '../src/sales/tools.js';
import { SalesAnalysisError } from '../src/sales/errors.js';
import { DEMO_AS_OF, DEMO_COVERAGE } from '../src/sales/periods.js';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('Use pnpm db:test with the authorized test database');
const parsed = new URL(url);
if (parsed.hostname !== '127.0.0.1' || parsed.port !== '55432'
  || decodeURIComponent(parsed.pathname) !== '/enterprise_analytics_test'
  || (parsed.searchParams.get('schema') ?? 'public') !== 'public') {
  throw new Error('Refusing a database outside the authorized M1.4-02 test target');
}

const db = createDatabaseClient(url);
const currentPeriod = { start: '2026-11-01T00:00:00+08:00', endExclusive: DEMO_AS_OF };
const baselinePeriod = { start: '2026-10-01T00:00:00+08:00', endExclusive: '2026-10-15T20:00:00+08:00' };
const rollback = new Error('ROLLBACK_M14_SALES_FIXTURES');

async function assertNoMarker(prefix: string) {
  const [counts] = await db.$queryRaw<Array<Record<string, bigint>>>(Prisma.sql`
    SELECT
      (SELECT count(*) FROM regions WHERE code LIKE ${`${prefix}%`}) AS regions,
      (SELECT count(*) FROM customers WHERE code LIKE ${`${prefix}%`}) AS customers,
      (SELECT count(*) FROM products WHERE code LIKE ${`${prefix}%`}) AS products,
      (SELECT count(*) FROM sales_orders WHERE order_no LIKE ${`${prefix}%`}) AS orders`);
  assert.ok(counts);
  assert.deepEqual(Object.values(counts), [0n, 0n, 0n, 0n]);
}

async function rollbackScenario(
  prefix: string,
  work: (tx: Prisma.TransactionClient) => Promise<void>,
) {
  await assert.rejects(
    db.$transaction(async tx => {
      await work(tx);
      throw rollback;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, maxWait: 2000, timeout: 30000 }),
    error => error === rollback,
  );
  await assertNoMarker(prefix);
}

test('AT-14: connected target identity, migrations and role match the authorized test database', async () => {
  const [identity] = await db.$queryRaw<Array<{
    database: string; role: string; address: string; port: number; schema: string; superuser: boolean;
  }>>(Prisma.sql`SELECT current_database() AS database,current_user AS role,
    inet_server_addr()::text AS address,inet_server_port() AS port,current_schema() AS schema,
    (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) AS superuser`);
  assert.deepEqual(identity, {
    database: 'enterprise_analytics_test', role: 'eaa', address: '127.0.0.1/32',
    port: 55432, schema: 'public', superuser: false,
  });
  const migrations = await db.$queryRaw<Array<{
    migrationName: string; finished: boolean; notRolledBack: boolean;
  }>>(Prisma.sql`SELECT migration_name AS "migrationName",finished_at IS NOT NULL AS finished,
    rolled_back_at IS NULL AS "notRolledBack" FROM _prisma_migrations ORDER BY started_at`);
  assert.deepEqual(migrations, [
    { migrationName: '20261112020000_m12_initial', finished: true, notRolledBack: true },
    { migrationName: '20261117030000_m13_product_dimensions', finished: true, notRolledBack: true },
  ]);
  const [state] = await db.$queryRaw<Array<Record<string, bigint | boolean>>>(Prisma.sql`SELECT
    (SELECT count(*) FROM regions) AS regions,
    (SELECT count(*) FROM customers) AS customers,
    (SELECT count(*) FROM products) AS products,
    (SELECT count(*) FROM sales_orders) AS orders,
    (SELECT count(*) FROM sales_order_items) AS items,
    has_table_privilege(current_user,'public.regions','INSERT,UPDATE,DELETE') AS region_dml,
    has_table_privilege(current_user,'public.customers','INSERT,UPDATE,DELETE') AS customer_dml,
    has_table_privilege(current_user,'public.products','INSERT,UPDATE,DELETE') AS product_dml,
    has_table_privilege(current_user,'public.sales_orders','INSERT,UPDATE,DELETE') AS order_dml,
    has_table_privilege(current_user,'public.sales_order_items','INSERT,UPDATE,DELETE') AS item_dml`);
  assert.deepEqual(state, {
    regions: 0n, customers: 0n, products: 0n, orders: 0n, items: 0n,
    region_dml: true, customer_dml: true, product_dml: true, order_dml: true, item_dml: true,
  });
});

test('AT-03/06/07/08/10/12/14/25: real fixture transaction reads through tools and fully rolls back', async () => {
  const prefix = `m14-${randomUUID()}`;
  await rollbackScenario(prefix, async tx => {
    const regions = await Promise.all(['A', 'B', 'C', 'D'].map(suffix => tx.region.create({
      data: { code: `${prefix}-R${suffix}`, name: `Region ${suffix}` },
    })));
    const customers = await Promise.all(regions.map((region, index) => tx.customer.create({
      data: { code: `${prefix}-C${index}`, name: `Customer ${index}`, regionId: region.id },
    })));
    const products = await Promise.all(regions.map((_, index) => tx.product.create({
      data: {
        code: `${prefix}-P${index}`, name: `Product ${index}`,
        category: 'ELECTRONICS', brand: 'Fixture', series: 'M1.4',
      },
    })));
    let orderIndex = 0;
    async function order(
      regionIndex: number, paidAt: string | null, status: 'PAID' | 'PENDING_PAYMENT',
      paidAmount: string, lines: string[],
    ) {
      const timestamp = paidAt ?? '2026-11-05T10:00:00+08:00';
      return tx.salesOrder.create({ data: {
        orderNo: `${prefix}-O${orderIndex++}`,
        customerId: customers[regionIndex]!.id, regionId: regions[regionIndex]!.id,
        status, paidAmount, paidAt: paidAt === null ? null : new Date(paidAt),
        createdAt: new Date(new Date(timestamp).getTime() - 60_000),
        items: { create: lines.map(line => ({
          productId: products[regionIndex]!.id, quantity: 1, unitPrice: line, lineAmount: line,
        })) },
      } });
    }
    await order(0, '2026-11-01T00:00:00+08:00', 'PAID', '100.00', ['60.00', '40.00']);
    await order(1, '2026-11-05T10:00:00+08:00', 'PAID', '100.00', ['100.00']);
    await order(2, '2026-11-10T10:00:00+08:00', 'PAID', '50.00', ['50.00']);
    await order(0, '2026-11-12T10:00:00+08:00', 'PAID', '0.00', ['0.00']);
    await order(0, '2026-10-01T00:00:00+08:00', 'PAID', '90.00', ['90.00']);
    await order(1, '2026-10-05T10:00:00+08:00', 'PAID', '80.00', ['80.00']);
    await order(2, '2026-10-10T10:00:00+08:00', 'PAID', '40.00', ['40.00']);
    await order(0, DEMO_AS_OF, 'PAID', '999.00', ['999.00']);
    await order(0, null, 'PENDING_PAYMENT', '0.00', ['0.00']);

    assert.equal(await db.region.count({ where: { code: { startsWith: prefix } } }), 0,
      'a different connection must not observe uncommitted fixtures');

    await tx.$executeRaw(Prisma.sql`SET TRANSACTION READ ONLY`);
    const [settings] = await tx.$queryRaw<Array<{ isolation: string; readOnly: string }>>(Prisma.sql`
      SELECT current_setting('transaction_isolation') AS isolation,
        current_setting('transaction_read_only') AS "readOnly"`);
    assert.deepEqual(settings, { isolation: 'repeatable read', readOnly: 'on' });

    const repository = createBoundSalesRepository(tx as unknown as SalesQueryExecutor);
    const tools = createSalesTools({
      repository,
      trustedContext: {
        analysisId: `${prefix}-analysis`, analysisAsOf: DEMO_AS_OF,
        datasetVersion: 'm1.3-sales-data-v1',
        metricDefinitionVersion: 'm1.4-sales-metrics-v1',
        authorizedScope: 'all_regions', timezone: 'Asia/Shanghai',
      },
      policy: {
        calculationVersion: 'm1.4-02-sales-tools-v1',
        coverage: { status: 'known', period: DEMO_COVERAGE },
      },
    });
    const metrics = await tools.get_sales_metrics({ scope: {}, currentPeriod, baselinePeriod });
    assert.equal(metrics.status, 'ok');
    if (metrics.status === 'ok') {
      assert.deepEqual(metrics.current, { salesAmount: '250.00', orderCount: '4', averageOrderValue: '62.50' });
      assert.deepEqual(metrics.baseline, { salesAmount: '210.00', orderCount: '3', averageOrderValue: '70.00' });
      assert.equal(metrics.change?.salesAmount, '40.00');
    }
    const scoped = await tools.get_sales_metrics({
      scope: { regionId: regions[0]!.id.toString() }, currentPeriod, baselinePeriod,
    });
    assert.equal(scoped.status, 'ok');
    if (scoped.status === 'ok') {
      assert.equal(scoped.current.salesAmount, '100.00');
      assert.equal(scoped.current.orderCount, '2');
      assert.equal(scoped.baseline?.salesAmount, '90.00');
    }
    const region = await tools.analyze_sales_by_dimension({
      scope: {}, currentPeriod, baselinePeriod,
      dimension: 'region', sortBy: 'change_desc', limit: 2,
    });
    assert.equal(region.status, 'ok');
    if (region.status === 'ok') {
      assert.deepEqual(region.rows.map((row: {
        entityCode: string | null; rank: string | null; changeAmount: string | null;
      }) => [row.entityCode, row.rank, row.changeAmount]), [
        [`${prefix}-RB`, '1', '20.00'],
        [`${prefix}-RA`, '1', '10.00'],
        [`${prefix}-RC`, '2', '10.00'],
      ]);
      assert.deepEqual(region.remainder, {
        entityCount: '1', currentAmount: '0.00', baselineAmount: '0.00', changeAmount: '0.00',
      });
    }
    for (const dimension of ['customer', 'product'] as const) {
      const result = await tools.analyze_sales_by_dimension({
        scope: {}, currentPeriod, baselinePeriod, dimension, sortBy: 'change_desc', limit: 2,
      });
      assert.equal(result.status, 'ok');
      if (result.status === 'ok') {
        assert.equal(result.rows.length, 2);
        assert.equal(result.rows.every((row: { rank: string | null }) => row.rank === null), true);
        assert.deepEqual(result.remainder, {
          entityCount: '1', currentAmount: '50.00', baselineAmount: '40.00', changeAmount: '10.00',
        });
      }
    }
  });
});

test('AT-09/25: real mismatched order is rejected and rolled back', async () => {
  const prefix = `m14-bad-${randomUUID()}`;
  await rollbackScenario(prefix, async tx => {
    const region = await tx.region.create({ data: { code: `${prefix}-R`, name: 'Bad Region' } });
    const customer = await tx.customer.create({
      data: { code: `${prefix}-C`, name: 'Bad Customer', regionId: region.id },
    });
    const product = await tx.product.create({
      data: { code: `${prefix}-P`, name: 'Bad Product', category: 'ELECTRONICS', brand: 'Fixture', series: 'M1.4' },
    });
    await tx.salesOrder.create({ data: {
      orderNo: `${prefix}-O`, customerId: customer.id, regionId: region.id,
      status: 'PAID', paidAmount: '10.00', createdAt: new Date('2026-11-01T00:00:00+08:00'),
      paidAt: new Date('2026-11-01T00:01:00+08:00'),
      items: { create: { productId: product.id, quantity: 1, unitPrice: '9.00', lineAmount: '9.00' } },
    } });
    await tx.$executeRaw(Prisma.sql`SET TRANSACTION READ ONLY`);
    await assert.rejects(
      createBoundSalesRepository(tx as unknown as SalesQueryExecutor)
        .getMetrics({ scope: {}, currentPeriod }),
      error => error instanceof SalesAnalysisError && error.code === 'RECONCILIATION_FAILED',
    );
  });
});

test('AT-12/22: production wrapper is read-only and a real statement timeout maps safely', async () => {
  const repository = createSalesRepository(db, { statementTimeoutMs: 1000 });
  const empty = await repository.getMetrics({ scope: {}, currentPeriod });
  assert.deepEqual(empty.current, { salesAmount: '0.00', orderCount: '0' });

  let timeoutError: unknown;
  try {
    await db.$transaction(async tx => {
      await tx.$queryRaw(Prisma.sql`SELECT set_config('statement_timeout',${'25ms'},true)`);
      await tx.$queryRaw(Prisma.sql`SELECT pg_sleep(0.1)`);
    });
  } catch (error) {
    timeoutError = error;
  }
  assert.ok(timeoutError instanceof Prisma.PrismaClientKnownRequestError);
  const executor: SalesQueryExecutor = {
    async $executeRaw() { return 0; },
    async $queryRaw<T>(sql: Prisma.Sql) {
      if (sql.text.includes('set_config')) return [{ set_config: '1000ms' }] as T;
      if (sql.text.includes('current_setting')) return [{ isolation: 'repeatable read', readOnly: 'on' }] as T;
      throw timeoutError;
    },
  };
  await assert.rejects(
    createBoundSalesRepository(executor, { statementTimeoutMs: 1000 })
      .getMetrics({ scope: {}, currentPeriod }),
    error => error instanceof SalesAnalysisError && error.code === 'QUERY_TIMEOUT',
  );

  const readOnlyPrefix = `m14-ro-${randomUUID()}`;
  await assert.rejects(db.$transaction(async tx => {
    await tx.$executeRaw(Prisma.sql`SET TRANSACTION READ ONLY`);
    await tx.region.create({ data: { code: readOnlyPrefix, name: readOnlyPrefix } });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead }),
  error => error instanceof Prisma.PrismaClientUnknownRequestError && error.message.includes('25006'));
  await assertNoMarker(readOnlyPrefix);
});

test('AT-13/22: an actual expired Prisma transaction maps to QUERY_TIMEOUT, not every P2028', async () => {
  let expired: unknown;
  try {
    await db.$transaction(async tx => {
      await new Promise(resolve => setTimeout(resolve, 40));
      await tx.region.count();
    }, { maxWait: 2000, timeout: 20 });
  } catch (error) {
    expired = error;
  }
  assert.ok(expired instanceof Prisma.PrismaClientKnownRequestError);
  assert.equal(expired.code, 'P2028');
  const expiringClient = { async $transaction() { throw expired; } };
  await assert.rejects(
    createSalesRepository(expiringClient as never, { statementTimeoutMs: 1000 })
      .getMetrics({ scope: {}, currentPeriod }),
    error => error instanceof SalesAnalysisError && error.code === 'QUERY_TIMEOUT',
  );

  const unknown = new Prisma.PrismaClientKnownRequestError('other transaction failure', {
    code: 'P2028', clientVersion: Prisma.prismaVersion.client,
    meta: { error: 'Transaction failed for another reason' },
  });
  const unknownClient = { async $transaction() { throw unknown; } };
  await assert.rejects(
    createSalesRepository(unknownClient as never).getMetrics({ scope: {}, currentPeriod }),
    error => error instanceof SalesAnalysisError && error.code === 'DATA_SOURCE_UNAVAILABLE',
  );
});

test.after(async () => {
  await db.$disconnect();
});
