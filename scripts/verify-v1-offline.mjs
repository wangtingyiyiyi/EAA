import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  constants, cpSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const suites = [
  { id: 'daily', flag: '--verify-daily', checks: {
    daily: '连续及重复提问、刷新、重复递交、额度耗尽、一次性入口隔离',
  } },
  { id: 'follow-up', flag: '--verify-follow-up', checks: {
    'follow-up-previous-month': '刷新后追问完整上月、独立 Run、澄清与会话隔离',
    'follow-up-wrong-period': '模型给错月份时拒绝执行，不调用工具或扣除工具额度',
  } },
  { id: 'stop', flag: '--verify-live', checks: {
    'stop-model': '模型阶段停止、终态、扣账、刷新及重复停止',
    'stop-tool': '工具阶段停止、终态、扣账、刷新及继续提问',
    'live-s05': 'S05 双工具阶段与实际模拟扣账',
  } },
  { id: 'restore', flag: '--verify-chat-restore', checks: {
    'restore-layout': '250 毫秒骨架门槛、稳定布局及会话凭证复用',
    'restore-retry': '失败重试及失效凭证恢复',
    'restore-run': '刷新恢复进行中和已完成的 Run，无重复提交或扣账',
  } },
  { id: 'overview', flag: '--verify-overview', checks: {
    overview: '看板指标、五区排名、异常降级、重试、响应式布局及问答恢复',
  } },
];

function git(...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
}

function copySources(destination) {
  const sources = git('ls-files', '-z', '--cached', '--others', '--exclude-standard', '--',
    'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tsconfig.base.json',
    'apps/api', 'apps/agent', 'apps/web', 'packages/shared', 'docs/testing/M1.3_DIAGNOSTICS.json',
    'scripts/demo-web-analysis.mjs', 'scripts/lib.mjs', 'scripts/verify-v1-offline.mjs');
  const hash = createHash('sha256');
  const files = [...new Set(sources.split('\0').filter(file => file && !path.basename(file).startsWith('.env')))];
  for (const file of files.sort()) {
    const from = path.join(root, file);
    if (!lstatSync(from, { throwIfNoEntry: false })?.isFile()) continue;
    const content = readFileSync(from);
    const to = path.join(destination, file);
    mkdirSync(path.dirname(to), { recursive: true });
    writeFileSync(to, content);
    hash.update(file).update('\0').update(createHash('sha256').update(content).digest());
  }
  return hash.digest('hex');
}

function copyDependencies(destination) {
  for (const dependency of ['node_modules', 'apps/api/node_modules', 'apps/web/node_modules', 'apps/agent/.venv']) {
    cpSync(path.join(root, dependency), path.join(destination, dependency), {
      recursive: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE,
      filter: source => !['.vite', '.vite-temp'].includes(path.basename(source)),
    });
  }
  const cache = path.join(destination, '.local');
  mkdirSync(cache);
  symlinkSync(path.join(root, '.local/ms-playwright'), path.join(cache, 'ms-playwright'), 'dir');
}

async function findPorts() {
  const sockets = [];
  try {
    for (let index = 0; index < 3; index += 1) {
      const socket = createServer();
      sockets.push(socket);
      await new Promise((resolve, reject) => {
        socket.once('error', reject);
        socket.listen(0, '127.0.0.1', resolve);
      });
    }
    return sockets.map(socket => String(socket.address().port));
  } finally {
    await Promise.all(sockets.map(socket => new Promise(resolve => socket.close(resolve))));
  }
}

let interrupted = false;
let activeChild;
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    interrupted = true;
    activeChild?.kill('SIGTERM');
  });
}

