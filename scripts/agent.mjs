import { start, stopAll, agentEnv } from './lib.mjs';
const mode = process.argv[2];
const args = mode === 'sync'
  ? ['sync', '--frozen', '--no-python-downloads', '--directory', 'apps/agent', ...(process.argv.includes('--offline') ? ['--offline', '--link-mode', 'copy'] : [])]
  : mode === 'test'
    ? ['run', '--frozen', '--no-sync', '--directory', 'apps/agent', 'pytest', '-q']
    : null;
if (!args) throw new Error('Expected sync or test');
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, async () => { await stopAll(); process.exit(130); });
process.exitCode = await start('uv', args, agentEnv()).done;
