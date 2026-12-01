export const SALES_DEMO_AS_OF = '2026-11-15T20:00:00+08:00';
export const SALES_DEMO_COVERAGE_START = '2024-11-01T00:00:00+08:00';

export const V1_DEMO_ACTOR = 'local-sales-director';

export type MonthlySalesComparison = {
  basis: 'previous_month_same_progress';
  baselinePeriod: { start: string; endExclusive: string };
  baselineSalesAmount: string;
  salesAmountDelta: string;
  salesRatePercent: string | null;
  baselineTruncated: boolean;
};

export type AnalysisStep = { sequence: number; kind: 'model' | 'tool'; latencyMs: number };

export type AnalysisResponse = {
  status: 'completed';
  runId: string;
  mode: 'mock' | 'real';
  answer: string;
  result: {
    analysisId: string;
    currency: 'CNY';
    timezone: 'Asia/Shanghai';
    period: { start: string; endExclusive: string };
    analysisAsOf?: string;
    comparison?: MonthlySalesComparison;
    salesAmount: string;
    orderCount: string;
  };
  steps: AnalysisStep[];
} | {
  status: 'error';
  runId: string | null;
  error: { code: string; message: string };
};

const runIdPattern = /^run_[a-f0-9]{32}$/;
const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const amountPattern = /^(0|[1-9][0-9]*)\.[0-9]{2}$/;
const countPattern = /^(0|[1-9][0-9]*)$/;
const signedAmountPattern = /^-?(0|[1-9][0-9]*)\.[0-9]{2}$/;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function timestamp(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value)
    && Number.isFinite(Date.parse(value));
}

export type ConversationTurn = { requestId: string; question: string; response: AnalysisResponse | null };
export type ConversationHistory = { turns: ConversationTurn[] };

export function isConversationRequestId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
}

export function parseConversationHistory(value: unknown): ConversationHistory | null {
  if (!record(value) || !Array.isArray(value.turns)) return null;
  const turns: ConversationTurn[] = [];
  const ids = new Set<string>();
  for (const turn of value.turns) {
    if (!record(turn) || !isConversationRequestId(turn.requestId) || ids.has(turn.requestId) ||
        typeof turn.question !== 'string' || !turn.question.trim() || [...turn.question].length > 1000) return null;
    const response = turn.response === null ? null : parseAnalysisResponse(turn.response);
    if (turn.response !== null && !response) return null;
    ids.add(turn.requestId);
    turns.push({ requestId: turn.requestId, question: turn.question, response });
  }
  return { turns };
}

function parseComparison(value: unknown, periodStart: string): MonthlySalesComparison | null {
  if (!record(value) || value.basis !== 'previous_month_same_progress' ||
      !record(value.baselinePeriod) || !timestamp(value.baselinePeriod.start) ||
      !timestamp(value.baselinePeriod.endExclusive) ||
      Date.parse(value.baselinePeriod.start) >= Date.parse(value.baselinePeriod.endExclusive) ||
      Date.parse(value.baselinePeriod.endExclusive) > Date.parse(periodStart) ||
      typeof value.baselineSalesAmount !== 'string' || !amountPattern.test(value.baselineSalesAmount) ||
      typeof value.salesAmountDelta !== 'string' || !signedAmountPattern.test(value.salesAmountDelta) ||
      (value.salesRatePercent !== null && (typeof value.salesRatePercent !== 'string' || !signedAmountPattern.test(value.salesRatePercent))) ||
      (value.baselineSalesAmount === '0.00') !== (value.salesRatePercent === null) ||
      typeof value.baselineTruncated !== 'boolean') return null;
  return {
    basis: value.basis, baselinePeriod: { start: value.baselinePeriod.start, endExclusive: value.baselinePeriod.endExclusive },
    baselineSalesAmount: value.baselineSalesAmount, salesAmountDelta: value.salesAmountDelta,
    salesRatePercent: value.salesRatePercent, baselineTruncated: value.baselineTruncated,
  };
}

export function parseAnalysisResponse(value: unknown): AnalysisResponse | null {
  if (!record(value)) return null;
  const runId = typeof value.runId === 'string' && runIdPattern.test(value.runId) ? value.runId : null;
  if (value.status === 'error' && record(value.error) &&
      typeof value.error.code === 'string' && /^[A-Z_]{1,64}$/.test(value.error.code) &&
      typeof value.error.message === 'string' && value.error.message.length <= 200) {
    return { status: 'error', runId, error: { code: value.error.code, message: value.error.message } };
  }
  if (value.status !== 'completed' || runId === null || (value.mode !== 'mock' && value.mode !== 'real') ||
      typeof value.answer !== 'string' || !value.answer || value.answer.length > 500 ||
      !record(value.result) || !Array.isArray(value.steps) || value.steps.length !== 3) return null;
  const { analysisId, currency, timezone, period, analysisAsOf, salesAmount, orderCount } = value.result;
  if (typeof analysisId !== 'string' || !uuidPattern.test(analysisId) || currency !== 'CNY' ||
      timezone !== 'Asia/Shanghai' || !record(period) || !timestamp(period.start) ||
      !timestamp(period.endExclusive) || Date.parse(period.start) >= Date.parse(period.endExclusive) ||
      (analysisAsOf !== undefined && (!timestamp(analysisAsOf) || Date.parse(period.endExclusive) > Date.parse(analysisAsOf))) ||
      typeof salesAmount !== 'string' || !amountPattern.test(salesAmount) ||
      typeof orderCount !== 'string' || !countPattern.test(orderCount)) return null;
  const comparison = value.result.comparison === undefined ? undefined : parseComparison(value.result.comparison, period.start);
  if (comparison === null || comparison && !analysisAsOf) return null;
  const steps: AnalysisStep[] = [];
  for (const [index, step] of value.steps.entries()) {
    const kind = index === 1 ? 'tool' : 'model';
    if (!record(step) || step.kind !== kind ||
        typeof step.sequence !== 'number' || !Number.isSafeInteger(step.sequence) ||
        step.sequence <= (steps.at(-1)?.sequence ?? 0) ||
        typeof step.latencyMs !== 'number' || !Number.isSafeInteger(step.latencyMs) || step.latencyMs < 0) return null;
    steps.push({ kind, sequence: step.sequence, latencyMs: step.latencyMs });
  }
  return {
    status: 'completed', runId, mode: value.mode, answer: value.answer,
    result: {
      analysisId, currency, timezone, period: { start: period.start, endExclusive: period.endExclusive },
      ...(analysisAsOf === undefined ? {} : { analysisAsOf }),
      ...(comparison === undefined ? {} : { comparison }),
      salesAmount, orderCount,
    },
    steps,
  };
}
