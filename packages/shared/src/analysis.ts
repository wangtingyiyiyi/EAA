export const SALES_DEMO_AS_OF = '2026-11-15T20:00:00+08:00';
export const SALES_DEMO_COVERAGE_START = '2024-11-01T00:00:00+08:00';

export const V1_DEMO_ACTOR = 'local-sales-director';

type SalesComparison<Basis extends string> = {
  basis: Basis;
  baselinePeriod: { start: string; endExclusive: string };
  baselineSalesAmount: string;
  salesAmountDelta: string;
  salesRatePercent: string | null;
  baselineTruncated: boolean;
};

export type MonthlySalesComparison = SalesComparison<'previous_month_same_progress'>;
export type EastChinaQuarterAnalysis = {
  region: '华东';
  branch: 'increased' | 'unchanged' | 'no_orders' | 'declined';
  analysisId: string;
  comparison: SalesComparison<'previous_quarter_same_progress'>;
  baselineOrderCount: string;
  breakdown: {
    analysisId: string;
    dimension: 'customer' | 'product';
    contributors: Array<{ entityId: string; entityName: string; currentAmount: string; baselineAmount: string; changeAmount: string }>;
  } | null;
};

export type RegionalSalesRanking = {
  regions: Array<{ regionId: string; regionName: string; salesAmount: string; rank: string }>;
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
    salesAmount: string;
  } & ({ orderCount: string; comparison?: MonthlySalesComparison; ranking?: never; quarter?: never } |
       { ranking: RegionalSalesRanking; orderCount?: never; comparison?: never; quarter?: never } |
       { orderCount: string; quarter: EastChinaQuarterAnalysis; comparison?: never; ranking?: never });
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

const executionPhases = ['understand', 'query_sales', 'rank_regions', 'compare_quarter',
  'decide_breakdown', 'breakdown', 'answer'] as const;
const executionStates = ['running', 'stopping', 'completed', 'cancelled', 'failed'] as const;
const executionStepStates = ['running', 'succeeded', 'failed', 'cancelled'] as const;
export type ExecutionPhase = (typeof executionPhases)[number];
export type ConversationExecution = {
  runId: string;
  state: (typeof executionStates)[number];
  steps: { sequence: number; phase: ExecutionPhase; state: (typeof executionStepStates)[number]; durationMs?: number }[];
};
export type ConversationTurn = {
  requestId: string; question: string; response: AnalysisResponse | null; execution?: ConversationExecution;
};
export type ConversationHistory = {
  conversationId: string; isCurrent: boolean; canStartNew: boolean; turns: ConversationTurn[];
};
export type StopReceipt = { status: 'stopping' | 'settled'; requestId: string };

export function isConversationRequestId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
}
export const isConversationId = isConversationRequestId;

export function parseStopReceipt(value: unknown): StopReceipt | null {
  if (!record(value) || (value.status !== 'stopping' && value.status !== 'settled') ||
      !isConversationRequestId(value.requestId)) return null;
  return { status: value.status, requestId: value.requestId };
}

function parseExecution(value: unknown, response: AnalysisResponse | null): ConversationExecution | null {
  if (!record(value) || typeof value.runId !== 'string' || !runIdPattern.test(value.runId) ||
      !Array.isArray(value.steps) || value.steps.length > 5) return null;
  const state = executionStates.find(candidate => candidate === value.state);
  if (!state) return null;
  if (response) {
    const terminal = response.status === 'completed' ? 'completed'
      : response.error.code === 'ANALYSIS_CANCELLED' ? 'cancelled' : 'failed';
    if (state !== terminal || value.runId !== response.runId) return null;
  } else if (state !== 'running' && state !== 'stopping') {
    return null;
  }
  const steps: ConversationExecution['steps'] = [];
  for (const step of value.steps) {
    if (!record(step) || typeof step.sequence !== 'number' || !Number.isSafeInteger(step.sequence) ||
        step.sequence <= (steps.at(-1)?.sequence ?? 0)) return null;
    const phase = executionPhases.find(candidate => candidate === step.phase);
    const stepState = executionStepStates.find(candidate => candidate === step.state);
    const duration = step.durationMs;
    if (!phase || !stepState || (response && stepState === 'running') ||
        (duration !== undefined && (typeof duration !== 'number' || !Number.isSafeInteger(duration) || duration < 0))) return null;
    steps.push({ sequence: step.sequence, phase, state: stepState,
      ...(duration === undefined ? {} : { durationMs: duration }) });
  }
  return { runId: value.runId, state, steps };
}

