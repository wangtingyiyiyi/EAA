import { Card } from 'antd';
import { HealthCheck } from '../HealthCheck';
import { readStopClick } from '../useDailyConversation';
import { AppShell } from './AppShell';

export function SystemDiagnostics() {
  const stopClick = readStopClick();

  return <AppShell activePage="system">
    <section className="system-page" aria-labelledby="system-heading" tabIndex={0}>
      <div className="system-content">
        <h1 id="system-heading">服务诊断</h1>
        <HealthCheck />
        <Card title="本标签页最近一次停止点击">
          {stopClick ? <dl className="stop-diagnostics">
            <div>
              <dt>点击时间</dt>
              <dd><time dateTime={stopClick.clickedAt}>{stopClick.clickedAt}</time></dd>
            </div>
            <div>
              <dt>Run ID</dt>
              <dd><code>{stopClick.runId}</code></dd>
            </div>
          </dl> : <p>暂无停止点击记录。</p>}
        </Card>
      </div>
    </section>
  </AppShell>;
}
