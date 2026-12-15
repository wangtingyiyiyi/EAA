import { useEffect, useState, type ReactNode } from 'react';
import { ConfigProvider, Tooltip } from 'antd';
import { applyTheme, PaletteContext, savedMode, systemDark, systemMode, themes } from './theme';
import { BrandMark, Icon } from './Icon';

const pages = [
  ['overview', '/', '经营概览'], ['analysis', '/chat', '分析对话'], ['examples', '/example', '问题示例'],
  ['system', '/sys', '服务诊断'], ['preview', '/preview', '组件预览'],
] as const;
const mobile = window.matchMedia('(max-width: 720px)');

export function AppShell({
  children, analysisOpen = false, mode = null, activePage, demoDataDescription, demoSalesDirector = false,
}: {
  children: ReactNode; analysisOpen?: boolean; mode?: 'mock' | 'real' | null; activePage?: typeof pages[number][0];
  demoDataDescription?: string; demoSalesDirector?: boolean;
}) {
  const [description, setDescription] = useState<'hidden' | 'visible' | 'pinned'>('hidden');
  const [compact, setCompact] = useState(mobile.matches);
  const [choice, setChoice] = useState(savedMode);
  const [system, setSystem] = useState(systemMode);
  const current = choice ?? system;
  const next = current === 'light' ? 'dark' : 'light';
  const { config, palette } = themes[current];
  const mock = mode === 'mock' || import.meta.env.VITE_ANALYSIS_DEMO === '1';

  useEffect(() => {
    const resize = () => setCompact(mobile.matches);
    const follow = () => {
      if (!choice) {
        applyTheme(systemMode());
        setSystem(systemMode());
      }
    };
    mobile.addEventListener('change', resize);
    systemDark.addEventListener('change', follow);
    return () => {
      mobile.removeEventListener('change', resize);
      systemDark.removeEventListener('change', follow);
    };
  }, [choice]);

  useEffect(() => {
    if (description === 'hidden') return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDescription('hidden');
    };
    document.addEventListener('keydown', dismiss);
    return () => document.removeEventListener('keydown', dismiss);
  }, [description]);

  return <PaletteContext.Provider value={palette}><ConfigProvider theme={config}>
    <div className="app-shell">
      <header className="rail">
        <a className="brand" href="/" aria-label="经营分析工作台首页"><BrandMark />EAA</a>
        <nav aria-label={compact ? '页面导航' : '主导航'}>
          {pages.map(([key, href, title]) => <a key={key} href={href} className={'nav-item nav-' + key}
            aria-current={activePage === key ? 'page' : undefined} aria-label={title} title={title}>
            <Icon name={key} size={20} /><span>{title}</span>
          </a>)}
        </nav>
        {demoSalesDirector && <div className="demo-account">
          <span className="account-avatar" aria-hidden="true">销</span>
          <div><span>销售总监</span><small>演示账号</small></div>
        </div>}
      </header>
      <div className="topbar">
        <span className="workspace-name"><Icon name="list" size={22} />经营分析工作台</span>
        <span className="topbar-environment">{mock ? '模拟数据' : '本地环境'}</span>
        {demoDataDescription && <Tooltip title={demoDataDescription} placement="bottom" trigger={[]} open={description !== 'hidden'}>
          <button className="icon-button" type="button" aria-label="演示数据说明" aria-expanded={description !== 'hidden'}
            onMouseEnter={() => { if (description !== 'pinned') setDescription('visible'); }}
            onMouseLeave={() => { if (description !== 'pinned') setDescription('hidden'); }}
            onFocus={() => setDescription('visible')} onBlur={() => setDescription('hidden')}
            onClick={() => setDescription(description === 'pinned' ? 'hidden' : 'pinned')}>
            <Icon name="info" />
          </button>
        </Tooltip>}
        <button className="icon-button" type="button" aria-label={next === 'dark' ? '切换到深色主题' : '切换到浅色主题'}
          onClick={() => { applyTheme(next, true); setChoice(next); }}>
          <Icon name={next === 'dark' ? 'moon' : 'sun'} />
        </button>
      </div>
      <main className={analysisOpen ? 'shell-content shell-content--analysis' : 'shell-content'}>{children}</main>
    </div>
  </ConfigProvider></PaletteContext.Provider>;
}
