import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { config, root } from './lib.mjs';

const require = createRequire(new URL('../apps/api/package.json', import.meta.url));
const { PrismaClient, Prisma } = require('@prisma/client');
const commands = {
  validate: ['exec', 'prisma', 'validate'],
  generate: ['exec', 'prisma', 'generate'],
  deploy: ['exec', 'prisma', 'migrate', 'deploy'],
  status: ['exec', 'prisma', 'migrate', 'status'],
  check: ['exec', 'tsx', 'scripts/check-database.ts'],
};
const databaseTestFiles = [
  'database-tests/constraints.test.ts',
  'database-tests/sales-tools.test.ts',
];

function targetIdentity(value) {
  const url = new URL(value);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw new Error('Database URL must use PostgreSQL');
  if ([...url.searchParams.keys()].some(key => key !== 'schema')) {
    throw new Error('Database URL contains an unsupported target parameter');
  }
  const hostname = url.hostname.toLowerCase();
  const host = ['localhost', '[::1]', '::1'].includes(hostname) ? '127.0.0.1' : hostname;
  return {
    host, port: url.port || '5432',
    database: decodeURIComponent(url.pathname.slice(1)),
    schema: url.searchParams.get('schema') || 'public',
  };
}

function authorizedTestUrl(env) {
  if (!env.TEST_DATABASE_URL) throw new Error('TEST_DATABASE_URL is required; use a dedicated *_test database');
  if (!env.DATABASE_URL) throw new Error('DATABASE_URL is required to prove test target isolation');
  const testing = targetIdentity(env.TEST_DATABASE_URL);
  const application = targetIdentity(env.DATABASE_URL);
  if (testing.database !== 'enterprise_analytics_test' || testing.host !== '127.0.0.1'
    || testing.port !== '55432' || testing.schema !== 'public') {
    throw new Error('Test database does not match the authorized M1.4-02 target');
  }
  if (JSON.stringify(testing) === JSON.stringify(application)) {
    throw new Error('Test and application database targets must differ');
  }
  return env.TEST_DATABASE_URL;
}

function createGateClient(url) {
  return new PrismaClient({ datasources: { db: { url } } });
}

/** Read-only fail-closed gate. No database test child starts until every check passes. */
export async function verifyTestDatabase(env, createClient = createGateClient) {
  const url = authorizedTestUrl(env);
  const db = createClient(url);
  try {
    const [identity] = await db.$queryRaw(Prisma.sql`SELECT current_database() AS database,
      current_user AS role,inet_server_addr()::text AS address,inet_server_port() AS port,
      current_schema() AS schema,(SELECT rolsuper FROM pg_roles WHERE rolname=current_user) AS superuser`);
    if (identity?.database !== 'enterprise_analytics_test' || identity.role !== 'eaa'
      || identity.address !== '127.0.0.1/32' || identity.port !== 55432
      || identity.schema !== 'public' || identity.superuser !== false) {
      throw new Error('Connected database identity does not match the authorized test target');
    }
    const migrations = await db.$queryRaw(Prisma.sql`SELECT migration_name AS "migrationName",
      finished_at IS NOT NULL AS finished,rolled_back_at IS NULL AS "notRolledBack"
      FROM _prisma_migrations ORDER BY started_at`);
    const expected = ['20261112020000_m12_initial', '20261117030000_m13_product_dimensions'];
    if (migrations.length !== expected.length || migrations.some((migration, index) =>
      migration.migrationName !== expected[index] || migration.finished !== true
      || migration.notRolledBack !== true)) {
      throw new Error('Test database migration history is incomplete or unexpected');
    }
    const [permissions] = await db.$queryRaw(Prisma.sql`SELECT
      ((SELECT count(*)=5 AND bool_and(
        has_table_privilege(current_user,format('%I.%I',table_schema,table_name),'SELECT')
        AND has_table_privilege(current_user,format('%I.%I',table_schema,table_name),'INSERT')
        AND has_table_privilege(current_user,format('%I.%I',table_schema,table_name),'UPDATE')
        AND has_table_privilege(current_user,format('%I.%I',table_schema,table_name),'DELETE'))
        FROM information_schema.tables WHERE table_schema='public'
          AND table_name IN ('regions','customers','products','sales_orders','sales_order_items'))
      AND (SELECT count(*)=5 AND bool_and(
        has_sequence_privilege(current_user,format('%I.%I',sequence_schema,sequence_name),'USAGE'))
        FROM information_schema.sequences WHERE sequence_schema='public'
          AND sequence_name IN ('regions_id_seq','customers_id_seq','products_id_seq',
            'sales_orders_id_seq','sales_order_items_id_seq'))
      AND has_schema_privilege(current_user,'public','USAGE')) AS allowed`);
    if (permissions?.allowed !== true) throw new Error('Test database role lacks required limited fixture permissions');
  } finally {
    await db.$disconnect();
  }
}

/** One verified gate, then one child per file: explicit order, concurrency one, fail-fast status. */
export async function runDatabaseTests(env, dependencies = {}) {
  const verify = dependencies.verify ?? verifyTestDatabase;
  const spawn = dependencies.spawn ?? spawnSync;
  await verify(env);
  const childEnv = { ...env, DATABASE_URL: env.TEST_DATABASE_URL };
  for (const file of databaseTestFiles) {
    const result = spawn('pnpm', [
      '--filter', '@eaa/api', 'exec', 'tsx', '--test', '--test-concurrency=1', file,
    ], { cwd: root, env: childEnv, stdio: 'inherit' });
    if (result.error) throw result.error;
    if (result.status !== 0) return result.status ?? 1;
  }
  return 0;
}

async function main() {
  const action = process.argv[2];
  const env = config();
  if (action === 'test') {
    process.exitCode = await runDatabaseTests(env);
    return;
  }
  if (!Object.hasOwn(commands, action)) throw new Error('Unknown database action');
  if (['validate', 'generate'].includes(action)) {
    // These commands do not connect. Never use this placeholder for migration/check.
    env.DATABASE_URL ||= 'postgresql://unused:unused@127.0.0.1:5432/schema_validation';
  } else if (!env.DATABASE_URL) {
    throw new Error('DATABASE_URL is required; no implicit migration target');
  }
  const result = spawnSync('pnpm', ['--filter', '@eaa/api', ...commands[action]], {
    cwd: root, env, stdio: 'inherit',
  });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