export function parseConversationHistory(value: unknown): ConversationHistory | null {
  if (!record(value) || !isConversationId(value.conversationId) || typeof value.isCurrent !== 'boolean' ||
      typeof value.canStartNew !== 'boolean' || !Array.isArray(value.turns)) return null;
  const turns: ConversationTurn[] = [];
  const ids = new Set<string>();
  for (const turn of value.turns) {
    if (!record(turn) || !isConversationRequestId(turn.requestId) || ids.has(turn.requestId) ||
        typeof turn.question !== 'string' || !turn.question.trim() || [...turn.question].length > 1000) return null;
    const response = turn.response === null ? null : parseAnalysisResponse(turn.response);
    if (turn.response !== null && !response) return null;
    const execution = turn.execution === undefined ? undefined : parseExecution(turn.execution, response);
    if (execution === null) return null;
    ids.add(turn.requestId);
    turns.push({ requestId: turn.requestId, question: turn.question, response,
      ...(execution === undefined ? {} : { execution }) });
  }
  const pending = turns.filter(turn => turn.response === null).length;
  if (pending > 1 || (!value.isCurrent && (pending || value.canStartNew)) || (pending && value.canStartNew)) return null;
  return { conversationId: value.conversationId, isCurrent: value.isCurrent, canStartNew: value.canStartNew, turns };
}

function parseComparison<Basis extends string>(value: unknown, periodStart: string, basis: Basis): SalesComparison<Basis> | null {
  if (!record(value) || value.basis !== basis ||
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
    basis, baselinePeriod: { start: value.baselinePeriod.start, endExclusive: value.baselinePeriod.endExclusive },
    baselineSalesAmount: value.baselineSalesAmount, salesAmountDelta: value.salesAmountDelta,
    salesRatePercent: value.salesRatePercent, baselineTruncated: value.baselineTruncated,
  };
}

const cents = (value: string) => BigInt(value.replace('.', ''));

function parseQuarter(value: unknown, analysisId: string, periodStart: string, salesAmount: string, orderCount: string): EastChinaQuarterAnalysis | null {
  if (!record(value) || value.region !== '华东' || value.analysisId !== analysisId ||
      typeof value.baselineOrderCount !== 'string' || !countPattern.test(value.baselineOrderCount)) return null;
  const comparison = parseComparison(value.comparison, periodStart, 'previous_quarter_same_progress');
  if (!comparison || comparison.baselineTruncated) return null;
  const delta = cents(salesAmount) - cents(comparison.baselineSalesAmount);
  if (cents(comparison.salesAmountDelta) !== delta) return null;
  const branch = delta < 0n ? 'declined' : delta > 0n ? 'increased'
    : orderCount === '0' && value.baselineOrderCount === '0' ? 'no_orders' : 'unchanged';
  if (value.branch !== branch) return null;
  let breakdown: EastChinaQuarterAnalysis['breakdown'] = null;
  if (branch === 'declined') {
    const raw = value.breakdown;
    if (!record(raw) || typeof raw.analysisId !== 'string' || !uuidPattern.test(raw.analysisId) ||
        raw.analysisId === analysisId || (raw.dimension !== 'customer' && raw.dimension !== 'product') ||
        !Array.isArray(raw.contributors) || raw.contributors.length < 1 || raw.contributors.length > 5) return null;
    const contributors: NonNullable<EastChinaQuarterAnalysis['breakdown']>['contributors'] = [];
    const ids = new Set<string>();
    let previousChange: bigint | undefined;
    for (const row of raw.contributors) {
      if (!record(row) || typeof row.entityId !== 'string' || !/^[1-9][0-9]{0,18}$/.test(row.entityId) ||
          ids.has(row.entityId) || typeof row.entityName !== 'string' || row.entityName.trim() !== row.entityName ||
          !row.entityName || [...row.entityName].length > 160 || /[\x00-\x1f\x7f]/.test(row.entityName) ||
          typeof row.currentAmount !== 'string' || !amountPattern.test(row.currentAmount) ||
          typeof row.baselineAmount !== 'string' || !amountPattern.test(row.baselineAmount) ||
          typeof row.changeAmount !== 'string' || !signedAmountPattern.test(row.changeAmount)) return null;
      const change = cents(row.changeAmount);
      if (change >= 0n || change !== cents(row.currentAmount) - cents(row.baselineAmount) ||
          (previousChange !== undefined && change < previousChange)) return null;
      previousChange = change;
      ids.add(row.entityId);
      contributors.push({ entityId: row.entityId, entityName: row.entityName, currentAmount: row.currentAmount,
        baselineAmount: row.baselineAmount, changeAmount: row.changeAmount });
    }
    breakdown = { analysisId: raw.analysisId, dimension: raw.dimension, contributors };
  } else if (value.breakdown !== null) return null;
  return { region: '华东', branch, analysisId, comparison, baselineOrderCount: value.baselineOrderCount, breakdown };
}

