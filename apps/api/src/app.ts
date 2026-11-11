import express from 'express';
import type { ApiHealth, SystemHealth } from '@eaa/shared';

export function createApp(agentBaseUrl: string, timeoutMs: number) {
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
  return app;
}
