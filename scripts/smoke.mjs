import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { config, start, startAgent, stopAll, ready, withoutDatabaseCredentials } from './lib.mjs';

async function freePort() {
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}
const agentPort = await freePort();
const apiPort = await freePort();
const webPort = await freePort();
const base = `http://127.0.0.1:${webPort}`;
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, async () => { await stopAll(); process.exit(130); });
try {
  const agent = startAgent(agentPort);
  start('node', ['apps/api/dist/index.js'], { ...config(), API_PORT: String(apiPort), API_HOST: '127.0.0.1', AGENT_BASE_URL: `http://127.0.0.1:${agentPort}` });
  start('pnpm', ['--filter', '@eaa/web', 'preview', '--port', String(webPort)], {
    ...withoutDatabaseCredentials(), DEEPSEEK_API_KEY: '', API_PROXY_TARGET: `http://127.0.0.1:${apiPort}`,
  });
  await ready(`${base}/api/health/system`);
  assert.equal((await fetch(`${base}/`)).status, 200);
  assert.deepEqual(await (await fetch(`http://127.0.0.1:${agentPort}/health`)).json(), { service: 'agent', status: 'ok' });
  assert.deepEqual(await (await fetch(`${base}/api/health`)).json(), { service: 'api', status: 'ok' });
  assert.deepEqual(await (await fetch(`${base}/api/health/system`)).json(), { service: 'api', status: 'ok', agent: { service: 'agent', status: 'ok' } });
  console.log('PASS: built Web page, Vite proxy, Node liveness and real Python health chain');
  agent.kill('SIGTERM');
  await agent.done;
  const failure = await fetch(`${base}/api/health/system`);
  assert.equal(failure.status, 503);
  assert.deepEqual(await failure.json(), { service: 'api', status: 'degraded', agent: { status: 'unavailable' } });
  assert.equal((await fetch(`${base}/api/health`)).status, 200);
  console.log('PASS: stopped Python returns 503; Node liveness remains 200');
} finally { await stopAll(); }
