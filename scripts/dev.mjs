import { config, start, startAgent, stopAll, ready, withoutDatabaseCredentials } from './lib.mjs';
const env = config();
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, async () => { await stopAll(); process.exit(0); });
try {
  const agentPort = env.AGENT_PORT ?? '8000';
  const apiPort = env.API_PORT ?? '3001';
  const apiEnv = { ...env, API_PORT: apiPort, AGENT_BASE_URL: env.AGENT_BASE_URL ?? `http://127.0.0.1:${agentPort}` };
  const agent = startAgent(agentPort, env.AGENT_HOST ?? '127.0.0.1');
  const api = start('pnpm', ['--filter', '@eaa/api', 'dev'], apiEnv);
  // Give Vite only the settings it needs; no database or model credentials.
  const web = start('pnpm', ['--filter', '@eaa/web', 'dev'], {
    ...withoutDatabaseCredentials(), DEEPSEEK_API_KEY: '',
    WEB_HOST: env.WEB_HOST ?? '127.0.0.1', WEB_PORT: env.WEB_PORT ?? '5173',
    API_PROXY_TARGET: env.API_PROXY_TARGET ?? `http://127.0.0.1:${apiPort}`,
  });
  await Promise.race([
    ready(`http://127.0.0.1:${apiPort}/api/health/system`),
    Promise.any([agent.done, api.done, web.done]).then(() => { throw new Error('A service exited during startup'); }),
  ]);
  console.log(`Local chain ready. Open http://127.0.0.1:${env.WEB_PORT ?? '5173'}`);
  await Promise.race([agent.done, api.done, web.done]);
  process.exitCode = 1;
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally { await stopAll(); }
