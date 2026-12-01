import { useEffect, useRef } from 'react';
import type { ECharts } from 'echarts/core';
import type { ChartBlock as ChartData, EvidenceBlock as EvidenceData, InsightBlock as InsightData, MetricBlock as MetricData, NoticeBlock as NoticeData, TableBlock as TableData } from './analysisBlocks';

export function MetricBlock({ block }: { block: MetricData }) {
  return <section className="analysis-block metric-block" aria-label={block.title ?? '核心指标'}>
    {block.title && <h3>{block.title}</h3>}
    <div className="metric-grid">{block.items.map(item => <div className="metric-item" key={item.label}>
      <span>{item.label}</span><strong>{item.value} {item.unit && <small>{item.unit}</small>}</strong>{item.detail && <p>{item.detail}</p>}
    </div>)}</div><small className="source-label">数据依据：{block.sourceLabel}</small>
  </section>;
}

export function ChartBlock({ block }: { block: ChartData }) {
  const element = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!element.current) return;
    let chart: ECharts | undefined;
    let disposed = false;
    const resize = () => chart?.resize();
    void Promise.all([import('echarts/core'), import('echarts/charts'), import('echarts/components'), import('echarts/renderers')])
      .then(([core, charts, components, renderers]) => {
        if (disposed || !element.current) return;
        core.use([block.variant === 'bar' ? charts.BarChart : charts.LineChart, components.GridComponent, components.TooltipComponent, renderers.CanvasRenderer]);
        chart = core.init(element.current);
        chart.setOption({
          animationDuration: 180, grid: { left: 42, right: 18, top: 22, bottom: 32 },
          tooltip: { trigger: 'axis', valueFormatter: (value: unknown) => `${String(value)}${block.unit ?? ''}` },
          xAxis: { type: 'category', data: block.points.map(point => point.label), boundaryGap: block.variant === 'bar', axisLine: { lineStyle: { color: '#C9D5CF' } } },
          yAxis: { type: 'value', name: block.unit, splitLine: { lineStyle: { color: '#E8EEEB' } } },
          series: block.variant === 'bar'
            ? [{ type: 'bar', data: block.points.map(point => point.value), barMaxWidth: 90, itemStyle: { color: '#176B57' } }]
            : [{ type: 'line', data: block.points.map(point => point.value), smooth: true, symbolSize: 7,
                lineStyle: { width: 3, color: '#176B57' }, itemStyle: { color: '#176B57' }, areaStyle: { color: 'rgba(23,107,87,.08)' } }],
        });
        window.addEventListener('resize', resize);
      }).catch(() => { /* Text alternative remains available if the chart module fails. */ });
    return () => { disposed = true; window.removeEventListener('resize', resize); chart?.dispose(); };
  }, [block]);
  return <section className="analysis-block chart-block">
    <div className="block-heading"><h3>{block.title}</h3><span>{block.unit}</span></div>
    <div ref={element} className="controlled-chart" role="img"
      aria-label={`${block.title}。${block.points.map(point => `${point.label} ${point.value}${block.unit ?? ''}`).join('，')}`} />
    <small className="source-label">数据依据：{block.sourceLabel}</small>
  </section>;
}

export function TableBlock({ block }: { block: TableData }) {
  return <section className="analysis-block table-block"><h3>{block.title}</h3><div className="table-scroll"><table><thead><tr>
    {block.columns.map(column => <th key={column.key} className={column.align === 'right' ? 'align-right' : ''}>{column.label}</th>)}
  </tr></thead><tbody>{block.rows.map((row, index) => <tr key={index}>{block.columns.map(column =>
    <td key={column.key} className={column.align === 'right' ? 'align-right' : ''}>{row[column.key] ?? '—'}</td>)}
  </tr>)}</tbody></table></div><small className="source-label">数据依据：{block.sourceLabel}</small></section>;
}

export function InsightBlock({ block }: { block: InsightData }) {
  return <section className="analysis-block insight-block"><span className="block-kicker">洞察</span><h3>{block.title}</h3>
    <p>{block.body}</p><small>依据：{block.evidenceLabel}</small></section>;
}

export function EvidenceBlock({ block }: { block: EvidenceData }) {
  return <section className="analysis-block evidence-block"><h3>{block.title ?? '口径与证据'}</h3>
    <dl>{block.items.map(item => <div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}</dl></section>;
}

export function NoticeBlock({ block }: { block: NoticeData }) {
  return <section className={`analysis-block notice-block notice-block--${block.tone}`} role={block.tone === 'error' ? 'alert' : 'note'}>
    <strong>{block.title}</strong><p>{block.body}</p></section>;
}
