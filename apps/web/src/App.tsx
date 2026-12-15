import { useEffect, useMemo, useRef, useState } from 'react';
import { parseAnalysisResponse, SALES_DEMO_AS_OF, type AnalysisResponse, type ConversationExecution } from '@eaa/shared';
import type { TextAreaRef } from 'antd/es/input/TextArea';
import { questionExamples, showQuarterExamples, showRegionRankingExamples } from './questionExamples';
import { Icon } from './ui/Icon';
import { AppShell } from './ui/AppShell';
import { AnalysisPanel } from './ui/AnalysisPanel';
import type { AnalysisBlockInput } from './ui/analysisBlocks';
import type { ConversationMessage } from './ui/MessageList';
import { MessageList } from './ui/MessageList';
import { MessageComposer } from './ui/MessageComposer';
import type { ExecutionEvent } from './ui/ExecutionTimeline';
import { WelcomeScreen } from './ui/WelcomeScreen';
import { useDailyConversation } from './useDailyConversation';
import { formatAmount, formatCount, formatDateTime } from './formatSales';

const demo = import.meta.env.VITE_ANALYSIS_DEMO === '1';
const v1Demo = import.meta.env.VITE_ANALYSIS_V1_DEMO === '1';
const v1Daily = import.meta.env.VITE_ANALYSIS_V1_DAILY === '1';
const acceptanceMode = import.meta.env.VITE_ANALYSIS_ACCEPTANCE;
const acceptance = !demo && !v1Daily && (acceptanceMode === '1' || acceptanceMode === 's01-b');
const { currentMonth: currentExample, previousMonth: previousExample, exactMonth: fixedExample } = questionExamples.sales.questions;
const comparisonExample = questionExamples.comparison.questions.sameProgress;
const rankingExamples = showRegionRankingExamples ? [questionExamples.ranking.questions.lowestRegion] : [];
const quarterExamples = showQuarterExamples ? [questionExamples.quarter.questions.eastChinaDecline] : [];
const examples = acceptance
  ? [acceptanceMode === '1' ? fixedExample : currentExample]
  : [currentExample, v1Demo || v1Daily ? comparisonExample : previousExample, ...rankingExamples, ...quarterExamples];
type Success = Extract<AnalysisResponse, { status: 'completed' }>;
type Turn = { question: string; response: AnalysisResponse; execution?: ConversationExecution };

const connectionError: AnalysisResponse = {
  status: 'error', runId: null,
  error: { code: 'ANALYSIS_FAILED', message: '未能取得分析结果，请检查服务状态。' },
};

function signed(value: string, display: string) {
  return Number(value) > 0 ? '+' + display : display;
}

