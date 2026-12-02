import { useEffect, useRef, useState } from 'react';
import { parseAnalysisResponse, SALES_DEMO_AS_OF, type AnalysisResponse } from '@eaa/shared';
import type { TextAreaRef } from 'antd/es/input/TextArea';
import { HealthCheck } from './HealthCheck';
import { AppShell } from './ui/AppShell';
import { AnalysisPanel } from './ui/AnalysisPanel';
import type { AnalysisBlockInput } from './ui/analysisBlocks';
import type { ConversationMessage } from './ui/MessageList';
import { MessageList } from './ui/MessageList';
import { MessageComposer } from './ui/MessageComposer';
import type { ExecutionEvent } from './ui/ExecutionTimeline';
import { WelcomeScreen } from './ui/WelcomeScreen';
import { useDailyConversation } from './useDailyConversation';

const demo = import.meta.env.VITE_ANALYSIS_DEMO === '1';
const v1Demo = import.meta.env.VITE_ANALYSIS_V1_DEMO === '1';
const v1Daily = import.meta.env.VITE_ANALYSIS_V1_DAILY === '1';
const acceptanceMode = import.meta.env.VITE_ANALYSIS_ACCEPTANCE;
const acceptance = !demo && !v1Daily && (acceptanceMode === '1' || acceptanceMode === 's01-b');
const currentExample = '本月销售额是多少？';
const previousExample = '上月有多少订单？';
const comparisonExample = '本月销售额比上月增长多少？';
const rankingExamples = v1Daily && import.meta.env.VITE_ANALYSIS_S03 === '1' ? ['本月哪个区域销售额最低？'] : [];
const fixedExample = '2026年10月的销售额是多少，有多少订单？';
const examples = acceptance
  ? [acceptanceMode === '1' ? fixedExample : currentExample]
  : [currentExample, v1Demo || v1Daily ? comparisonExample : previousExample, ...rankingExamples];
type Success = Extract<AnalysisResponse, { status: 'completed' }>;
type Turn = { question: string; response: AnalysisResponse };

const dateTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'short', hourCycle: 'h23',
});
const formatDateTime = (value: string) => dateTime.format(new Date(value));
const integer = new Intl.NumberFormat('zh-CN');
const connectionError: AnalysisResponse = {
  status: 'error', runId: null,
  error: { code: 'ANALYSIS_FAILED', message: '未能取得分析结果，请检查服务状态。' },
};

function formatAmount(amount: string) {
  const negative = amount.startsWith('-');
  const absolute = negative ? amount.slice(1) : amount;
  const separator = absolute.indexOf('.');
  return `${negative ? '-' : ''}¥${integer.format(BigInt(absolute.slice(0, separator)))}${absolute.slice(separator)}`;
}

