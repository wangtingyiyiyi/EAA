import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { config, root, withoutDatabaseCredentials } from '../lib.mjs';
const require = createRequire(new URL('../../apps/api/package.json', import.meta.url));
export const { PrismaClient, Prisma } = require('@prisma/client');
export const directory = path.join(root, 'scripts/seed');
export const dictionary = JSON.parse(readFileSync(path.join(directory, 'products.json'), 'utf8'));

export function generate(profilesOnly = false) {
  const result = spawnSync(path.join(root, 'apps/agent/.venv/bin/python'),
    [path.join(directory, 'generate.py'), ...(profilesOnly ? ['--profiles'] : [])], {
      cwd: root, env: withoutDatabaseCredentials(), encoding: 'utf8', maxBuffer: 64*1024*1024,
    });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr || 'Python generation failed');
  return JSON.parse(result.stdout);
}

export function targetConnection(target) {
  if (!['development', 'test'].includes(target)) throw new Error('Explicit --target=development or --target=test required');
  const env = config();
  const key = target === 'test' ? 'TEST_DATABASE_URL' : 'DATABASE_URL';
  if (!env[key]) throw new Error(`${key} required`);
  const url = new URL(env[key]);
  const expected = target === 'test' ? 'enterprise_analytics_test' : 'enterprise_analytics';
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.hostname !== '127.0.0.1' || url.port !== '55432'
    || decodeURIComponent(url.pathname) !== `/${expected}` || url.username !== 'eaa'
    || [...url.searchParams.keys()].some(k => k !== 'schema') || (url.searchParams.get('schema') || 'public') !== 'public') {
    throw new Error('Refusing target outside archived project-local database allowlist');
  }
  return { url: env[key], expected, env };
}

export async function preflight(db, expected) {
  const [identity] = await db.$queryRaw`SELECT current_database() AS database,current_user AS role,
    inet_server_addr()::text AS address,inet_server_port() AS port,
    (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) AS superuser`;
  if (identity.database !== expected || identity.role !== 'eaa' || identity.superuser
    || identity.address !== '127.0.0.1/32' || identity.port !== 55432) throw new Error('Database identity mismatch');
  const migrations = await db.$queryRaw`SELECT migration_name,finished_at,rolled_back_at FROM _prisma_migrations ORDER BY started_at`;
  const allowed = ['20261112020000_m12_initial','20261117030000_m13_product_dimensions'];
  if (!migrations.length || migrations.some(m => !allowed.includes(m.migration_name) || !m.finished_at || m.rolled_back_at)) {
    throw new Error('Unexpected or incomplete migration history; stop for schema review');
  }
  const counts = await tableCounts(db);
  return { identity, migrations, counts };
}

export async function tableCounts(db) {
  return Object.fromEntries(await Promise.all([
    ['regions', db.region], ['customers', db.customer], ['products', db.product],
    ['sales_orders', db.salesOrder], ['sales_order_items', db.salesOrderItem],
  ].map(async ([table, model]) => [table, await model.count()])));
}

export function assertEmpty(counts) {
  if (Object.values(counts).some(n => n !== 0)) {
    throw new Error(`Seed requires empty business tables; no data deleted: ${JSON.stringify(counts)}`);
  }
}

export async function writeDataset(tx, data) {
  await tx.$executeRaw`LOCK TABLE regions,customers,products,sales_orders,sales_order_items IN ACCESS EXCLUSIVE MODE`;
  assertEmpty(await tableCounts(tx));
  await tx.$executeRaw`INSERT INTO regions(code,name) SELECT x.code,x.name
    FROM jsonb_to_recordset(${JSON.stringify(data.regions)}::jsonb) AS x(code text,name text)`;
  await tx.$executeRaw`INSERT INTO products(code,name,category,brand,series) SELECT x.code,x.name,x.category,x.brand,x.series
    FROM jsonb_to_recordset(${JSON.stringify(data.products)}::jsonb) AS x(code text,name text,category text,brand text,series text)`;
  await tx.$executeRaw`INSERT INTO customers(code,name,region_id) SELECT x.code,x.name,r.id
    FROM jsonb_to_recordset(${JSON.stringify(data.customers)}::jsonb) AS x(code text,name text,region_code text)
    JOIN regions r ON r.code=x.region_code`;
  // JSON integers become PostgreSQL exact NUMERIC; no binary floating amount arithmetic.
  for (let offset = 0; offset < data.orders.length; offset += 500) {
    const orders = data.orders.slice(offset, offset+500);
    await tx.$executeRaw`INSERT INTO sales_orders(order_no,customer_id,region_id,status,paid_amount,created_at,paid_at)
      SELECT x.order_no,c.id,r.id,x.status,x.paid_cents/100,x.created_at,x.paid_at
      FROM jsonb_to_recordset(${JSON.stringify(orders)}::jsonb)
      AS x(order_no text,customer_code text,region_code text,status text,paid_cents numeric,created_at timestamptz,paid_at timestamptz)
      JOIN customers c ON c.code=x.customer_code JOIN regions r ON r.code=x.region_code`;
    const items = orders.flatMap(o => o.items.map(i => ({ ...i, order_no: o.order_no })));
    await tx.$executeRaw`INSERT INTO sales_order_items(order_id,product_id,quantity,unit_price,line_amount)
      SELECT o.id,p.id,x.quantity,x.unit_cents/100,x.line_cents/100
      FROM jsonb_to_recordset(${JSON.stringify(items)}::jsonb)
      AS x(order_no text,product_code text,quantity integer,unit_cents numeric,line_cents numeric,line integer)
      JOIN sales_orders o ON o.order_no=x.order_no JOIN products p ON p.code=x.product_code
      ORDER BY x.order_no,x.line`;
  }
  const actual=await tableCounts(tx);
  const expected={regions:data.regions.length,customers:data.customers.length,products:data.products.length,sales_orders:data.orders.length,sales_order_items:data.orders.reduce((n,o)=>n+o.items.length,0)};
  for(const [table,n] of Object.entries(expected)) {
    if(actual[table]!==n)throw new Error(`Incomplete write ${table}: expected=${n}, actual=${actual[table]}`);
  }
}

export async function readSnapshot(tx) {
  const regions = await tx.region.findMany({ orderBy: { code: 'asc' } });
  const customers = await tx.customer.findMany({ orderBy: { code: 'asc' } });
  const products = await tx.product.findMany({ orderBy: { code: 'asc' } });
  const orders = await tx.salesOrder.findMany({ orderBy: { orderNo: 'asc' } });
  const items = await tx.salesOrderItem.findMany({ orderBy: [{ orderId: 'asc' }, { id: 'asc' }] });
  return { regions, customers, products, orders, items };
}
