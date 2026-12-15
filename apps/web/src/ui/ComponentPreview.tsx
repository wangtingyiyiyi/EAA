import { AppShell } from './AppShell';
import { AnalysisRenderer } from './AnalysisRenderer';
import { ExecutionTimeline } from './ExecutionTimeline';
import type { AnalysisBlockInput } from './analysisBlocks';

const chartSamples: AnalysisBlockInput[] = [
  { id: 'sample-metrics', type: 'metric', title: '核心指标 · 样例', sourceLabel: '组件预览合成样例，不是生产数据', items: [
    { label: '销售额', value: '¥1,280,000.00', detail: '仅用于检查数字层级' },
    { label: '订单数', value: '196', unit: '笔', detail: '仅用于组件预览' },
  ] },
  { id: 'sample-chart', type: 'chart', title: '月度趋势 · 样例', unit: '万元', sourceLabel: '组件预览合成样例，不是生产数据',
    points: [{ label: '7 月', value: 86 }, { label: '8 月', value: 103 }, { label: '9 月', value: 96 }, { label: '10 月', value: 128 }] },
  { id: 'sample-insight', type: 'insight', title: '十月样例值高于九月',
    body: '这是用于检查长文本、证据提示与视觉层级的合成文案，不代表真实业务结论。', evidenceLabel: '上方组件预览合成序列' },
];
const tableSamples: AnalysisBlockInput[] = [
  { id: 'sample-table', type: 'table', title: '区域贡献 · 样例', sourceLabel: '组件预览合成样例，不是生产数据',
    columns: [{ key: 'region', label: '区域' }, { key: 'amount', label: '销售额', align: 'right' }, { key: 'share', label: '占比', align: 'right' }],
    rows: [{ region: '华东（样例）', amount: '¥520,000', share: '40.6%' }, { region: '华南（样例）', amount: '¥380,000', share: '29.7%' }] },
  { id: 'sample-evidence', type: 'evidence', title: '口径与证据 · 样例', items: [
    { label: '数据状态', value: '合成样例，仅用于 UI 预览' }, { label: '统计口径', value: '非真实口径，不可用于业务判断' }] },
];
const noticeSamples: AnalysisBlockInput[] = [
  { id: 'sample-notice', type: 'notice', tone: 'warning', title: '数据覆盖提示 · 样例', body: '真实结果缺失时，组件只说明限制，不会补造缺失数值。' },
  { id: 'sample-unknown', type: 'future-block', payload: { html: '<b>不会渲染</b>' } },
];

export function ComponentPreview() {
  return <AppShell activePage="preview">
    <section className="preview-page" aria-labelledby="preview-title" tabIndex={0}>
      <header className="preview-intro">
        <span className="result-badge">合成样例</span><h1 id="preview-title">受控分析组件预览</h1>
        <p>本页所有数值和执行事件均为明确标注的合成样例，只用于检查组件、响应式布局和安全降级。</p>
        <a href="/chat">← 返回真实问答入口</a>
      </header>
      <div className="preview-columns">
        <AnalysisRenderer blocks={chartSamples} />
        <div>
          <AnalysisRenderer blocks={tableSamples} />
          <ExecutionTimeline expanded summaryLabel="个预览事件" events={[
            { id: 'preview-1', label: '理解样例问题', status: 'succeeded', durationMs: 312, detail: '组件预览事件，不是 Agent Trace' },
            { id: 'preview-2', label: '读取样例数据', status: 'partial', durationMs: 428, detail: '用于检查部分完成状态' },
          ]} />
          <AnalysisRenderer blocks={noticeSamples} />
        </div>
      </div>
    </section>
  </AppShell>;
}