function resultBlocks(response: Success): AnalysisBlockInput[] {
  const { result, runId } = response;
  const comparison = result.comparison;
  const evidence: AnalysisBlockInput = {
    id: `${runId}-evidence`, type: 'evidence', items: [
      { label: '统计期间', value: `${formatDateTime(result.period.start)} 至 ${formatDateTime(result.period.endExclusive)}（不含结束时刻）` },
      ...(comparison ? [{
        label: '上月同期',
        value: `${formatDateTime(comparison.baselinePeriod.start)} 至 ${formatDateTime(comparison.baselinePeriod.endExclusive)}（不含结束时刻）`,
      }] : []),
      ...(result.analysisAsOf ? [{ label: '数据截至', value: `${formatDateTime(result.analysisAsOf)} 北京时间` }] : []),
      { label: '口径', value: '上海时间 · 已支付订单 · CNY' },
      { label: '分析编号', value: result.analysisId },
      { label: 'Run ID', value: runId },
    ],
  };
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
        { label: '订单数', value: integer.format(BigInt(result.orderCount)), unit: '笔', detail: '已支付订单' },
      ] },
    evidence,
  ];
  if (comparison) {
    blocks.splice(1, 0,
      { id: `${runId}-comparison`, type: 'metric', title: '同进度环比', sourceLabel: 'Node 销售工具已校验的双期结果',
        items: [
          { label: '上月同期销售额', value: formatAmount(comparison.baselineSalesAmount) },
          { label: '销售额变化', value: formatAmount(comparison.salesAmountDelta) },
          { label: '环比变化率', value: comparison.salesRatePercent === null ? '不适用' : `${comparison.salesRatePercent}%`,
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
  return response.steps.map((step, index) => ({
    id: `${response.runId}-${step.sequence}`,
    label: step.kind === 'tool' ? (response.result.ranking ? '查询区域销售排名' : '查询销售数据') : index === 0 ? '理解问题并选择工具' : '生成并校验回答',
    status: 'succeeded', durationMs: step.latencyMs,
  }));
}

export function App() {
  const [question, setQuestion] = useState('');
  const [legacyPending, setPending] = useState<string | null>(null);
  const [legacyTurns, setTurns] = useState<Turn[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const input = useRef<TextAreaRef>(null);
  const requestInFlight = useRef(false);
  const demoSession = useRef(false);
  const daily = useDailyConversation(v1Daily);
  const turns = v1Daily ? daily.turns.flatMap(turn => turn.response ? [{ question: turn.question, response: turn.response }] : []) : legacyTurns;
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

  const messages: ConversationMessage[] = turns.flatMap(({ question: prompt, response }, index) => [
    { id: `question-${index}`, role: 'user' as const, content: prompt },
    response.status === 'completed'
      ? { id: `answer-${response.runId}`, role: 'assistant' as const, content: response.answer, resultId: response.runId }
      : { id: `feedback-${index}`, role: 'assistant' as const, content: response.error.message,
        tone: response.error.code === 'CLARIFY_MONTH' ? 'default' as const : 'error' as const },
  ]);
  if (pending) messages.push(
    { id: 'pending-question', role: 'user', content: pending },
    { id: 'pending-answer', role: 'assistant', content: v1Daily ? '正在分析，刷新页面可恢复进度…' : '正在等待 Agent 返回真实分析结果…', tone: 'waiting' },
  );

  return <AppShell analysisOpen={Boolean(current)} mode={current?.response.status === 'completed' ? current.response.mode : null}>
    <div className="workspace">
      <section className="conversation-pane" aria-label="分析对话">
        <p className="context-banner">演示数据基准 {formatDateTime(SALES_DEMO_AS_OF)} 北京时间。「本月」和「上月」按此解释。</p>
        {(v1Demo || v1Daily) && <p className="context-banner">演示账号 · 销售总监</p>}
        {demo && <p className="context-banner"><strong>离线演示</strong> · 本页使用模拟模型和销售数据。</p>}
        {acceptance && <p className="context-banner"><strong>真实验收</strong> · 请提交下方验收问题。本次额度仅供一次问答。</p>}
        {v1Daily && daily.notice && <p className="context-banner" role="alert">{daily.notice}</p>}
        <div className="conversation-scroll">
          {v1Daily && !daily.loaded ? (daily.notice ? null : <p role="status">正在恢复当前会话…</p>) : turns.length === 0 && !pending
            ? <WelcomeScreen prompts={examples} onSelect={prompt => { setQuestion(prompt); input.current?.focus(); }} />
            : <MessageList messages={messages} selectedResultId={selected} onSelectResult={setSelected} />}
        </div>
        <MessageComposer inputRef={input} value={question} busy={pending !== null || (v1Daily && (!daily.loaded || daily.needsRecovery))} onChange={setQuestion} onSubmit={() => void submit()} />
        <details className="diagnostics"><summary>服务诊断</summary><HealthCheck /></details>
      </section>
      {current?.response.status === 'completed' && <AnalysisPanel title="经营分析结果" question={current.question}
        badge={current.response.mode === 'mock' ? '模拟数据' : '可信结果'} blocks={resultBlocks(current.response)}
        events={resultEvents(current.response)} eventSummaryLabel={current.response.mode === 'mock' ? '个模拟运行事件' : undefined}
        onClose={() => setSelected(null)} />}
    </div>
  </AppShell>;
}
