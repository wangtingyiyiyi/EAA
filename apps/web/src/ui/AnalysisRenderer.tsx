import type { AnalysisBlockInput } from './analysisBlocks';
import { validateAnalysisBlock } from './analysisBlocks';
import { ChartBlock, EvidenceBlock, InsightBlock, MetricBlock, NoticeBlock, TableBlock } from './BlockComponents';

export function AnalysisRenderer({ blocks }: { blocks: AnalysisBlockInput[] }) {
  if (blocks.length === 0) return <div className="analysis-empty"><strong>没有可展示的结构化结果</strong><p>文字回复仍保留在对话中。</p></div>;
  return <div className="analysis-renderer">{blocks.map((input, index) => {
    const block = validateAnalysisBlock(input);
    if (!block) return <section className="analysis-block notice-block notice-block--warning" role="note" key={`invalid-${index}`}>
      <strong>此内容块暂无法展示</strong><p>类型未知或数据未通过校验。界面不会执行任意配置，也不会自行补全数据。</p>
    </section>;
    switch (block.type) {
      case 'metric': return <MetricBlock block={block} key={block.id} />;
      case 'chart': return <ChartBlock block={block} key={block.id} />;
      case 'table': return <TableBlock block={block} key={block.id} />;
      case 'insight': return <InsightBlock block={block} key={block.id} />;
      case 'evidence': return <EvidenceBlock block={block} key={block.id} />;
      case 'notice': return <NoticeBlock block={block} key={block.id} />;
    }
  })}</div>;
}
