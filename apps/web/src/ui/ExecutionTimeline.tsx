export type ExecutionEvent = {
  id: string; label: string; status: 'waiting' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'partial';
  durationMs?: number; detail?: string;
};

const statusLabel: Record<ExecutionEvent['status'], string> = {
  waiting: '等待', running: '执行中', succeeded: '已完成', failed: '失败', cancelled: '已取消', partial: '部分完成',
};

export function ExecutionTimeline({ events, summaryLabel = '个真实事件', expanded }: {
  events: ExecutionEvent[]; summaryLabel?: string; expanded?: boolean;
}) {
  if (events.length === 0) return null;
  return <details className="execution-timeline" open={expanded || undefined}>
    <summary><strong>执行记录</strong> <span>{events.length} {summaryLabel}</span></summary>
    <ol>{events.map(event => <li key={event.id} className={`execution-step execution-step--${event.status}`}>
      <span className="execution-marker" aria-hidden="true" />
      <div><strong>{event.label}</strong>{event.detail && <p>{event.detail}</p>}</div>
      <span className="execution-status">{statusLabel[event.status]}{event.durationMs === undefined ? '' : ` · ${event.durationMs} ms`}</span>
    </li>)}</ol>
  </details>;
}