function resultBlocks(response: Success): AnalysisBlockInput[] {
  const { result, runId } = response;
  const comparison = result.comparison;
  const quarter = result.quarter;
  const baseline = comparison ?? quarter?.comparison;
  const evidence: AnalysisBlockInput = {
    id: `${runId}-evidence`, type: 'evidence', items: [
      { label: '统计期间', value: `${formatDateTime(result.period.start)} 至 ${formatDateTime(result.period.endExclusive)}（不含结束时刻）` },
      ...(baseline ? [{
        label: quarter ? '上季度同期' : '上月同期',
        value: `${formatDateTime(baseline.baselinePeriod.start)} 至 ${formatDateTime(baseline.baselinePeriod.endExclusive)}（不含结束时刻）`,
      }] : []),
      ...(result.analysisAsOf ? [{ label: '数据截至', value: `${formatDateTime(result.analysisAsOf)} 北京时间` }] : []),
      { label: '口径', value: '上海时间 · 已支付订单 · CNY' },
      { label: '分析编号', value: result.analysisId },
      ...(quarter?.breakdown ? [{ label: '拆解分析编号', value: quarter.breakdown.analysisId }] : []),
      { label: 'Run ID', value: runId },
    ],
  };
  if (quarter) {
    const { comparison, breakdown } = quarter;
    const blocks: AnalysisBlockInput[] = [{
      id: `${runId}-quarter`, type: 'metric', title: '华东季度同期对比',
      sourceLabel: response.mode === 'mock' ? '模拟季度聚合结果' : '已核对的季度销售聚合',
      items: [
        { label: '本季度已支付销售额', value: formatAmount(result.salesAmount), detail: `${result.orderCount} 笔订单` },
        { label: '上季度同期销售额', value: formatAmount(comparison.baselineSalesAmount), detail: `${quarter.baselineOrderCount} 笔订单` },
        { label: '销售额变化', value: signed(comparison.salesAmountDelta, formatAmount(comparison.salesAmountDelta)),
          detail: comparison.salesRatePercent === null ? '对比期销售额为零，变化率不适用' : signed(comparison.salesRatePercent, `${comparison.salesRatePercent}%`) },
      ],
    }];
    if (breakdown) {
      const dimension = breakdown.dimension === 'customer' ? '客户' : '商品';
      blocks.push({
        id: `${runId}-contributors`, type: 'table', title: `${dimension}负向金额贡献`,
        sourceLabel: '展示该维度最多五项主要负向贡献，实际原因仍需业务核实',
        columns: [{ key: 'name', label: dimension }, { key: 'current', label: '本期', align: 'right' },
          { key: 'baseline', label: '上季度同期', align: 'right' }, { key: 'change', label: '变化额', align: 'right' }],
        rows: breakdown.contributors.map(row => ({ name: row.entityName, current: formatAmount(row.currentAmount),
          baseline: formatAmount(row.baselineAmount), change: formatAmount(row.changeAmount) })),
      });
    }
    return [...blocks, evidence];
  }
  if (result.ranking) {
    const regions = result.ranking.regions;
    if (!regions.length) return [
      { id: `${runId}-no-regions`, type: 'notice', tone: 'info', title: '没有可排名的区域',
        body: '当前统计期间没有可展示的区域排名。' },
      evidence,
    ];
    return [
      { id: `${runId}-ranking`, type: 'table', title: '区域销售排名',
        sourceLabel: response.mode === 'mock' ? '模拟区域聚合结果' : '已核对的区域销售聚合', columns: [
          { key: 'rank', label: '名次（从低到高）' },
          { key: 'region', label: '区域' },
          { key: 'amount', label: '已支付销售额', align: 'right' },
        ], rows: regions.map(row => ({ rank: row.rank, region: row.regionName, amount: formatAmount(row.salesAmount) })) },
      { id: `${runId}-region-total`, type: 'metric', title: '区域合计',
        sourceLabel: '已核对同窗口的全公司销售额',
        items: [{ label: '已支付销售额', value: formatAmount(result.salesAmount), detail: '币种 CNY' }] },
      evidence,
    ];
  }
  const blocks: AnalysisBlockInput[] = [
    { id: `${runId}-metrics`, type: 'metric', title: '核心指标',
      sourceLabel: response.mode === 'mock' ? '模拟服务返回的已校验结果' : '分析服务返回的已校验结果', items: [
        { label: '已支付销售额', value: formatAmount(result.salesAmount), detail: '币种 CNY' },
        { label: '订单数', value: formatCount(result.orderCount), unit: '笔', detail: '已支付订单' },
      ] },
    evidence,
  ];
  if (comparison) {
    blocks.splice(1, 0,
      { id: `${runId}-comparison`, type: 'metric', title: '同进度环比', sourceLabel: 'Node 销售工具已校验的双期结果',
        items: [
          { label: '上月同期销售额', value: formatAmount(comparison.baselineSalesAmount) },
          { label: '销售额变化', value: signed(comparison.salesAmountDelta, formatAmount(comparison.salesAmountDelta)) },
          { label: '环比变化率', value: comparison.salesRatePercent === null ? '不适用' : signed(comparison.salesRatePercent, `${comparison.salesRatePercent}%`),
            detail: comparison.salesRatePercent === null ? '上月同期销售额为零' : undefined },
        ] },
      { id: `${runId}-chart`, type: 'chart', variant: 'bar', title: '本期与上月同期', unit: '元',
        sourceLabel: '两侧金额取自同一销售工具响应',
        points: [{ label: '本期', value: Number(result.salesAmount) },
                 { label: '上月同期', value: Number(comparison.baselineSalesAmount) }] },
    );
    if (comparison.baselineTruncated) blocks.push({
      id: `${runId}-truncated`, type: 'notice', tone: 'warning',
      title: '上月同期区间已截断', body: '对比期到上月月末，实际区间见口径与证据。',
    });
  }
  return blocks;
}

