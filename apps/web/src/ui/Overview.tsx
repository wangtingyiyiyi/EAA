import { useEffect, useState } from 'react';
import { parseOverview, SALES_DEMO_AS_OF, type OverviewResponse, type OverviewSection, type Period } from '@eaa/shared';
import { formatAmount, formatCount, formatDateTime } from '../formatSales';
import { Icon } from './Icon';
import { AppShell } from './AppShell';
import { ChartBlock, EvidenceBlock, MetricBlock, NoticeBlock, TableBlock } from './BlockComponents';

const mock = import.meta.env.VITE_ANALYSIS_DEMO === '1';
const daily = import.meta.env.VITE_ANALYSIS_V1_DAILY === '1';
const endpoint = '/api/v1/conversation';
const loadError = { status: 'error', reason: 'unavailable' } as const;
const unavailable: OverviewResponse = { metrics: loadError, ranking: loadError };
const periodLabel = (period: Period) =>
  `${formatDateTime(period.start)} 至 ${formatDateTime(period.endExclusive)}（不含结束时刻）`;
const reasonLabel: Record<Extract<OverviewSection<unknown>, { status: 'error' }>['reason'], string> = {
  unavailable: '销售数据暂不可用，请稍后重试。',
  timeout: '读取销售数据超时，请重试。',
  invalid: '销售数据未通过一致性校验，请重试。',
};

async function loadOverview(signal: AbortSignal): Promise<OverviewResponse> {
  const session = await fetch(endpoint + '/session', { method: 'POST', signal });
  if (session.status !== 204) return unavailable;
  const response = await fetch(endpoint + '/overview', { cache: 'no-store', signal });
  return response.ok ? parseOverview(await response.json()) ?? unavailable : unavailable;
}

export function Overview() {
  const [data, setData] = useState<OverviewResponse | null>(daily ? null : unavailable);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!daily) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      controller.abort();
      const error = { status: 'error', reason: 'timeout' } as const;
      setData({ metrics: error, ranking: error });
    }, 35_000);
    void loadOverview(controller.signal)
      .then(result => { if (!controller.signal.aborted) setData(result); })
      .catch(() => { if (!controller.signal.aborted) setData(unavailable); })
      .finally(() => window.clearTimeout(timeout));
    return () => { controller.abort(); window.clearTimeout(timeout); };
  }, [attempt]);

  const metrics = data?.metrics.status === 'ok' ? data.metrics.result : null;
  const ranking = data?.ranking.status === 'ok' ? data.ranking.result : null;
  const context = metrics?.context ?? ranking?.context;
  const rate = metrics?.change.salesRatePercent;
  const source = mock ? '模拟销售工具结果' : '已核对的销售工具结果';
  const demoDate = formatDateTime(context?.analysisAsOf ?? SALES_DEMO_AS_OF);

  return <AppShell activePage="overview" mode={mock ? 'mock' : null} demoSalesDirector={daily}
    demoDataDescription={`演示数据基准 ${demoDate} 北京时间。`}>
    <section className="overview-page" aria-labelledby="overview-title" tabIndex={0}>
      <div className="overview-content">
        <header className="overview-heading">
          <div>
            <h1 id="overview-title">经营概览</h1>
            <p>演示数据基准 {demoDate} 北京时间</p>
          </div>
          <a className="overview-chat-link" href="/chat"><Icon name="star" />进入问答<Icon name="arrow" size={16} /></a>
        </header>
        {!data && <div role="status" className="overview-loading">正在读取销售数据…
          <div className="conversation-skeleton" aria-hidden="true"><span /><span /><span /></div>
        </div>}
        {data && (data.metrics.status === 'error' || data.ranking.status === 'error') && daily &&
          <div className="overview-retry"><button type="button" onClick={() => {
            setData(null);
            setAttempt(value => value + 1);
          }}>重试加载</button></div>}
        {metrics && <MetricBlock band block={{
          id: 'overview-metrics', type: 'metric', title: '本月核心指标', sourceLabel: source,
          items: [
            { label: '本月已支付销售额', value: formatAmount(metrics.current.salesAmount) },
            { label: '本月订单数', value: formatCount(metrics.current.orderCount), unit: '笔' },
            { label: '销售额较上月同期', value: rate == null ? '不可计算' : `${Number(rate) > 0 ? '+' : ''}${rate}%`,
              detail: `上月同期 ${formatAmount(metrics.baseline.salesAmount)}${rate == null ? ' · 对比期销售额为零' : ''}` },
          ],
        }} />}
        {data?.metrics.status === 'error' && <NoticeBlock block={{ id: 'overview-metrics-error', type: 'notice',
          tone: 'error', title: '本月核心指标暂不可用', body: reasonLabel[data.metrics.reason] }} />}
        {ranking && ranking.regions.length > 0 && <div className="overview-regions">
          <ChartBlock block={{ id: 'overview-ranking', type: 'chart', variant: 'bar', title: '本月各区销售额',
            unit: '万元', sourceLabel: source, points: ranking.regions.map(region =>
              ({ label: region.regionName, value: Number(region.salesAmount) / 10_000 })) }} />
          <TableBlock seriesDots block={{ id: 'overview-region-table', type: 'table', title: '区域明细', sourceLabel: source,
            columns: [{ key: 'name', label: '区域' }, { key: 'amount', label: '已支付销售额', align: 'right' }],
            rows: ranking.regions.map(region => ({ name: region.regionName, amount: formatAmount(region.salesAmount) })),
          }} />
        </div>}
        {ranking && ranking.regions.length === 0 && <NoticeBlock block={{ id: 'overview-no-regions', type: 'notice',
          tone: 'info', title: '暂无区域数据', body: '当前统计期间没有可展示的区域。' }} />}
        {data?.ranking.status === 'error' && <NoticeBlock block={{ id: 'overview-ranking-error', type: 'notice',
          tone: 'error', title: '区域销售额暂不可用', body: reasonLabel[data.ranking.reason] }} />}
        {context && <EvidenceBlock block={{ id: 'overview-evidence', type: 'evidence', title: '统计口径', items: [
          { label: '本月统计期间', value: periodLabel(context.currentPeriod) },
          ...(metrics ? [{ label: '上月同期', value: periodLabel(metrics.context.baselinePeriod) }] : []),
          { label: '口径', value: '北京时间 · 全部区域 · 已支付订单 · CNY' },
        ] }} />}
      </div>
    </section>
  </AppShell>;
}
