import { useRef, useState, type FormEvent } from 'react';
import { parseAnalysisResponse, type AnalysisResponse } from '@eaa/shared';
import { HealthCheck } from './HealthCheck';

const example = '2026年10月的销售额是多少，有多少订单？';
const demo = import.meta.env.VITE_ANALYSIS_DEMO === '1';
const acceptance = !demo && import.meta.env.VITE_ANALYSIS_ACCEPTANCE === '1';
type Success = Extract<AnalysisResponse, { status: 'completed' }>;
type Turn = { question: string; response: AnalysisResponse };

const date = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'short' });
const integer = new Intl.NumberFormat('zh-CN');
const connectionError: AnalysisResponse = {
  status: 'error', runId: null,
  error: { code: 'ANALYSIS_FAILED', message: '未能取得分析结果，请检查服务状态。' },
};

function formatAmount(amount: string) {
  const separator = amount.indexOf('.');
  return `¥${integer.format(BigInt(amount.slice(0, separator)))}${amount.slice(separator)}`;
}

function AnalysisPanel({ response, question }: { response: Success; question: string }) {
  const { result, runId } = response;
  return <>
    <div className="panel-header">
      <h2>分析结果</h2>
      {response.mode === 'mock' && <span className="mode">模拟数据</span>}
    </div>
    <p className="result-question">{question}</p>
    <div className="metrics">
      <div className="metric"><span>已支付销售额</span><strong>{formatAmount(result.salesAmount)}</strong></div>
      <div className="metric"><span>订单数</span><strong>{integer.format(BigInt(result.orderCount))} <small>笔</small></strong></div>
    </div>
    <dl className="evidence">
      <dt>统计期间</dt>
      <dd>{date.format(new Date(result.period.start))} 至 {date.format(new Date(result.period.endExclusive))}（结束日不含）</dd>
      <dt>口径</dt><dd>上海时间 · 已支付订单 · CNY</dd>
      <dt>分析编号</dt><dd><code>{result.analysisId}</code></dd>
      <dt>Run ID</dt><dd><code>{runId}</code></dd>
    </dl>
    <details className="execution">
      <summary>执行记录</summary>
      <ol>
        {response.steps.map((step, index) => (
          <li key={step.sequence}>
            <span>{step.kind === 'tool' ? '查询销售数据' : index === 0 ? '理解问题并选择工具' : '生成回答'}</span>
            <span>已完成 · {step.latencyMs} ms</span>
          </li>
        ))}
      </ol>
    </details>
  </>;
}

export function App() {
  const [question, setQuestion] = useState('');
  const [pending, setPending] = useState<string | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const requestInFlight = useRef(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const current = turns.find(turn => turn.response.runId === selected && turn.response.status === 'completed');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const prompt = question.trim();
    if (!prompt || requestInFlight.current) return;
    requestInFlight.current = true;
    setPending(prompt);
    setQuestion('');
    let result = connectionError;
    try {
      const response = await fetch('/api/analysis', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: prompt }),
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

  return <main className="workbench">
    <header className="workbench-header">
      <div><h1>经营分析工作台</h1><p>Enterprise Analytics Agent</p></div>
      {demo && <span className="mode">离线演示</span>}
      {acceptance && <span className="mode">真实验收</span>}
    </header>
    {demo && <p className="demo-note">本页使用模拟模型和销售数据。可演示 2026 年 10 月查询，每次启动提供一次完整分析额度。</p>}
    {acceptance && <p className="demo-note">请提交下方固定十月问题。本次额度仅供一次问答。</p>}
    <div className="workspace-grid">
      <section className="panel conversation" aria-labelledby="conversation-title">
        <div className="panel-header"><h2 id="conversation-title">问答</h2></div>
        <div className="conversation-log" role="log" aria-label="问答记录">
          {turns.length === 0 && !pending && (
            <div className="starter">
              <p>查询指定月份的已支付销售额和订单数。</p>
              <button type="button" className="example" onClick={() => { setQuestion(example); input.current?.focus(); }}>{example}</button>
            </div>
          )}
          {turns.map(({ question: prompt, response }, index) => (
            <div className="turn" key={response.runId ?? index}>
              <p className="user-question">{prompt}</p>
              {response.status === 'completed' ? (
                <div className="assistant-answer"><p>{response.answer}</p>
                  <button type="button" className="view-result" onClick={() => setSelected(response.runId)}>查看分析结果</button>
                </div>
              ) : <p className="analysis-error" role="alert">{response.error.message}</p>}
            </div>
          ))}
          {pending && <div className="turn"><p className="user-question">{pending}</p>
            <p className="waiting" role="status">正在等待分析结果…</p>
          </div>}
        </div>
        <form className="composer" onSubmit={submit}>
          <label htmlFor="analysis-question">输入问题</label>
          <textarea id="analysis-question" ref={input} value={question} onChange={event => setQuestion(event.target.value)}
            maxLength={1000} placeholder="例如，2026 年 10 月的销售额和订单数是多少？" rows={3} />
          <button className="submit" type="submit" disabled={pending !== null || !question.trim()}>发送</button>
        </form>
      </section>
      <section className="panel analysis-panel" aria-label="分析结果">
        {current?.response.status === 'completed' ? <AnalysisPanel response={current.response} question={current.question} />
          : <div className="panel-header empty-result"><h2>分析结果</h2><p>查询完成后查看指标、统计期间和执行记录。</p></div>}
      </section>
    </div>
    <details className="diagnostics"><summary>服务诊断</summary><HealthCheck /></details>
  </main>;
}
