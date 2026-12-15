import { useContext, useMemo } from 'react';
import type { ChartBlock as ChartData, EvidenceBlock as EvidenceData, InsightBlock as InsightData, MetricBlock as MetricData, NoticeBlock as NoticeData, TableBlock as TableData } from './analysisBlocks';
import { Icon } from './Icon';
import { fontFamily, PaletteContext } from './theme';
import { useChart } from './useChart';

export function MetricBlock({ block, band = false }: { block: MetricData; band?: boolean }) {
  const wide = band && block.items.some(item => item.value.length > 14);
  const source = <small className="source-label">数据依据：{block.sourceLabel}</small>;
  return <section className="analysis-block metric-block" aria-label={block.title ?? '核心指标'}>
    {!band && <div className="block-heading">
      {block.title && <h3>{block.title}</h3>}
      {source}
    </div>}
    <div className={wide ? 'metric-grid metric-grid--wide' : 'metric-grid'}>{block.items.map((item, index) => {
      const direction = item.value.startsWith('-') ? 'negative' : item.value.startsWith('+') ? 'positive' : undefined;
      return <div className="metric-item" key={item.label}>
        <span>{item.label}</span>
        <strong className={direction}>{direction === 'positive'
          ? <>+<span>{item.value.slice(1)}</span></> : item.value} {item.unit && <small>{item.unit}</small>}</strong>
        {item.detail && <p>{item.detail}</p>}
        {band && index === 0 && source}
      </div>;
    })}</div>
  </section>;
}

const decimal = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 6 });
function chartOptions(block: ChartData, palette: React.ContextType<typeof PaletteContext>) {
  const bar = block.variant === 'bar';
  const comparison = bar && block.points.length === 2 && block.unit === '元';
  const axisLabel = { fontSize: 12, color: palette.muted, hideOverlap: true };
  const label = { show: !comparison, position: 'top', fontSize: 12, color: palette.text,
    formatter: ({ value }: { value: number }) => decimal.format(value) };
  const colors = palette.series;
  return {
    animation: false, textStyle: { fontFamily },
    grid: { left: bar ? 42 : 36, right: bar ? 12 : 32, top: comparison ? 12 : 28, bottom: 28 },
    tooltip: { trigger: 'axis', confine: true, backgroundColor: palette.raised, borderColor: palette.border,
      textStyle: { color: palette.text, fontFamily, fontSize: 14 },
      axisPointer: { lineStyle: { color: palette.muted } },
      valueFormatter: (value: number) => decimal.format(value) + (block.unit ?? '') },
    xAxis: { type: 'category', data: block.points.map(point => point.label), boundaryGap: bar,
      axisLabel: { ...axisLabel, margin: 12 }, axisTick: { show: false }, axisLine: { show: false } },
    yAxis: { type: 'value', scale: !bar,
      axisLabel: { ...axisLabel, formatter: (value: number) => decimal.format(value) + (block.unit ?? '') },
      splitNumber: comparison ? 2 : 5,
      splitLine: { lineStyle: { color: palette.border, type: comparison || !bar ? 'solid' : 'dashed' } } },
    series: [bar ? {
      type: 'bar', barMaxWidth: comparison ? 76 : 60, label, labelLayout: { hideOverlap: true },
      data: block.points.map(({ value }, index) => ({ value, itemStyle: {
        color: colors[(comparison ? 2 * index : index) % colors.length], borderRadius: [5, 5, 0, 0],
      } })),
    } : {
      type: 'line', data: block.points.map(point => point.value), smooth: true, symbol: 'circle', symbolSize: 7,
      lineStyle: { width: 2, color: colors[0] }, itemStyle: { color: colors[1] },
      areaStyle: { color: colors[0], opacity: 0.08 }, label, labelLayout: { hideOverlap: true },
    }],
  };
}

export function ChartBlock({ block }: { block: ChartData }) {
  const palette = useContext(PaletteContext);
  const options = useMemo(() => chartOptions(block, palette), [block, palette]);
  const { element, failed } = useChart(options);
  const values = block.points.map(point => point.label + ' ' + decimal.format(point.value) + (block.unit ?? '')).join('，');
  return <section className="analysis-block chart-block">
    <div className="block-heading"><h3>{block.title}</h3><span>{block.unit}</span></div>
    <div ref={element} className="controlled-chart" role="img" hidden={failed} aria-label={block.title + '。' + values} />
    {failed && <p role="status">图表暂时无法显示。{values}</p>}
    <small className="source-label">数据依据：{block.sourceLabel}</small>
  </section>;
}

export function TableBlock({ block, seriesDots = false }: { block: TableData; seriesDots?: boolean }) {
  const { series } = useContext(PaletteContext);
  return <section className="analysis-block table-block"><h3>{block.title}</h3>
    <div className="table-scroll" tabIndex={0} role="group" aria-label={block.title}>
      <table><thead><tr>{block.columns.map(column =>
        <th scope="col" key={column.key} className={column.align === 'right' ? 'align-right' : ''}>{column.label}</th>
      )}</tr></thead>
      <tbody>{block.rows.map((row, index) => <tr key={index}>{block.columns.map((column, i) => {
        const value = Object.hasOwn(row, column.key) ? row[column.key] : undefined;
        return <td key={column.key} className={column.align === 'right' ? 'align-right' : ''}>
          {seriesDots && i === 0 && <span className="series-dot" aria-hidden="true" style={{ background: series[index % series.length] }} />}
          <span className={value?.startsWith('-¥') ? 'negative' : undefined}>{value || '—'}</span>
        </td>;
      })}</tr>)}</tbody></table>
    </div>
    <small className="source-label">数据依据：{block.sourceLabel}</small>
  </section>;
}

export function InsightBlock({ block }: { block: InsightData }) {
  return <section className="analysis-block insight-block"><span className="block-kicker"><Icon name="star" />洞察</span><h3>{block.title}</h3>
    <p>{block.body}</p><small>依据：{block.evidenceLabel}</small></section>;
}

export function EvidenceBlock({ block }: { block: EvidenceData }) {
  return <section className="analysis-block evidence-block"><h3>{block.title ?? '口径与证据'}</h3>
    <dl>{block.items.map(item => <div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}</dl></section>;
}

export function NoticeBlock({ block }: { block: NoticeData }) {
  return <section className={`analysis-block notice-block notice-block--${block.tone}`} role={block.tone === 'error' ? 'alert' : 'note'}>
    <Icon name={block.tone} /><div><strong>{block.title}</strong><p>{block.body}</p></div></section>;
}
