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

export { parseAnalysisResponse, SALES_DEMO_AS_OF, SALES_DEMO_COVERAGE_START } from './analysis.js';
export type { AnalysisResponse, AnalysisStep } from './analysis.js';