function resultEvents(response: Success): ExecutionEvent[] {
  const { quarter, ranking } = response.result;
  return response.steps.map((step, index) => ({
    id: `${response.runId}-${step.sequence}`,
    label: step.kind === 'tool'
      ? (quarter ? (index === 1 ? '核实华东季度销售变化' : '查询负向金额贡献') : ranking ? '查询区域销售排名' : '查询销售数据')
      : index === 0 ? '理解问题并选择工具'
        : quarter?.breakdown && index === 2 ? '依据比较结果选择拆解维度' : '生成并校验回答',
    status: 'succeeded', durationMs: step.latencyMs,
  }));
}

const executionLabels: Record<ConversationExecution['steps'][number]['phase'], string> = {
  understand: '理解问题并选择工具',
  query_sales: '查询销售数据',
  rank_regions: '查询区域销售排名',
  compare_quarter: '核实华东季度销售变化',
  decide_breakdown: '依据比较结果选择拆解维度',
  breakdown: '查询负向金额贡献',
  answer: '生成并校验回答',
};

function liveEvents(execution: ConversationExecution): ExecutionEvent[] {
  return execution.steps.map(step => ({
    id: `${execution.runId}-${step.sequence}`,
    label: executionLabels[step.phase], status: step.state, durationMs: step.durationMs,
  }));
}

