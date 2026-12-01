export type MetricBlock = { id: string; type: 'metric'; title?: string; sourceLabel: string; items: Array<{ label: string; value: string; unit?: string; detail?: string }> };
export type ChartBlock = { id: string; type: 'chart'; title: string; variant?: 'bar'; unit?: string; sourceLabel: string; points: Array<{ label: string; value: number }> };
export type TableBlock = { id: string; type: 'table'; title: string; sourceLabel: string; columns: Array<{ key: string; label: string; align?: 'left' | 'right' }>; rows: Array<Record<string, string>> };
export type InsightBlock = { id: string; type: 'insight'; title: string; body: string; evidenceLabel: string };
export type EvidenceBlock = { id: string; type: 'evidence'; title?: string; items: Array<{ label: string; value: string }> };
export type NoticeBlock = { id: string; type: 'notice'; tone: 'info' | 'warning' | 'error'; title: string; body: string };
export type AnalysisBlock = MetricBlock | ChartBlock | TableBlock | InsightBlock | EvidenceBlock | NoticeBlock;
export type AnalysisBlockInput = AnalysisBlock | ({ id?: unknown; type?: unknown } & Record<string, unknown>);

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function base(value: Record<string, unknown>, type: AnalysisBlock['type']): boolean {
  return value.type === type && text(value.id);
}

export function validateAnalysisBlock(value: AnalysisBlockInput): AnalysisBlock | null {
  if (!record(value) || !text(value.type)) return null;
  const candidate = value as Record<string, unknown>;
  if (base(candidate, 'metric') && text(candidate.sourceLabel) && Array.isArray(candidate.items) && candidate.items.length > 0 &&
      candidate.items.every(item => record(item) && text(item.label) && text(item.value) &&
        (item.unit === undefined || typeof item.unit === 'string') && (item.detail === undefined || typeof item.detail === 'string'))) {
    return value as MetricBlock;
  }
  if (base(candidate, 'chart') && (candidate.variant === undefined || candidate.variant === 'bar') && text(candidate.title) && text(candidate.sourceLabel) && Array.isArray(candidate.points) && candidate.points.length > 0 &&
      candidate.points.every(point => record(point) && text(point.label) && typeof point.value === 'number' && Number.isFinite(point.value))) {
    return value as ChartBlock;
  }
  if (base(candidate, 'table') && text(candidate.title) && text(candidate.sourceLabel) && Array.isArray(candidate.columns) && candidate.columns.length > 0 &&
      candidate.columns.every(column => record(column) && text(column.key) && text(column.label) &&
        (column.align === undefined || column.align === 'left' || column.align === 'right')) &&
      Array.isArray(candidate.rows) && candidate.rows.every(row => record(row) && Object.values(row).every(cell => typeof cell === 'string'))) {
    return value as TableBlock;
  }
  if (base(candidate, 'insight') && text(candidate.title) && text(candidate.body) && text(candidate.evidenceLabel)) return value as InsightBlock;
  if (base(candidate, 'evidence') && Array.isArray(candidate.items) && candidate.items.length > 0 &&
      candidate.items.every(item => record(item) && text(item.label) && text(item.value))) return value as EvidenceBlock;
  if (base(candidate, 'notice') && (candidate.tone === 'info' || candidate.tone === 'warning' || candidate.tone === 'error') &&
      text(candidate.title) && text(candidate.body)) return value as NoticeBlock;
  return null;
}
