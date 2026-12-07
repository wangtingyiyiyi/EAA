import { StrictMode, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { ComponentPreview } from './ui/ComponentPreview';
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
  '/preview': ComponentPreview,
  '/example': QuestionExamples,
  '/sys': SystemDiagnostics,
};
const Page = pages[url.pathname.replace(/\/$/, '')] ?? App;
createRoot(document.getElementById('root')!).render(<StrictMode><Page /></StrictMode>);
