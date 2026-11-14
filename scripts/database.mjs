import { spawnSync } from 'node:child_process';
import { config, root } from './lib.mjs';

const commands = {
  validate: ['exec', 'prisma', 'validate'],
  generate: ['exec', 'prisma', 'generate'],
  deploy: ['exec', 'prisma', 'migrate', 'deploy'],
  status: ['exec', 'prisma', 'migrate', 'status'],
  check: ['exec', 'tsx', 'scripts/check-database.ts'],
  test: ['exec', 'tsx', '--test', 'database-tests/constraints.test.ts'],
};
const action = process.argv[2];
if (!Object.hasOwn(commands, action)) throw new Error('Unknown database action');
const env = config();
if (action === 'test') {
  if (!env.TEST_DATABASE_URL) throw new Error('TEST_DATABASE_URL is required; use a dedicated *_test database');
  const url = new URL(env.TEST_DATABASE_URL);
  if (!decodeURIComponent(url.pathname).endsWith('_test')) throw new Error('Test database name must end in _test');
  if (env.TEST_DATABASE_URL === env.DATABASE_URL) throw new Error('Test and application database URLs must differ');
  env.DATABASE_URL = env.TEST_DATABASE_URL;
} else if (['validate', 'generate'].includes(action)) {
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
