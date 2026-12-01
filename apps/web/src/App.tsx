import { useRef, useState } from 'react';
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

const demo = import.meta.env.VITE_ANALYSIS_DEMO === '1';
const acceptanceMode = import.meta.env.VITE_ANALYSIS_ACCEPTANCE;
const acceptance = !demo && (acceptanceMode === '1' || acceptanceMode === 's01-b');
const currentExample = '本月销售额是多少？';
const previousExample = '上月有多少订单？';
const fixedExample = '2026年10月的销售额是多少，有多少订单？';
const examples = acceptance
  ? [acceptanceMode === '1' ? fixedExample : currentExample]
  : [currentExample, previousExample];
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
  const separator = amount.indexOf('.');
  return `¥${integer.format(BigInt(amount.slice(0, separator)))}${amount.slice(separator)}`;
}

function resultBlocks(response: Success): AnalysisBlockInput[] {
  const { result, runId } = response;
  return [
    { id: `${runId}-metrics`, type: 'metric', title: '核心指标',
      sourceLabel: response.mode === 'mock' ? '模拟服务返回的已校验结果' : '分析服务返回的已校验结果', items: [
      { label: '已支付销售额', value: formatAmount(result.salesAmount), detail: '币种 CNY' },
      { label: '订单数', value: integer.format(BigInt(result.orderCount)), unit: '笔', detail: '已支付订单' },
    ] },
    { id: `${runId}-evidence`, type: 'evidence', items: [
      { label: '统计期间', value: `${formatDateTime(result.period.start)} 至 ${formatDateTime(result.period.endExclusive)}（不含结束时刻）` },
      ...(result.analysisAsOf ? [{ label: '数据截至', value: `${formatDateTime(result.analysisAsOf)} 北京时间` }] : []),
      { label: '口径', value: '上海时间 · 已支付订单 · CNY' },
      { label: '分析编号', value: result.analysisId },
      { label: 'Run ID', value: runId },
    ] },
  ];
}

function resultEvents(response: Success): ExecutionEvent[] {
  return response.steps.map((step, index) => ({
    id: `${response.runId}-${step.sequence}`,
    label: step.kind === 'tool' ? '查询销售数据' : index === 0 ? '理解问题并选择工具' : '生成并校验回答',
    status: 'succeeded', durationMs: step.latencyMs,
  }));
}

export function App() {
  const [question, setQuestion] = useState('');
  const [pending, setPending] = useState<string | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const input = useRef<TextAreaRef>(null);
  const requestInFlight = useRef(false);
  const current = turns.find(turn => turn.response.runId === selected && turn.response.status === 'completed');

  async function submit() {
    const prompt = question.trim();
    if (!prompt || requestInFlight.current) return;
    requestInFlight.current = true;
    setPending(prompt);
    setSelected(null);
    setQuestion('');
    let result = connectionError;
    try {
      const response = await fetch('/api/analysis', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question: prompt }),
      });
      const parsed = parseAnalysisResponse(await response.json());
      if (parsed && response.ok === (parsed.status === 'completed')) result = parsed;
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
    { id: 'pending-answer', role: 'assistant', content: '正在等待 Agent 返回真实分析结果…', tone: 'waiting' },
  );

  return <AppShell analysisOpen={Boolean(current)} mode={current?.response.status === 'completed' ? current.response.mode : null}>
    <div className="workspace">
      <section className="conversation-pane" aria-label="分析对话">
        <p className="context-banner">演示数据基准 {formatDateTime(SALES_DEMO_AS_OF)} 北京时间。「本月」和「上月」按此解释。</p>
        {demo && <p className="context-banner"><strong>离线演示</strong> · 本页使用模拟模型和销售数据。</p>}
        {acceptance && <p className="context-banner"><strong>真实验收</strong> · 请提交下方验收问题。本次额度仅供一次问答。</p>}
        <div className="conversation-scroll">
          {turns.length === 0 && !pending
            ? <WelcomeScreen prompts={examples} onSelect={prompt => { setQuestion(prompt); input.current?.focus(); }} />
            : <MessageList messages={messages} selectedResultId={selected} onSelectResult={setSelected} />}
        </div>
        <MessageComposer inputRef={input} value={question} busy={pending !== null} onChange={setQuestion} onSubmit={() => void submit()} />
        <details className="diagnostics"><summary>服务诊断</summary><HealthCheck /></details>
      </section>
      {current?.response.status === 'completed' && <AnalysisPanel title="经营分析结果" question={current.question}
        badge={current.response.mode === 'mock' ? '模拟数据' : '可信结果'} blocks={resultBlocks(current.response)}
        events={resultEvents(current.response)} eventSummaryLabel={current.response.mode === 'mock' ? '个模拟运行事件' : undefined}
        onClose={() => setSelected(null)} />}
    </div>
  </AppShell>;
}
