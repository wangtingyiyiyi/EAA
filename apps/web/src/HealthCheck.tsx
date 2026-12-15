import { useContext, useMemo, useState } from 'react';
import { Alert, Button, Card, Space, Typography } from 'antd';
import { PaletteContext } from './ui/theme';
import { useChart } from './ui/useChart';
import type { SystemHealth } from '@eaa/shared';

export function HealthCheck() {
  const [health, setHealth] = useState<SystemHealth | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(false);
  const palette = useContext(PaletteContext);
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

  const options = useMemo(() => ({
    animation: false,
    series: [{ type: 'graph', layout: 'none', roam: false, symbolSize: 58, left: 32, right: 32,
      label: { show: true, color: palette.accent, fontSize: 12 }, itemStyle: { color: palette.selected },
      lineStyle: { width: 2, color: palette.primary }, edgeSymbol: ['none', 'arrow'],
      data: [{ name: 'Web', x: 0, y: 0 }, { name: 'Node API', x: 150, y: 0 }, { name: 'Python', x: 300, y: 0 }],
      links: [{ source: 'Web', target: 'Node API' }, { source: 'Node API', target: 'Python' }] }],
  }), [palette]);
  const { element: chartElement, failed } = useChart(options, connected);

  return <>
    <Card title="服务健康检查">
      <Space direction="vertical" size="large" style={{ width: '100%' }}>
        <Typography.Text>点击检查，验证浏览器 → Node API → Python Agent 的实际连接。</Typography.Text>
        <Button type="primary" loading={loading} onClick={() => void checkHealth()}>检查连接</Button>
        {connected && <Alert type="success" showIcon message="Web → Node API → Python Agent 连接正常" />}
        {error && <Alert type="error" showIcon message="连接失败，请检查 Node API 和 Python Agent 是否运行" />}
        {connected && <div ref={chartElement} className="health-chart" aria-label="已验证的服务连接图" />}
        {connected && failed && <p role="status">连接图暂时无法显示。</p>}
        <Typography.Text type="secondary">此检查覆盖 Web、Node API 与 Python 服务的连通性。</Typography.Text>
      </Space>
    </Card>
  </>;
}
