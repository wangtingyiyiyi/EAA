import express from 'express';
import { timingSafeEqual } from 'node:crypto';
import { registerWebAnalysis, type WebAnalysisOptions } from './web-analysis.js';
import { createOverviewReader } from './sales/overview.js';
import type {
  ApiHealth, DimensionResult, RegionRankingToolResult, SalesMetricsResult, SalesToolError, SystemHealth,
} from '@eaa/shared';

export type SalesHttpGatewayOptions = {
  bearerToken?: string;
  requestTimeoutMs: number;
  getSalesMetrics?: (value: unknown) => Promise<SalesMetricsResult | SalesToolError>;
  rankRegions?: (value: unknown) => Promise<RegionRankingToolResult | SalesToolError>;
  compareEastChina?: (value: unknown) => Promise<SalesMetricsResult | SalesToolError>;
  breakdownEastChina?: (value: unknown) => Promise<DimensionResult | SalesToolError>;
};

function validBearer(header: string | undefined, expected: string): boolean {
  if (!header?.startsWith('Bearer ')) return false;
  const supplied = Buffer.from(header.slice('Bearer '.length));
  const trusted = Buffer.from(expected);
  return supplied.length === trusted.length && timingSafeEqual(supplied, trusted);
}

function businessStatus(error: SalesToolError): number {
  if (error.code === 'FORBIDDEN') return 403;
  if (error.code === 'QUERY_TIMEOUT') return 504;
  if (['COVERAGE_UNKNOWN', 'RECONCILIATION_FAILED', 'DATA_SOURCE_UNAVAILABLE'].includes(error.code)) {
    return 503;
  }
  return 400;
}

const unavailable = {
  status: 'error', code: 'SERVICE_UNAVAILABLE', message: 'Service unavailable.',
} as const;

const gatewayTimeout = {
  status: 'error', code: 'GATEWAY_TIMEOUT', message: 'Gateway request timed out.',
} as const;

type GatewayDeadline = Promise<null>;

export function createApp(
  agentBaseUrl: string,
  timeoutMs: number,
  salesGateway: SalesHttpGatewayOptions = { requestTimeoutMs: 12000 },
  webAnalysis?: WebAnalysisOptions,
) {
  const app = express();
  app.disable('x-powered-by');
  app.get('/api/health', (_req, res) => {
    res.json({ service: 'api', status: 'ok' } satisfies ApiHealth);
  });
  app.get('/api/health/system', async (_req, res) => {
    // The timeout covers both response headers and body consumption.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const upstream = await fetch(new URL('/health', agentBaseUrl), {
        signal: controller.signal,
        redirect: 'error',
      });
      if (!upstream.ok) throw new Error('Agent HTTP failure');
      const body: unknown = await upstream.json();
      if (!body || typeof body !== 'object' ||
          !('service' in body) || body.service !== 'agent' ||
          !('status' in body) || body.status !== 'ok') {
        throw new Error('Invalid agent health contract');
      }
      res.json({ service: 'api', status: 'ok', agent: { service: 'agent', status: 'ok' } } satisfies SystemHealth);
    } catch {
      res.status(503).json({ service: 'api', status: 'degraded', agent: { status: 'unavailable' } } satisfies SystemHealth);
    } finally {
      clearTimeout(timer);
    }
  });
  registerWebAnalysis(app, agentBaseUrl, webAnalysis,
    webAnalysis?.v1Daily && salesGateway.bearerToken?.trim() ? createOverviewReader(salesGateway) : undefined);
  for (const [path, execute] of [
    ['/internal/tools/get_sales_metrics', salesGateway.getSalesMetrics],
    ['/internal/tools/rank_regions', salesGateway.rankRegions],
    ['/internal/tools/compare_east_china_sales', salesGateway.compareEastChina],
    ['/internal/tools/breakdown_east_china_sales', salesGateway.breakdownEastChina],
  ] as const) {
    app.post(path, (req, res, next) => {
      if (!salesGateway.bearerToken?.trim() || !execute) {
        res.status(503).json(unavailable);
        return;
      }
      if (!validBearer(req.get('authorization'), salesGateway.bearerToken)) {
        res.status(401).json({ status: 'error', code: 'UNAUTHORIZED', message: 'Unauthorized.' });
        return;
      }
      next();
    }, (req, res, next) => {
      if (!req.is('application/json')) {
        res.status(415).json({
          status: 'error', code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Content-Type must be application/json.',
        });
        return;
      }
      next();
    }, (_req, res, next) => {
      let resolveDeadline: (value: null) => void = () => {};
      const deadline: GatewayDeadline = new Promise(resolve => { resolveDeadline = resolve; });
      const timer = setTimeout(() => {
        resolveDeadline(null);
        if (!res.headersSent) {
          res.set('connection', 'close');
          res.status(504).json(gatewayTimeout);
        }
      }, salesGateway.requestTimeoutMs);
      res.locals.salesGatewayDeadline = deadline;
      const clearDeadline = () => clearTimeout(timer);
      res.once('finish', clearDeadline);
      res.once('close', clearDeadline);
      next();
    }, express.json({ limit: '16kb', strict: true }), async (req, res) => {
      try {
        const work = Promise.resolve().then(async () => execute!(req.body));
        const deadline = res.locals.salesGatewayDeadline as GatewayDeadline;
        const result = await Promise.race([work, deadline]);
        if (result === null) {
          // The response is bounded; the Repository transaction retains its independent DB deadline.
          void work.catch(() => {});
          if (!res.headersSent) res.status(504).json(gatewayTimeout);
          return;
        }
        res.status(result.status === 'ok' ? 200 : businessStatus(result)).json(result);
      } catch {
        if (!res.headersSent) res.status(503).json(unavailable);
      }
    });
  }
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (res.headersSent) return;
    const status = typeof error === 'object' && error !== null && 'status' in error
      && typeof error.status === 'number' && error.status === 413 ? 413 : 400;
    res.status(status).json({
      status: 'error', code: status === 413 ? 'PAYLOAD_TOO_LARGE' : 'INVALID_JSON',
      message: status === 413 ? 'Request body is too large.' : 'Request body must be valid JSON.',
    });
  });
  return app;
}