async function runSuite(suite, cwd, temporaryDirectory) {
  const [webPort, apiPort, agentPort] = await findPorts();
  if (interrupted) return { status: 'interrupted', checks: checkResults(suite) };
  const passed = new Set();
  let failure;
  let failureLocation;
  const child = spawn(process.execPath, ['scripts/demo-web-analysis.mjs', suite.flag], {
    cwd,
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      LANG: process.env.LANG,
      TMPDIR: temporaryDirectory,
      COREPACK_ENABLE_NETWORK: '0',
      EAA_CHROMIUM_PATH: process.env.EAA_CHROMIUM_PATH,
      EAA_DEMO_WEB_HOST: '127.0.0.1',
      EAA_DEMO_WEB_PORT: webPort,
      EAA_DEMO_API_PORT: apiPort,
      EAA_DEMO_AGENT_PORT: agentPort,
      EAA_OFFLINE_REGRESSION: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  activeChild = child;
  const started = performance.now();
  for (const stream of [child.stdout, child.stderr]) {
    createInterface({ input: stream }).on('line', line => {
      // Only the fixed assertion IDs and diagnostic categories become evidence.
      const marker = /^EAA_OFFLINE_PASS ([a-z0-9-]+)$/.exec(line);
      if (marker && Object.hasOwn(suite.checks, marker[1])) passed.add(marker[1]);
      if (/executable doesn't exist/i.test(line)) failure ??= 'browser-unavailable';
      if (line.includes('Shared contract build failed')) failure ??= 'shared-build-failed';
      if (line.includes('TimeoutError')) failure ??= 'test-timeout';
      if (line.includes('AssertionError')) failure ??= 'assertion-failed';
      const frame = /\/scripts\/demo-web-analysis\.mjs:(\d+):(\d+)\)?$/.exec(line);
      if (frame) failureLocation ??= 'scripts/demo-web-analysis.mjs:' + frame[1] + ':' + frame[2];
    });
  }
  const { exitCode, signal } = await new Promise(resolve => {
    child.once('error', () => { failure = 'process-start-failed'; });
    child.once('close', (exitCode, signal) => resolve({ exitCode, signal }));
  });
  activeChild = undefined;
  const complete = passed.size === Object.keys(suite.checks).length;
  const status = interrupted ? 'interrupted' : exitCode === 0 && complete ? 'pass' : 'fail';
  if (status === 'fail') failure ??= exitCode === 0 ? 'missing-assertion-evidence' : 'nonzero-exit';
  return {
    status,
    exitCode,
    signal,
    failure,
    failureLocation,
    elapsedMs: Math.round(performance.now() - started),
    checks: checkResults(suite, passed, 'not-confirmed'),
  };
}

function checkResults(suite, passed = new Set(), pendingStatus = 'not-run') {
  return Object.entries(suite.checks).map(([id, description]) => ({
    id, description, status: passed.has(id) ? 'pass' : pendingStatus,
  }));
}

const reportRoot = path.join(root, '.local/v1-offline');
mkdirSync(reportRoot, { recursive: true, mode: 0o700 });
const reportDirectory = mkdtempSync(path.join(reportRoot, 'run-'));
const writeReport = (file, result) =>
  writeFileSync(path.join(reportDirectory, file), JSON.stringify(result, null, 2) + '\n', { mode: 0o600 });
const report = {
  schemaVersion: 1,
  startedAt: new Date().toISOString(),
  mode: 'mock',
  realBudget: { model: 0, tool: 0 },
  source: {},
  suites: [],
};
let temporaryDirectory;
let stage = 'source-snapshot';
try {
  report.source = {
    commit: git('rev-parse', 'HEAD').trim(),
    workingTreeDirty: Boolean(git('status', '--porcelain')),
  };
  temporaryDirectory = mkdtempSync(path.join(tmpdir(), 'eaa-v1-'));
  const source = path.join(temporaryDirectory, 'source');
  report.source.snapshotSha256 = copySources(source);

  stage = 'local-dependencies';
  copyDependencies(source);

  stage = 'browser-regression';
  for (const suite of suites) {
    if (interrupted) break;
    console.log('Running ' + suite.flag);
    const result = await runSuite(suite, source, temporaryDirectory);
    report.suites.push({ id: suite.id, ...result });
    console.log(result.status.toUpperCase() + ' ' + suite.flag);
  }
} catch {
  report.error = stage;
  console.error('Offline regression could not complete: ' + stage);
} finally {
  try {
    if (temporaryDirectory) rmSync(temporaryDirectory, { recursive: true, force: true });
  } catch {
    report.error ??= 'temporary-cleanup';
  }
}

report.suites = suites.map(suite => {
  const evidence = suite.id + '.json';
  const result = report.suites.find(item => item.id === suite.id) ??
    { id: suite.id, status: 'not-run', checks: checkResults(suite) };
  writeReport(evidence, { source: report.source, mode: report.mode, flag: suite.flag, ...result });
  return { flag: suite.flag, ...result, evidence };
});
report.finishedAt = new Date().toISOString();
report.status = interrupted ? 'interrupted' :
  !report.error && report.suites.every(suite => suite.status === 'pass') ? 'pass' : 'fail';
writeReport('summary.json', report);
console.log('Evidence: ' + path.join(reportDirectory, 'summary.json'));
process.exitCode = interrupted ? 130 : report.status === 'pass' ? 0 : 1;
