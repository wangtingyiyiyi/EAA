import { createApp } from './app.js';

const port = Number(process.env.API_PORT ?? 3001);
const timeout = Number(process.env.AGENT_TIMEOUT_MS ?? 2000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid API_PORT');
if (!Number.isInteger(timeout) || timeout < 1 || timeout > 30000) throw new Error('Invalid AGENT_TIMEOUT_MS');
const agentUrl = new URL(process.env.AGENT_BASE_URL ?? 'http://127.0.0.1:8000');
if (!['http:', 'https:'].includes(agentUrl.protocol)) throw new Error('Invalid AGENT_BASE_URL');
const server = createApp(agentUrl.href, timeout).listen(port, process.env.API_HOST ?? '127.0.0.1', () => {
  console.log(`API listening on port ${port}`);
});
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
