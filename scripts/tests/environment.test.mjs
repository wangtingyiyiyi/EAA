import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const root = fileURLToPath(new URL('../../', import.meta.url));
const application = 'audit-application-sentinel';
const testing = 'audit-test-sentinel';
const inherited = { ...process.env, DATABASE_URL: application, TEST_DATABASE_URL: testing, COREPACK_ENABLE_NETWORK: '0' };

test('role allowlists isolate model, gateway, and database sentinels', async () => {
  const driver = `
    import { roleEnv } from './scripts/lib.mjs';
    const source = { ...process.env, DATABASE_URL:'db', TEST_DATABASE_URL:'testdb', DEEPSEEK_API_KEY:'model', INTERNAL_TOOL_BEARER_TOKEN:'gateway', UNRELATED_SECRET:'other' };
    console.log(JSON.stringify(Object.fromEntries(['node','agent','web'].map(role => [role, roleEnv(role, source)]))));
  `;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', driver], { cwd: root, env: inherited, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const roles = JSON.parse(result.stdout);
  assert.equal(roles.node.DATABASE_URL, 'db');
  assert.equal(roles.node.INTERNAL_TOOL_BEARER_TOKEN, 'gateway');
  assert.equal(roles.node.DEEPSEEK_API_KEY, undefined);
  assert.equal(roles.agent.DEEPSEEK_API_KEY, 'model');
  assert.equal(roles.agent.INTERNAL_TOOL_BEARER_TOKEN, 'gateway');
  assert.equal(roles.agent.DATABASE_URL, undefined);
  assert.equal(roles.web.DATABASE_URL, undefined);
  assert.equal(roles.web.DEEPSEEK_API_KEY, undefined);
  assert.equal(roles.web.INTERNAL_TOOL_BEARER_TOKEN, undefined);
  for (const env of Object.values(roles)) assert.equal(env.UNRELATED_SECRET, undefined);
});

function bounded(promise, ms) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Timed out waiting for owned test process')), ms);
  })]).finally(() => clearTimeout(timer));
}

test('actual Python child excludes both database URLs; Node config and parent retain them', () => {
  const driver = `
    import { spawnSync } from 'node:child_process';
    import { agentEnv, config } from './scripts/lib.mjs';
    const child = spawnSync('python3.11', ['-c', 'import os,json; print(json.dumps({"application": "DATABASE_URL" in os.environ, "testing": "TEST_DATABASE_URL" in os.environ}))'], { env: agentEnv(), encoding: 'utf8' });
    if (child.status !== 0) throw new Error('Python child failed');
    console.log(JSON.stringify({ python: JSON.parse(child.stdout), parentApplication: process.env.DATABASE_URL, parentTesting: process.env.TEST_DATABASE_URL, nodeApplication: config().DATABASE_URL, nodeTesting: config().TEST_DATABASE_URL }));
  `;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', driver], { cwd: root, env: inherited, encoding: 'utf8', timeout: 5000 });
  assert.equal(result.status, 0, result.stderr);
  const record = JSON.parse(result.stdout);
  assert.deepEqual(record.python, { application: false, testing: false });
  assert.equal(record.parentApplication, application);
  assert.equal(record.parentTesting, testing);
  assert.equal(record.nodeApplication, application);
  assert.equal(record.nodeTesting, testing);
});

// Run the real entrypoints, replacing only external executable boundaries.
// Captures contain synthetic sentinel values only, never the full environment.
for (const entry of ['dev.mjs', 'smoke.mjs']) {
  test(`${entry}: Python/Vite launch environments exclude credentials while Node retains them`, { timeout: 15000 }, async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'eaa-env-test-'));
    const bin = path.join(directory, 'bin');
    await mkdir(bin);
    const program = `#!${process.execPath}\n
      const { writeFileSync } = require('node:fs');
      const { basename, join } = require('node:path');
      const command = basename(process.argv[1]);
      const role = command === 'uv' ? 'agent' : process.argv.includes('@eaa/web') ? 'web' : 'api';
      writeFileSync(join(process.env.EAA_ENV_CAPTURE, role + '.json'), JSON.stringify({ application: process.env.DATABASE_URL ?? null, testing: process.env.TEST_DATABASE_URL ?? null, model: process.env.DEEPSEEK_API_KEY ?? null, gateway: process.env.INTERNAL_TOOL_BEARER_TOKEN ?? null }));
      process.on('SIGTERM', () => process.exit(0));
      setInterval(() => {}, 1000);
    `;
    for (const command of ['uv', 'pnpm', 'node']) {
      await writeFile(path.join(bin, command), program, { mode: 0o755 });
    }
    const child = spawn(process.execPath, [path.join(root, 'scripts', entry)], {
      cwd: root,
      env: { ...inherited, PATH: `${bin}${path.delimiter}${process.env.PATH}`, EAA_ENV_CAPTURE: directory, API_PORT: '0', AGENT_PORT: '0', WEB_PORT: '0', DEEPSEEK_API_KEY: 'model-sentinel', INTERNAL_TOOL_BEARER_TOKEN: 'gateway-sentinel' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', data => { output += data; });
    child.stderr.on('data', data => { output += data; });
    const done = new Promise((resolve, reject) => {
      child.once('exit', resolve);
      child.once('error', reject);
    });
    try {
      let records;
      for (let attempt = 0; attempt < 100; attempt++) {
        try {
          records = await Promise.all(['agent', 'web', 'api'].map(async role => JSON.parse(await readFile(path.join(directory, `${role}.json`), 'utf8'))));
          break;
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
          if (child.exitCode !== null || child.signalCode !== null) throw new Error(`Entrypoint exited before launch capture: ${output}`);
          await delay(30);
        }
      }
      assert.ok(records, `Expected all three launch captures: ${output}`);
      const [agent, web, api] = records;
      for (const [role, record] of [['agent', agent], ['web', web]]) {
        assert.ok(!record.application, `${role} must not receive application database credentials`);
        assert.ok(!record.testing, `${role} must not receive test database credentials`);
      }
      assert.deepEqual(agent, { application: null, testing: null, model: 'model-sentinel', gateway: 'gateway-sentinel' });
      assert.deepEqual(web, { application: null, testing: null, model: null, gateway: null });
      assert.deepEqual(api, { application, testing, model: null, gateway: 'gateway-sentinel' }, 'Node must receive DB and gateway but no model credential');
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
      try { await bounded(done, 5000); }
      catch (error) { child.kill('SIGKILL'); await done; throw error; }
      finally { await rm(directory, { recursive: true, force: true }); }
    }
  });
}
