import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { ComponentPreview } from './ui/ComponentPreview';
import 'antd/dist/reset.css';
import './style.css';

const url = new URL(window.location.href);
if (url.pathname === '/' && url.searchParams.get('preview') === 'components') {
  url.pathname = '/preview';
  url.searchParams.delete('preview');
  window.history.replaceState(window.history.state, '', url);
}

const preview = url.pathname === '/preview' || url.pathname === '/preview/';
createRoot(document.getElementById('root')!).render(<StrictMode>{preview ? <ComponentPreview /> : <App />}</StrictMode>);
