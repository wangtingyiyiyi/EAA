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
export function withoutDatabaseCredentials(base = process.env) {
  const env = { ...base };
  delete env.DATABASE_URL;
  delete env.TEST_DATABASE_URL;
  return env;
}
export function agentEnv() {
  // Root .env and database credentials belong to Node, never Python.
  return { ...withoutDatabaseCredentials(), UV_CACHE_DIR: cache, UV_PYTHON: '3.11', UV_PYTHON_DOWNLOADS: 'never' };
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
