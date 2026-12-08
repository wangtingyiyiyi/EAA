export interface AgentHealth {
  service: 'agent';
  status: 'ok';
}

export interface ApiHealth {
  service: 'api';
  status: 'ok';
}

export type SystemHealth = {
  service: 'api';
  status: 'ok';
  agent: AgentHealth;
} | {
  service: 'api';
  status: 'degraded';
  agent: { status: 'unavailable' };
};

export type * from './sales.js';
export { parseOverview } from './overview.js';
export type { OverviewResponse, OverviewSection } from './overview.js';

export { isConversationId, isConversationRequestId, parseAnalysisResponse, parseConversationHistory, parseStopReceipt, SALES_DEMO_AS_OF, SALES_DEMO_COVERAGE_START, V1_DEMO_ACTOR } from './analysis.js';
export type { AnalysisResponse, AnalysisStep, ConversationExecution, ConversationHistory, ConversationTurn, MonthlySalesComparison, RegionalSalesRanking } from './analysis.js';
