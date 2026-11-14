import { createDatabaseClient } from '../src/database.js';

const db = createDatabaseClient(process.env.DATABASE_URL!);
try {
  const rows = await db.$queryRaw<Array<{ connected: number; version: string }>>`
    SELECT 1::integer AS connected, version() AS version`;
  if (rows[0]?.connected !== 1) throw new Error('Unexpected database response');
  console.log('PASS PostgreSQL connection:', rows[0].version);
  // Query each model to verify client generation, migrated table names and columns.
  await Promise.all([db.region.findFirst(), db.customer.findFirst(), db.product.findFirst(),
    db.salesOrder.findFirst(), db.salesOrderItem.findFirst()]);
  console.log('PASS Prisma access to all five tables (read only)');
} catch {
  console.error('FAIL database connection/schema check; verify server, credentials and migration status');
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
