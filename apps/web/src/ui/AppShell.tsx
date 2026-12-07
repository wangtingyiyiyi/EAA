import type { ReactNode } from 'react';
import { ConfigProvider, Tag } from 'antd';
import { appTheme } from './theme';

export function AppShell({ children, analysisOpen = false, mode = null, activePage = 'analysis' }: {
  children: ReactNode; analysisOpen?: boolean; mode?: 'mock' | 'real' | null; activePage?: 'analysis' | 'preview' | 'examples' | 'system';
}) {
  return <ConfigProvider theme={appTheme}><div className="app-shell">
    <header className="topbar">
      <a className="brand" href="/" aria-label="经营分析工作台首页">
        <span className="brand-mark" aria-hidden="true">EA</span>
        <span><strong>经营分析工作台</strong><small>Enterprise Analytics Agent</small></span>
      </a>
      <div className="topbar-meta">
        {activePage !== 'examples' && <a className="topbar-link" href="/example">问题示例</a>}
        <a className="topbar-link" href="/sys" aria-current={activePage === 'system' ? 'page' : undefined}>服务诊断</a>
        <Tag bordered={false} color={mode === 'mock' ? 'gold' : 'green'}>{mode === 'mock' ? '模拟数据' : '本地环境'}</Tag>
      </div>
    </header>
    <div className="shell-body">
      <nav className="light-nav" aria-label="主导航">
        <a className="nav-item" href="/" aria-label="分析对话" title="分析对话" aria-current={activePage === 'analysis' ? 'page' : undefined}>✦</a>
        <a className="nav-item" href="/example" aria-label="问题示例" title="问题示例" aria-current={activePage === 'examples' ? 'page' : undefined}>≡</a>
        <a className="nav-item" href="/preview" aria-label="组件预览" title="组件预览" aria-current={activePage === 'preview' ? 'page' : undefined}>▦</a>
        <a className="nav-item" href="/sys" aria-label="服务诊断" title="服务诊断" aria-current={activePage === 'system' ? 'page' : undefined}>⚙</a>
      </nav>
      <main className={analysisOpen ? 'shell-content shell-content--analysis' : 'shell-content'}>{children}</main>
    </div>
  </div></ConfigProvider>;
}
