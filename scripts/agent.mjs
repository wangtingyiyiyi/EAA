import { start, stopAll, agentEnv } from './lib.mjs';
const mode = process.argv[2];
const forwarded = process.argv.slice(3);
const args = mode === 'sync'
  ? ['sync', '--frozen', '--no-python-downloads', '--directory', 'apps/agent', ...(process.argv.includes('--offline') ? ['--offline', '--link-mode', 'copy'] : [])]
  : mode === 'test'
    ? ['run', '--frozen', '--no-sync', '--directory', 'apps/agent', 'pytest', '-q', ...forwarded]
    : mode === 'cli'
      ? ['run', '--frozen', '--no-sync', '--directory', 'apps/agent', 'python', '-m', 'app.cli', ...forwarded]
    : null;
if (!args) throw new Error('Expected sync, test, or cli');
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, async () => { await stopAll(); process.exit(130); });
process.exitCode = await start('uv', args, agentEnv()).done;
