import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { Prisma } from '@prisma/client';
import { createDatabaseClient } from '../src/database.js';

// Only the root db:test entry may select the dedicated *_test target.
const url = process.env.DATABASE_URL;
if (!url || !decodeURIComponent(new URL(url).pathname).endsWith('_test')) {
  throw new Error('Use pnpm db:test with TEST_DATABASE_URL ending in _test');
}
const db = createDatabaseClient(url);
const rollback = new Error('ROLLBACK_TEST_FIXTURES');
const prefix = `m12-${randomUUID()}`;

test('PostgreSQL constraints and documented cross-row boundaries', async t => {
  let cases = 0;
  // Await checks directly: Node subtest scheduling must not outlive Prisma transaction scope.
  async function runCase(name: string, check: () => Promise<void>) {
    await check();
    t.diagnostic(`PASS ${name}`);
  }
  try {
    await db.$transaction(async tx => {
      const region = await tx.region.create({ data: { code: prefix, name: prefix } });
      const customer = await tx.customer.create({ data: { code: prefix, name: 'Customer', regionId: region.id } });
      const product = await tx.product.create({ data: { code: prefix, name: 'Product', category: 'ELECTRONICS', brand: 'Test', series: 'Test' } });
      const createdAt = new Date('2026-01-01T00:00:00.123Z');
      const paidAt = new Date('2026-01-01T00:00:01.456Z');
      const order = await tx.salesOrder.create({ data: {
        orderNo: prefix, customerId: customer.id, regionId: region.id,
        status: 'PAID', paidAmount: '0.30', createdAt, paidAt,
        items: { create: { productId: product.id, quantity: 3, unitPrice: '0.10', lineAmount: '0.30' } },
      }, include: { items: true } });
      assert.equal(typeof order.id, 'bigint');
      assert.equal(order.paidAmount.toFixed(2), '0.30');
      assert.equal(order.paidAt?.toISOString(), paidAt.toISOString());
      const item = order.items[0]!;
      const missing = -9223372036854775807n;
      async function reject(name: string, sql: Prisma.Sql, code: string) {
        await runCase(name, async () => {
          await tx.$executeRaw`SAVEPOINT expected_failure`;
          let caught: unknown;
          try { await tx.$executeRaw(sql); } catch (error) { caught = error; }
          finally { await tx.$executeRaw`ROLLBACK TO SAVEPOINT expected_failure`; await tx.$executeRaw`RELEASE SAVEPOINT expected_failure`; }
          assert.ok(caught instanceof Prisma.PrismaClientKnownRequestError, 'SQL must be rejected');
          assert.equal(caught.meta?.code, code, 'PostgreSQL SQLSTATE');
          cases++;
        });
      }
      for (const [name, sql] of [
        ['invalid status', Prisma.sql`UPDATE sales_orders SET status='UNPAID' WHERE id=${order.id}`],
        ['PAID requires paid_at', Prisma.sql`UPDATE sales_orders SET paid_at=NULL WHERE id=${order.id}`],
        ['payment before creation', Prisma.sql`UPDATE sales_orders SET paid_at=created_at-interval '1 millisecond' WHERE id=${order.id}`],
        ['pending forbids payment', Prisma.sql`UPDATE sales_orders SET status='PENDING_PAYMENT' WHERE id=${order.id}`],
        ['cancelled forbids payment', Prisma.sql`UPDATE sales_orders SET status='CANCELLED' WHERE id=${order.id}`],
        ['pending forbids nonzero amount', Prisma.sql`UPDATE sales_orders SET status='PENDING_PAYMENT',paid_at=NULL WHERE id=${order.id}`],
        ['negative paid amount', Prisma.sql`UPDATE sales_orders SET paid_amount=-0.01 WHERE id=${order.id}`],
        ['NaN paid amount', Prisma.sql`UPDATE sales_orders SET paid_amount='NaN'::numeric WHERE id=${order.id}`],
        ['zero quantity', Prisma.sql`UPDATE sales_order_items SET quantity=0 WHERE id=${item.id}`],
        ['negative quantity', Prisma.sql`UPDATE sales_order_items SET quantity=-1 WHERE id=${item.id}`],
        ['negative price', Prisma.sql`UPDATE sales_order_items SET unit_price=-0.10 WHERE id=${item.id}`],
        ['negative line amount', Prisma.sql`UPDATE sales_order_items SET line_amount=-0.30 WHERE id=${item.id}`],
        ['incorrect multiplication', Prisma.sql`UPDATE sales_order_items SET line_amount=0.31 WHERE id=${item.id}`],
        ['blank region name', Prisma.sql`UPDATE regions SET name='  ' WHERE id=${region.id}`],
        ['blank region code', Prisma.sql`UPDATE regions SET code='  ' WHERE id=${region.id}`],
        ['blank customer code', Prisma.sql`UPDATE customers SET code='  ' WHERE id=${customer.id}`],
        ['blank customer name', Prisma.sql`UPDATE customers SET name='  ' WHERE id=${customer.id}`],
        ['blank product code', Prisma.sql`UPDATE products SET code='  ' WHERE id=${product.id}`],
        ['blank product name', Prisma.sql`UPDATE products SET name='  ' WHERE id=${product.id}`],
        ['blank order number', Prisma.sql`UPDATE sales_orders SET order_no='  ' WHERE id=${order.id}`],
      ] as const) await reject(name, sql, '23514');
      for (const [name, sql] of [
        ['customer region FK', Prisma.sql`UPDATE customers SET region_id=${missing} WHERE id=${customer.id}`],
        ['order region FK', Prisma.sql`UPDATE sales_orders SET region_id=${missing} WHERE id=${order.id}`],
        ['order customer FK', Prisma.sql`UPDATE sales_orders SET customer_id=${missing} WHERE id=${order.id}`],
        ['item order FK', Prisma.sql`UPDATE sales_order_items SET order_id=${missing} WHERE id=${item.id}`],
        ['item product FK', Prisma.sql`UPDATE sales_order_items SET product_id=${missing} WHERE id=${item.id}`],
        ['restrict region delete', Prisma.sql`DELETE FROM regions WHERE id=${region.id}`],
        ['restrict customer delete', Prisma.sql`DELETE FROM customers WHERE id=${customer.id}`],
        ['restrict product delete', Prisma.sql`DELETE FROM products WHERE id=${product.id}`],
        ['restrict order delete', Prisma.sql`DELETE FROM sales_orders WHERE id=${order.id}`],
        ['no action parent update', Prisma.sql`UPDATE products SET id=${missing} WHERE id=${product.id}`],
      ] as const) await reject(name, sql, '23503');
      for (const [name, sql] of [
        ['unique region code', Prisma.sql`INSERT INTO regions(code,name) VALUES(${prefix},${prefix + '-other'})`],
        ['unique region name', Prisma.sql`INSERT INTO regions(code,name) VALUES(${prefix + '-other'},${prefix})`],
        ['unique customer code', Prisma.sql`INSERT INTO customers(code,name,region_id) VALUES(${prefix},'Other',${region.id})`],
        ['unique product code', Prisma.sql`INSERT INTO products(code,name,category,brand,series) VALUES(${prefix},'Other','ELECTRONICS','Test','Test')`],
        ['unique order number', Prisma.sql`INSERT INTO sales_orders(order_no,customer_id,region_id,paid_amount) VALUES(${prefix},${customer.id},${region.id},0)`],
      ] as const) await reject(name, sql, '23505');
      await reject('NOT NULL paid amount', Prisma.sql`UPDATE sales_orders SET paid_amount=NULL WHERE id=${order.id}`, '23502');
      await reject('numeric overflow', Prisma.sql`UPDATE sales_orders SET paid_amount=10000000000 WHERE id=${order.id}`, '22003');
      await runCase('nonpaid states, zero amounts, timestamp and decimal boundaries', async () => {
        const largeId = 9007199254740993n;
        const large = await tx.region.create({ data: { id: largeId, code: prefix + '-big', name: prefix + '-big' } });
        assert.equal(large.id.toString(), '9007199254740993');
        for (const status of ['PENDING_PAYMENT','CANCELLED']) {
          await tx.salesOrder.update({ where: { id: order.id }, data: { status, paidAt: null, paidAmount: '0' } });
        }
        await tx.salesOrder.update({ where: { id: order.id }, data: { status: 'PAID', paidAt: createdAt, paidAmount: '0' } });
        await tx.salesOrderItem.update({ where: { id: item.id }, data: { unitPrice: '0', lineAmount: '0' } });
        // NUMERIC(12,2) rounds extra fractional digits: input validation remains future write-service work.
        await tx.$executeRaw`UPDATE sales_orders SET paid_amount=0.004 WHERE id=${order.id}`;
        assert.equal((await tx.salesOrder.findUniqueOrThrow({ where: { id: order.id } })).paidAmount.toFixed(2), '0.00');
        await tx.salesOrder.update({ where: { id: order.id }, data: { paidAmount: '9999999999.99' } });
        cases++;
      });
      await runCase('cross-row rules are detectable but NOT enforced by ordinary CHECK/FK', async () => {
        const badTotals = await tx.$queryRaw<Array<{ id: bigint }>>`
          SELECT o.id FROM sales_orders o LEFT JOIN sales_order_items i ON i.order_id=o.id
          WHERE o.id=${order.id} GROUP BY o.id
          HAVING count(i.id)=0 OR (o.status='PAID' AND o.paid_amount<>coalesce(sum(i.line_amount),0))`;
        assert.equal(badTotals.length, 1, 'mismatched paid total is allowed and detected');
        await tx.salesOrderItem.delete({ where: { id: item.id } });
        assert.equal(await tx.salesOrderItem.count({ where: { orderId: order.id } }), 0, 'empty order is allowed by FK');
        cases++;
      });
      await runCase('catalog verifies five FK actions, types, sequences and partial indexes', async () => {
        const fks = await tx.$queryRaw<Array<{ conname: string; confdeltype: string; confupdtype: string }>>`
          SELECT conname,confdeltype::text,confupdtype::text FROM pg_constraint
          WHERE connamespace=current_schema()::regnamespace AND contype='f'
          AND conrelid IN ('customers'::regclass,'sales_orders'::regclass,'sales_order_items'::regclass)`;
        assert.equal(fks.length, 5);
        for (const fk of fks) { assert.equal(fk.confdeltype,'r'); assert.equal(fk.confupdtype,'a'); }
        const indexes = await tx.$queryRaw<Array<{ indexname: string; indexdef: string }>>`
          SELECT indexname,indexdef FROM pg_indexes WHERE schemaname=current_schema()
          AND indexname IN ('idx_sales_orders_paid_at_paid','idx_sales_orders_region_paid_at_paid')`;
        assert.equal(indexes.length,2);
        for (const i of indexes) assert.match(i.indexdef, /WHERE.*status.*'PAID'/);
        assert.match(indexes.find(i=>i.indexname==='idx_sales_orders_paid_at_paid')!.indexdef,/\(paid_at\)/);
        assert.match(indexes.find(i=>i.indexname==='idx_sales_orders_region_paid_at_paid')!.indexdef,/\(region_id, paid_at\)/);
        const columns = await tx.$queryRaw<Array<{ table_name: string; column_name: string; data_type: string; column_default: string | null; numeric_precision: number | null; numeric_scale: number | null; datetime_precision: number | null }>>`
          SELECT table_name,column_name,data_type,column_default,numeric_precision,numeric_scale,datetime_precision
          FROM information_schema.columns WHERE table_schema=current_schema()
          AND table_name IN ('regions','customers','products','sales_orders','sales_order_items')`;
        assert.equal(columns.length,27);
        for (const c of columns) {
          if (c.column_name==='id') { assert.equal(c.data_type,'bigint'); assert.match(c.column_default!,/nextval/); }
          if (c.column_name.endsWith('_id')) assert.equal(c.data_type,'bigint');
          if (['paid_amount','unit_price','line_amount'].includes(c.column_name)) {
            assert.equal(c.data_type,'numeric'); assert.equal(c.numeric_precision,12); assert.equal(c.numeric_scale,2);
          }
          if (['created_at','paid_at'].includes(c.column_name)) {
            assert.equal(c.data_type,'timestamp with time zone'); assert.equal(c.datetime_precision,3);
          }
        }
        cases++;
      });
      throw rollback;
    }, { timeout: 60000 });
  } catch (error) {
    if (error !== rollback) throw error;
    assert.equal(await db.region.count({ where: { code: prefix } }), 0, 'fixtures must not persist');
  } finally { await db.$disconnect(); }
  assert.equal(cases,40, 'all cases ran; fixture transaction was rolled back');
});
