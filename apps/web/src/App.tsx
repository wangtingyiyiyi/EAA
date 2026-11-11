import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Card, Space, Typography } from 'antd';
import type { ECharts } from 'echarts/core';
import type { SystemHealth } from '@eaa/shared';

export function App() {
  const [health, setHealth] = useState<SystemHealth | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(false);
  const chartElement = useRef<HTMLDivElement>(null);
  const connected = health?.status === 'ok';

  async function checkHealth() {
    setLoading(true);
    setError(false);
    try {
      const response = await fetch('/api/health/system', { signal: AbortSignal.timeout(5000) });
      const body: SystemHealth = await response.json();
      if (!response.ok || body.status !== 'ok' || body.agent.service !== 'agent' || body.agent.status !== 'ok') {
        throw new Error('Service unavailable');
      }
      setHealth(body);
    } catch {
      setHealth(null);
      setError(true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!connected || !chartElement.current) return;
    let disposed = false;
    let chart: ECharts | undefined;
    const resize = () => chart?.resize();
    // Load ECharts only after the actual health request succeeds.
    void Promise.all([import('echarts/core'), import('echarts/charts'), import('echarts/components'), import('echarts/renderers')]).then(([core, charts, components, renderers]) => {
      if (disposed || !chartElement.current) return;
      core.use([charts.GraphChart, components.TooltipComponent, renderers.CanvasRenderer]);
      chart = core.init(chartElement.current);
      chart.setOption({ series: [{ type: 'graph', layout: 'none', roam: false, symbolSize: 58,
        label: { show: true }, lineStyle: { width: 3, color: '#1677ff' }, edgeSymbol: ['none', 'arrow'],
        data: [{ name: 'Web', x: 0, y: 0 }, { name: 'Node API', x: 150, y: 0 }, { name: 'Python', x: 300, y: 0 }],
        links: [{ source: 'Web', target: 'Node API' }, { source: 'Node API', target: 'Python' }] }] });
      window.addEventListener('resize', resize);
    }).catch(() => { /* Health text remains available if the chart cannot load. */ });
    return () => { disposed = true; window.removeEventListener('resize', resize); chart?.dispose(); };
  }, [connected]);

  return <main>
    <Typography.Title>Enterprise Analytics Agent</Typography.Title>
    <Typography.Paragraph>M1.1 本地开发环境 · 连接状态</Typography.Paragraph>
    <Card title="服务健康检查">
      <Space direction="vertical" size="large" style={{ width: '100%' }}>
        <Typography.Text>点击检查，验证浏览器 → Node API → Python Agent 的实际连接。</Typography.Text>
        <Button type="primary" loading={loading} onClick={() => void checkHealth()}>检查连接</Button>
        {connected && <Alert type="success" showIcon message="Web → Node API → Python Agent 连接正常" />}
        {error && <Alert type="error" showIcon message="连接失败，请检查 Node API 和 Python Agent 是否运行" />}
        {connected && <div ref={chartElement} className="health-chart" aria-label="已验证的服务连接图" />}
        <Typography.Text type="secondary">当前仅检查服务连通性。数据库和模型未连接，业务分析尚未实现。</Typography.Text>
      </Space>
    </Card>
  </main>;
}
