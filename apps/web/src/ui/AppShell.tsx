import { useState, type ReactNode } from 'react';
import { Avatar, ConfigProvider, Tag, Tooltip } from 'antd';
import { appTheme } from './theme';

export function AppShell({
  children, analysisOpen = false, mode = null, activePage = 'analysis', demoDataDescription, demoSalesDirector = false,
}: {
  children: ReactNode; analysisOpen?: boolean; mode?: 'mock' | 'real' | null; activePage?: 'overview' | 'analysis' | 'preview' | 'examples' | 'system';
  demoDataDescription?: string; demoSalesDirector?: boolean;
}) {
  const [showDemoData, setShowDemoData] = useState(false);

  return <ConfigProvider theme={appTheme}><div className="app-shell">
    <header className={demoDataDescription ? 'topbar topbar--demo-context' : 'topbar'}>
      <a className="brand" href="/" aria-label="经营分析工作台首页">
        <span className="brand-mark" aria-hidden="true">EA</span>
        <span><strong>经营分析工作台</strong><small>Enterprise Analytics Agent</small></span>
      </a>
      <nav className="topbar-links" aria-label="页面导航">
        <a className="topbar-link" href="/" aria-current={activePage === 'overview' ? 'page' : undefined}>经营概览</a>
        <a className="topbar-link" href="/chat" aria-current={activePage === 'analysis' ? 'page' : undefined}>分析对话</a>
        {activePage !== 'examples' && <a className="topbar-link" href="/example">问题示例</a>}
        <a className="topbar-link" href="/sys" aria-current={activePage === 'system' ? 'page' : undefined}>服务诊断</a>
      </nav>
      <div className="topbar-meta">
        {demoDataDescription && <Tooltip title={demoDataDescription} placement="bottom" trigger={['hover', 'focus', 'click']}
          open={showDemoData} onOpenChange={setShowDemoData}>
          <button className="demo-data-trigger" type="button" aria-label="演示数据说明" aria-expanded={showDemoData}
            onKeyDown={event => { if (event.key === 'Escape') setShowDemoData(false); }}>
            <span aria-hidden="true">!</span>
          </button>
        </Tooltip>}
        {demoSalesDirector && <div className="demo-account">
          <Avatar size={30} aria-hidden="true">销</Avatar>
          <span className="sr-only">演示账号 · </span>
          <span>销售总监</span>
        </div>}
        <Tag className="topbar-environment" bordered={false} color={mode === 'mock' ? 'gold' : 'green'}>{mode === 'mock' ? '模拟数据' : '本地环境'}</Tag>
      </div>
    </header>
    <div className="shell-body">
      <nav className="light-nav" aria-label="主导航">
        <a className="nav-item" href="/" aria-label="经营概览" title="经营概览" aria-current={activePage === 'overview' ? 'page' : undefined}>▤</a>
        <a className="nav-item" href="/chat" aria-label="分析对话" title="分析对话" aria-current={activePage === 'analysis' ? 'page' : undefined}>✦</a>
        <a className="nav-item" href="/example" aria-label="问题示例" title="问题示例" aria-current={activePage === 'examples' ? 'page' : undefined}>≡</a>
        <a className="nav-item" href="/preview" aria-label="组件预览" title="组件预览" aria-current={activePage === 'preview' ? 'page' : undefined}>▦</a>
        <a className="nav-item" href="/sys" aria-label="服务诊断" title="服务诊断" aria-current={activePage === 'system' ? 'page' : undefined}>⚙</a>
      </nav>
      <main className={analysisOpen ? 'shell-content shell-content--analysis' : 'shell-content'}>{children}</main>
    </div>
  </div></ConfigProvider>;
}