export function App({ conversationId }: { conversationId?: string }) {
  const [question, setQuestion] = useState('');
  const [legacyPending, setPending] = useState<string | null>(null);
  const [legacyTurns, setTurns] = useState<Turn[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const pane = useRef<HTMLElement>(null);
  const input = useRef<TextAreaRef>(null);
  const requestInFlight = useRef(false);
  const demoSession = useRef(false);
  const daily = useDailyConversation(v1Daily, conversationId);
  const turns: Turn[] = v1Daily ? daily.turns.flatMap(turn => turn.response
    ? [{ question: turn.question, response: turn.response, ...(turn.execution ? { execution: turn.execution } : {}) }]
    : []) : legacyTurns;
  const pending = v1Daily ? daily.pending : legacyPending;
  useEffect(() => {
    if (v1Daily && daily.loaded) setSelected(daily.latestRunId);
  }, [daily.loaded, daily.latestRunId]);
  const current = turns.find(turn => turn.response.runId === selected && turn.response.status === 'completed');

  async function submit() {
    const prompt = question.trim();
    if (!prompt || requestInFlight.current) return;
    if (v1Daily) {
      if (daily.submit(prompt)) setQuestion('');
      return;
    }
    requestInFlight.current = true;
    setPending(prompt);
    setSelected(null);
    setQuestion('');
    let result = connectionError;
    try {
      if (v1Demo && !demoSession.current) {
        const session = await fetch('/api/demo/session', { method: 'POST' });
        if (session.status !== 204) throw new Error('Demo session unavailable');
        demoSession.current = true;
      }
      const response = await fetch('/api/analysis', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question: prompt }),
      });
      const parsed = parseAnalysisResponse(await response.json());
      if (parsed && response.ok === (parsed.status === 'completed')) {
        result = parsed;
        if (parsed.status === 'error' && parsed.error.code === 'DEMO_SESSION_REQUIRED') demoSession.current = false;
      }
    } catch {
      // A disconnected browser cannot determine whether a run reached the service.
    } finally {
      setTurns(previous => [...previous, { question: prompt, response: result }]);
      if (result.status === 'completed') setSelected(result.runId);
      requestInFlight.current = false;
      setPending(null);
    }
  }

  const messages: ConversationMessage[] = turns.flatMap(({ question: prompt, response, execution }, index) => [
    { id: `question-${index}`, role: 'user' as const, content: prompt },
    response.status === 'completed'
      ? { id: `answer-${response.runId}`, role: 'assistant' as const, content: response.answer, resultId: response.runId,
        events: v1Daily ? execution ? liveEvents(execution) : resultEvents(response) : undefined }
      : { id: `feedback-${index}`, role: 'assistant' as const, content: response.error.message,
        events: execution ? liveEvents(execution) : undefined,
        tone: ['CLARIFY_MONTH', 'CLARIFY_FOLLOW_UP', 'ANALYSIS_CANCELLED'].includes(response.error.code) ? 'default' as const : 'error' as const },
  ]);
  if (pending) messages.push(
    { id: 'pending-question', role: 'user', content: pending },
    { id: 'pending-answer', role: 'assistant',
      content: v1Daily ? (daily.stopping ? '正在停止分析…' : '正在分析，刷新页面可恢复进度…') : '正在等待 Agent 返回真实分析结果…',
      tone: 'waiting', events: daily.execution ? liveEvents(daily.execution) : undefined,
      onStop: daily.execution ? () => void daily.stop() : undefined, stopping: daily.stopping },
  );

  const response = current?.response;
  const blocks = useMemo(() => response?.status === 'completed' ? resultBlocks(response) : [], [response]);
  const idle = !turns.length && !pending && (!v1Daily || !daily.loaded || daily.isCurrent);
  function closeAnalysis() {
    pane.current?.querySelector<HTMLButtonElement>('.result-link[aria-pressed="true"]')?.focus();
    setSelected(null);
  }

  return <AppShell activePage="analysis" analysisOpen={Boolean(current)} mode={current?.response.status === 'completed' ? current.response.mode : null}
    demoDataDescription={`演示数据基准 ${formatDateTime(SALES_DEMO_AS_OF)} 北京时间。「本月」和「上月」按此解释。`}
    demoSalesDirector={v1Demo || v1Daily}>
    <div className="workspace">
      <section ref={pane} className={idle ? 'conversation-pane conversation-pane--idle' : 'conversation-pane'} aria-label="分析对话">
        <header className="conversation-heading">
          <h1>分析对话</h1>
          {v1Daily && <div className="conversation-toolbar" aria-hidden={!daily.loaded || undefined}>
            {!daily.loaded || daily.isCurrent ? <>
              <button type="button" className={daily.loaded ? 'conversation-action' : 'conversation-action conversation-action--reserved'}
                onClick={() => void daily.startNew()}
                disabled={!daily.loaded || !daily.canStartNew || pending !== null || daily.needsRecovery || daily.creating}><Icon name="plus" size={16} />新建对话</button>
              {daily.loaded && (pending ? <span>请先完成或停止当前分析。</span>
                : !daily.canStartNew && <span>请先确认当前分析已安全停止。</span>)}
            </> : <>
              {daily.readOnly && <span>旧对话 · 只读</span>}
              <a href="/chat">返回当前对话</a>
            </>}
          </div>}
        </header>
        <div className="conversation-scroll" role="region" aria-label="问题与对话记录" tabIndex={0}
          aria-busy={v1Daily && (daily.restoreState === 'loading' || daily.restoreState === 'slow')}>
          {demo && <p className="context-banner"><strong>离线演示</strong> · 本页使用模拟模型和销售数据。</p>}
          {acceptance && <p className="context-banner"><strong>真实验收</strong> · 请提交下方验收问题。本次额度仅供一次问答。</p>}
          {v1Daily && daily.notice && <div className="context-banner">
            <p role="alert">{daily.notice}</p>
            {daily.restoreState === 'failed' && <button type="button" className="conversation-action conversation-restore-retry"
              onClick={daily.retryRestore}>重试恢复</button>}
          </div>}
          {v1Daily && !daily.loaded ? (daily.restoreState === 'slow' &&
            <div className="conversation-skeleton" aria-hidden="true"><span /><span /><span /></div>) : turns.length === 0 && !pending
            ? v1Daily && !daily.isCurrent
              ? daily.readOnly && <p className="conversation-empty">该对话没有问答记录。</p>
              : <WelcomeScreen prompts={examples} onSelect={prompt => { setQuestion(prompt); input.current?.focus(); }} />
          : <MessageList messages={messages} selectedResultId={selected} onSelectResult={setSelected}
            eventSummaryLabel={demo ? '个模拟运行事件' : undefined} />}
        </div>
        {(!v1Daily || !daily.loaded || daily.isCurrent) && <MessageComposer inputRef={input} value={question}
          disabled={v1Daily && !daily.loaded}
          busy={pending !== null || (v1Daily && (daily.needsRecovery || daily.creating))}
          onChange={setQuestion} onSubmit={() => void submit()} />}
      </section>
      {current?.response.status === 'completed' && <AnalysisPanel key={current.response.runId} title="经营分析结果" question={current.question}
        badge={current.response.mode === 'mock' ? '模拟数据' : '可信结果'} blocks={blocks}
        events={v1Daily ? [] : resultEvents(current.response)}
        eventSummaryLabel={current.response.mode === 'mock' ? '个模拟运行事件' : undefined}
        onClose={closeAnalysis} />}
    </div>
  </AppShell>;
}