function parseRanking(value: unknown, salesAmount: string): RegionalSalesRanking | null {
  if (!record(value) || !Array.isArray(value.regions) || value.regions.length > 200) return null;
  const regions: RegionalSalesRanking['regions'] = [];
  const ids = new Set<string>();
  let previousAmount: bigint | undefined;
  let previousId = 0n;
  let total = 0n;
  let rank = 0;
  for (const row of value.regions) {
    if (!record(row) || typeof row.regionId !== 'string' || !/^[1-9][0-9]{0,18}$/.test(row.regionId) ||
        ids.has(row.regionId) || typeof row.regionName !== 'string' || !row.regionName ||
        row.regionName.trim() !== row.regionName || [...row.regionName].length > 80 || /[\x00-\x1f\x7f]/.test(row.regionName) ||
        typeof row.salesAmount !== 'string' || !amountPattern.test(row.salesAmount)) return null;
    const id = BigInt(row.regionId);
    const amount = BigInt(row.salesAmount.replace('.', ''));
    if (id > 9223372036854775807n ||
        (previousAmount !== undefined && (amount < previousAmount || amount === previousAmount && id <= previousId))) return null;
    if (previousAmount !== amount) rank += 1;
    if (row.rank !== String(rank)) return null;
    ids.add(row.regionId);
    total += amount;
    previousAmount = amount;
    previousId = id;
    regions.push({ regionId: row.regionId, regionName: row.regionName, salesAmount: row.salesAmount, rank: row.rank });
  }
  return total === BigInt(salesAmount.replace('.', '')) ? { regions } : null;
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
      !record(value.result) || !Array.isArray(value.steps)) return null;
  const { analysisId, currency, timezone, period, analysisAsOf, salesAmount, orderCount } = value.result;
  if (typeof analysisId !== 'string' || !uuidPattern.test(analysisId) || currency !== 'CNY' ||
      timezone !== 'Asia/Shanghai' || !record(period) || !timestamp(period.start) ||
      !timestamp(period.endExclusive) || Date.parse(period.start) >= Date.parse(period.endExclusive) ||
      (analysisAsOf !== undefined && (!timestamp(analysisAsOf) || Date.parse(period.endExclusive) > Date.parse(analysisAsOf))) ||
      typeof salesAmount !== 'string' || !amountPattern.test(salesAmount)) return null;
  let details: { ranking: RegionalSalesRanking; quarter?: never } |
    { orderCount: string; comparison?: MonthlySalesComparison; quarter?: never } |
    { orderCount: string; quarter: EastChinaQuarterAnalysis };
  if (value.result.quarter !== undefined) {
    if (!analysisAsOf || value.result.ranking !== undefined || value.result.comparison !== undefined ||
        typeof orderCount !== 'string' || !countPattern.test(orderCount)) return null;
    const quarter = parseQuarter(value.result.quarter, analysisId, period.start, salesAmount, orderCount);
    if (!quarter) return null;
    details = { orderCount, quarter };
  } else if (value.result.ranking !== undefined) {
    const ranking = parseRanking(value.result.ranking, salesAmount);
    if (!ranking || !analysisAsOf || orderCount !== undefined || value.result.comparison !== undefined) return null;
    details = { ranking };
  } else {
    if (typeof orderCount !== 'string' || !countPattern.test(orderCount)) return null;
    const comparison = value.result.comparison === undefined ? undefined
      : parseComparison(value.result.comparison, period.start, 'previous_month_same_progress');
    if (comparison === null || comparison && !analysisAsOf) return null;
    details = { orderCount, ...(comparison === undefined ? {} : { comparison }) };
  }
  if (value.steps.length !== (details.quarter?.branch === 'declined' ? 5 : 3)) return null;
  const steps: AnalysisStep[] = [];
  for (const [index, step] of value.steps.entries()) {
    const kind = index % 2 === 1 ? 'tool' : 'model';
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
      salesAmount, ...details,
    },
    steps,
  };
}
