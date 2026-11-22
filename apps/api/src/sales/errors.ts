import type { SalesToolError, SalesToolErrorCode, SalesToolName } from '@eaa/shared';

const messages: Record<SalesToolErrorCode, string> = {
  INVALID_ARGUMENT: 'Invalid sales analysis argument.',
  INVALID_SCOPE: 'Invalid sales analysis scope.',
  FORBIDDEN: 'Sales analysis is not authorized.',
  INCOMPARABLE_PERIODS: 'The periods do not match the trusted comparison rule.',
  COVERAGE_INSUFFICIENT: 'The requested period is not fully covered.',
  COVERAGE_UNKNOWN: 'Dataset coverage is unknown.',
  RECONCILIATION_FAILED: 'Sales totals could not be reconciled.',
  DATA_SOURCE_UNAVAILABLE: 'The sales data source is unavailable.',
  QUERY_TIMEOUT: 'The sales query timed out.',
};

/** Public messages come exclusively from the fixed catalog, never from a driver exception. */
export class SalesAnalysisError extends Error {
  readonly code: SalesToolErrorCode;
  constructor(code: SalesToolErrorCode) {
    super(messages[code]);
    this.name = 'SalesAnalysisError';
    this.code = code;
  }
}

export function toSalesToolError(
  error: unknown,
  tool: SalesToolName,
  analysisId: string | null = null,
): SalesToolError {
  const code = error instanceof SalesAnalysisError
    ? error.code : 'DATA_SOURCE_UNAVAILABLE';
  return {
    status: 'error', tool, code, message: messages[code], analysisId,
    retryable: code === 'QUERY_TIMEOUT' || code === 'DATA_SOURCE_UNAVAILABLE',
  };
}
