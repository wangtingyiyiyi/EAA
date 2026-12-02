import { spawn } from 'node:child_process';
import { readFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { parse } from 'dotenv';

export const root = fileURLToPath(new URL('../', import.meta.url));
export const cache = path.join(root, '.local/uv-cache');
export const browserCache = path.join(root, '.local/ms-playwright');
mkdirSync(cache, { recursive: true });
export function config() {
  let local = {};
  try { local = parse(readFileSync(path.join(root, '.env'))); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  return { ...local, ...process.env };
}
const commonKeys = ['PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'LANG', 'LC_ALL',
  'TERM', 'CI', 'COREPACK_ENABLE_NETWORK', 'EAA_ENV_CAPTURE'];
const roleKeys = {
  node: ['DATABASE_URL', 'TEST_DATABASE_URL', 'API_HOST', 'API_PORT', 'AGENT_BASE_URL',
    'AGENT_TIMEOUT_MS', 'AGENT_WEB_RUN_TOKEN', 'ANALYSIS_WEB_ORIGIN', 'ANALYSIS_V1_DEMO', 'ANALYSIS_V1_DAILY', 'ANALYSIS_S03', 'ANALYSIS_S05', 'INTERNAL_TOOL_BEARER_TOKEN', 'INTERNAL_TOOL_HTTP_TIMEOUT_MS', 'NODE_ENV'],
  agent: ['AGENT_HOST', 'AGENT_PORT', 'DEEPSEEK_API_KEY', 'DEEPSEEK_BASE_URL', 'DEEPSEEK_MODEL',
    'INTERNAL_TOOL_BASE_URL', 'INTERNAL_TOOL_BEARER_TOKEN', 'AGENT_WEB_RUN_TOKEN', 'AGENT_BUDGET_LEDGER_PATH',
    'AGENT_BUDGET_LOCK_PATH', 'AGENT_TRACE_DIR', 'AGENT_AUTHORIZATION_ID', 'AGENT_ALLOCATION_ID', 'ANALYSIS_S03', 'ANALYSIS_S05'],
  web: ['WEB_HOST', 'WEB_PORT', 'API_PROXY_TARGET', 'VITE_ANALYSIS_V1_DEMO', 'VITE_ANALYSIS_V1_DAILY', 'VITE_ANALYSIS_S03', 'VITE_ANALYSIS_S05', 'NODE_ENV'],
};
export function roleEnv(role, source = config()) {
  if (!Object.hasOwn(roleKeys, role)) throw new Error(`Unknown environment role: ${role}`);
  const env = {};
  for (const key of [...commonKeys, ...roleKeys[role]]) {
    if (source[key] !== undefined) env[key] = source[key];
  }
  return env;
}
export function withoutDatabaseCredentials(base = process.env) { return roleEnv('web', base); }
export function nodeEnv(source = config()) { return roleEnv('node', source); }
export function webEnv(source = config()) { return roleEnv('web', source); }
export function agentEnv(source = config()) {
  return { ...roleEnv('agent', source), UV_CACHE_DIR: cache, UV_PYTHON: '3.11', UV_PYTHON_DOWNLOADS: 'never' };
}
export const children = new Set();
export function start(command, args, env = process.env, cwd = root) {
  const child = spawn(command, args, { cwd, env, stdio: 'inherit', detached: process.platform !== 'win32' });
  children.add(child);
  child.done = new Promise(resolve => {
    child.once('error', error => { console.error(error.message); resolve(1); });
    child.once('exit', code => resolve(code ?? 1));
  });
  return child;
}
function signal(child, name) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  try {
    if (process.platform === 'win32') child.kill(name);
    else process.kill(-child.pid, name);
  } catch (error) { if (error.code !== 'ESRCH') throw error; }
}
export async function stopAll() {
  const active = [...children];
  active.forEach(child => signal(child, 'SIGTERM'));
  const timer = setTimeout(() => active.forEach(child => signal(child, 'SIGKILL')), 3000);
  await Promise.all(active.map(child => child.done));
  clearTimeout(timer);
  children.clear();
}
export async function ready(url) {
  for (let attempt = 0; attempt < 100; attempt++) {
    try { if ((await fetch(url, { signal: AbortSignal.timeout(500) })).ok) return; } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Not ready: ${url}`);
}
export function startAgent(port, host = '127.0.0.1') {
  return start('uv', ['run', '--frozen', '--no-sync', '--directory', 'apps/agent', 'uvicorn', 'app.main:app', '--host', host, '--port', String(port)], agentEnv());
}
