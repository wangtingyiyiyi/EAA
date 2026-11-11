import { spawnSync } from 'node:child_process';

let failed = false;
function version(command) {
  const result = spawnSync(command, ['--version'], { encoding: 'utf8', timeout: 5000, env: { ...process.env, COREPACK_ENABLE_NETWORK: '0', UV_PYTHON_DOWNLOADS: 'never' } });
  return result.status === 0 ? result.stdout.trim() : null;
}
function report(name, value, valid) {
  console.log(`${valid ? 'OK' : 'MISSING/INCOMPATIBLE'} ${name}: ${value ?? 'not found'}`);
  if (!valid) failed = true;
}
const [major, minor] = process.versions.node.split('.').map(Number);
report('Node.js (>=22.12)', process.version, major > 22 || (major === 22 && minor >= 12));
const pnpm = version('pnpm');
report('pnpm (8.10.0)', pnpm, pnpm === '8.10.0');
const git = version('git');
report('Git', git, Boolean(git));
const uv = version('uv');
report('uv', uv, Boolean(uv));
let python = null;
for (const command of ['python3.11', 'python3', 'python']) {
  const candidate = version(command);
  if (candidate && /^Python 3\.11\./.test(candidate)) { python = `${candidate} (${command})`; break; }
}
report('Python (project default 3.11)', python, Boolean(python));
console.log('Read-only check. No tools or packages were installed or upgraded.');
if (failed) {
  console.error('Stop: review missing versions with the user before installing or upgrading anything.');
  process.exitCode = 1;
}
