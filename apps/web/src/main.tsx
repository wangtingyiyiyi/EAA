import './ui/theme';
import { StrictMode, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import { isConversationId } from '@eaa/shared';
import { App } from './App';
import { AppShell } from './ui/AppShell';
import { ComponentPreview } from './ui/ComponentPreview';
import { Overview } from './ui/Overview';
import { QuestionExamples } from './ui/QuestionExamples';
import { SystemDiagnostics } from './ui/SystemDiagnostics';
import 'antd/dist/reset.css';
import './style.css';

const url = new URL(window.location.href);
if (url.pathname === '/' && url.searchParams.get('preview') === 'components') {
  url.pathname = '/preview';
  url.searchParams.delete('preview');
  window.history.replaceState(window.history.state, '', url);
}

const pages: Partial<Record<string, ComponentType>> = {
  '/': Overview,
  '/preview': ComponentPreview,
  '/example': QuestionExamples,
  '/sys': SystemDiagnostics,
};
const pathname = url.pathname.replace(/\/$/, '') || '/';
const Page = pages[pathname];
const chat = /^\/chat(?:\/([^/]+))?$/.exec(pathname);
const conversationId = chat?.[1];
const validChat = chat && (!conversationId ||
  (isConversationId(conversationId) && import.meta.env.VITE_ANALYSIS_V1_DAILY === '1'));
const content = Page ? <Page /> : validChat ? <App conversationId={conversationId} />
  : <AppShell><section className="conversation-empty">
    <h1>未找到页面或对话</h1><a href="/chat">返回问答工作台</a>
  </section></AppShell>;
createRoot(document.getElementById('root')!).render(<StrictMode>{content}</StrictMode>);
