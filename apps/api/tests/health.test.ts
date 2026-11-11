import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { test } from 'node:test';
import { createApp } from '../src/app.js';

async function listen(server: Server) {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No port');
  return `http://127.0.0.1:${address.port}`;
}
async function close(server: Server) {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}
for (const mode of ['ok', 'http-error', 'invalid-contract', 'timeout', 'slow-body'] as const) {
  test(`system health: ${mode}`, async () => {
    const upstream = createServer((_req, res) => {
      if (mode === 'timeout') return;
      if (mode === 'slow-body') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.write('{'); return; }
      res.statusCode = mode === 'http-error' ? 500 : 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(mode === 'invalid-contract' ? { service: 'other', status: 'ok' } : { service: 'agent', status: 'ok' }));
    });
    const upstreamUrl = await listen(upstream);
    const api = createServer(createApp(upstreamUrl, 150));
    try {
      const apiUrl = await listen(api);
      assert.equal((await fetch(`${apiUrl}/api/health`)).status, 200);
      const response = await fetch(`${apiUrl}/api/health/system`, { signal: AbortSignal.timeout(3000) });
      assert.equal(response.status, mode === 'ok' ? 200 : 503);
      assert.deepEqual(await response.json(), mode === 'ok'
        ? { service: 'api', status: 'ok', agent: { service: 'agent', status: 'ok' } }
        : { service: 'api', status: 'degraded', agent: { status: 'unavailable' } });
    } finally { await close(api); await close(upstream); }
  });
}
