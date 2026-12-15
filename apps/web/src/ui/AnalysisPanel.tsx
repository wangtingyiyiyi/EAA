import { Icon } from './Icon';
import type { AnalysisBlockInput } from './analysisBlocks';
import type { ExecutionEvent } from './ExecutionTimeline';
import { AnalysisRenderer } from './AnalysisRenderer';
import { ExecutionTimeline } from './ExecutionTimeline';

export function AnalysisPanel({ title, question, blocks, events, onClose, badge, eventSummaryLabel }: {
  title: string; question: string; blocks: AnalysisBlockInput[]; events: ExecutionEvent[]; onClose?: () => void; badge?: string;
  eventSummaryLabel?: string;
}) {
  return <section className="analysis-panel" aria-label="分析结果" tabIndex={0}>
    <header className="analysis-header"><div><span className="analysis-kicker">ANALYSIS WORKSPACE</span><h2>{title}</h2><p>{question}</p></div>
      <div className="analysis-header-actions">{badge && <span className="result-badge">{badge}</span>}
        {onClose && <button type="button" onClick={onClose} className="icon-button" aria-label="关闭分析工作区"><Icon name="close" /></button>}</div>
    </header>
    <div className="analysis-scroll"><AnalysisRenderer blocks={blocks} /><ExecutionTimeline events={events} summaryLabel={eventSummaryLabel} /></div>
  </section>;
}
