import { parseOverview, type OverviewResponse, type OverviewSection, type SalesToolError } from '@eaa/shared';
import type { SalesHttpGatewayOptions } from '../app.js';

export type OverviewReader = () => Promise<OverviewResponse>;

async function readSection<T extends { status: 'ok' }>(
  execute: (() => Promise<T | SalesToolError>) | undefined, timeoutMs: number,
): Promise<OverviewSection<T>> {
  if (!execute) return { status: 'error', reason: 'unavailable' };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<null>(resolve => { timer = setTimeout(resolve, timeoutMs, null); });
    const result = await Promise.race([Promise.resolve().then(execute), timeout]);
    if (result === null) return { status: 'error', reason: 'timeout' };
    if (result.status === 'error') {
      return { status: 'error', reason: result.code === 'QUERY_TIMEOUT' ? 'timeout' : 'unavailable' };
    }
    return { status: 'ok', result };
  } catch {
    return { status: 'error', reason: 'unavailable' };
  } finally {
    clearTimeout(timer);
  }
}

export function createOverviewReader({ getSalesMetrics, rankRegions, requestTimeoutMs }: SalesHttpGatewayOptions): OverviewReader {
  return async () => {
    const [metrics, ranking] = await Promise.all([
      readSection(getSalesMetrics && (() => getSalesMetrics({ scope: {}, periodIntent: { kind: 'current_month_comparison' } })), requestTimeoutMs),
      readSection(rankRegions && (() => rankRegions({ periodIntent: { kind: 'current_month' } })), requestTimeoutMs),
    ]);
    // Project only the fields rendered by the overview and keep independent section failures.
    return parseOverview({ metrics, ranking })!;
  };
}
