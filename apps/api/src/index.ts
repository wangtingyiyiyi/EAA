import { fileURLToPath } from 'node:url';
import { createServer, type Server } from 'node:http';
import type { PrismaClient } from '@prisma/client';
import { createApp } from './app.js';
import { createDatabaseClient } from './database.js';
import { createEastChinaSalesGateway, createRegionRankingGateway, createSalesMetricsGateway } from './sales/gateway.js';
import { createSalesRepository } from './sales/repository.js';
import { readWebAnalysisOptions } from './web-analysis.js';

const DEFAULT_AGENT_TIMEOUT_MS = 2000;
const DEFAULT_TOOL_HTTP_TIMEOUT_MS = 12000;

export type ApiRuntimeConfig = {
  host: '127.0.0.1' | '::1';
  port: number;
  agentUrl: string;
  agentTimeoutMs: number;
  toolHttpTimeoutMs: number;
  bearerToken?: string;
  databaseUrl?: string;
};

function integer(value: string | undefined, fallback: number, name: string): number {
  const parsed = Number(value ?? fallback);
  if (!Number.isInteger(parsed)) throw new Error(`Invalid ${name}`);
  return parsed;
}

export function readApiRuntimeConfig(env: NodeJS.ProcessEnv): ApiRuntimeConfig {
  const host = env.API_HOST ?? '127.0.0.1';
  if (host !== '127.0.0.1' && host !== '::1') throw new Error('API_HOST must be a loopback address');
  const port = integer(env.API_PORT, 3001, 'API_PORT');
  if (port < 1 || port > 65535) throw new Error('Invalid API_PORT');
  const agentTimeoutMs = integer(env.AGENT_TIMEOUT_MS, DEFAULT_AGENT_TIMEOUT_MS, 'AGENT_TIMEOUT_MS');
  if (agentTimeoutMs < 1 || agentTimeoutMs > 30000) throw new Error('Invalid AGENT_TIMEOUT_MS');
  const toolHttpTimeoutMs = integer(
    env.INTERNAL_TOOL_HTTP_TIMEOUT_MS, DEFAULT_TOOL_HTTP_TIMEOUT_MS, 'INTERNAL_TOOL_HTTP_TIMEOUT_MS',
  );
  if (toolHttpTimeoutMs < 11000 || toolHttpTimeoutMs > 30000) {
    throw new Error('Invalid INTERNAL_TOOL_HTTP_TIMEOUT_MS');
  }
  const agentUrl = new URL(env.AGENT_BASE_URL ?? 'http://127.0.0.1:8000');
  if (!['http:', 'https:'].includes(agentUrl.protocol)) throw new Error('Invalid AGENT_BASE_URL');
  const bearerToken = env.INTERNAL_TOOL_BEARER_TOKEN?.trim() || undefined;
  if (bearerToken && Buffer.byteLength(bearerToken) < 32) {
    throw new Error('INTERNAL_TOOL_BEARER_TOKEN must contain at least 32 bytes');
  }
  return {
    host, port, agentUrl: agentUrl.href, agentTimeoutMs, toolHttpTimeoutMs,
    bearerToken, databaseUrl: env.DATABASE_URL,
  };
}

export type ApiRuntimeDependencies = {
  createDatabaseClient?: (databaseUrl: string) => PrismaClient;
  log?: (message: string) => void;
};

export type ApiRuntime = {
  server: Server;
  config: ApiRuntimeConfig;
  ready: Promise<void>;
  close: () => Promise<void>;
};

export function startApiRuntime(
  env: NodeJS.ProcessEnv = process.env,
  dependencies: ApiRuntimeDependencies = {},
): ApiRuntime {
  const config = readApiRuntimeConfig(env);
  const webAnalysis = readWebAnalysisOptions(env, config.agentUrl);
  const makeDatabase = dependencies.createDatabaseClient ?? createDatabaseClient;
  let database: PrismaClient | undefined;
  let getSalesMetrics;
  let rankRegions;
  let eastChina;
  if (config.bearerToken) {
    if (!config.databaseUrl) throw new Error('DATABASE_URL is required when the internal tool gateway is enabled');
    database = makeDatabase(config.databaseUrl);
    const repository = createSalesRepository(database);
    getSalesMetrics = createSalesMetricsGateway(repository);
    if (webAnalysis?.v1Daily && (env.ANALYSIS_S03 ?? '1') === '1') {
      rankRegions = createRegionRankingGateway(repository);
    }
    if (webAnalysis?.v1Daily && (env.ANALYSIS_S05 ?? '1') === '1') {
      eastChina = createEastChinaSalesGateway(repository);
    }
  }
  const server = createServer(createApp(config.agentUrl, config.agentTimeoutMs, {
    bearerToken: config.bearerToken,
    requestTimeoutMs: config.toolHttpTimeoutMs,
    getSalesMetrics, rankRegions,
    compareEastChina: eastChina?.compare, breakdownEastChina: eastChina?.breakdown,
  }, webAnalysis));
  server.requestTimeout = config.toolHttpTimeoutMs;
  const ready = new Promise<void>((resolve, reject) => {
    server.once('listening', () => {
      (dependencies.log ?? console.log)(`API listening on ${config.host}:${config.port}`);
      resolve();
    });
    server.once('error', reject);
  });
  server.listen(config.port, config.host);
  let closing: Promise<void> | undefined;
  const close = (): Promise<void> => {
    closing ??= (async () => {
      try {
        await ready;
        if (server.listening) {
          await new Promise<void>((resolve, reject) => {
            server.close(error => error ? reject(error) : resolve());
          });
        }
      } finally {
        await database?.$disconnect();
      }
    })();
    return closing;
  };
  return { server, config, ready, close };
}

async function main(): Promise<void> {
  let runtime: ApiRuntime | undefined;
  try {
    runtime = startApiRuntime();
    let stopping = false;
    for (const signal of ['SIGINT', 'SIGTERM'] as const) {
      process.once(signal, async () => {
        if (stopping) return;
        stopping = true;
        try { await runtime!.close(); }
        catch { process.exitCode = 1; }
      });
    }
    await runtime.ready;
  } catch {
    process.stderr.write('API failed to start.\n');
    process.exitCode = 1;
    await runtime?.close().catch(() => {});
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
