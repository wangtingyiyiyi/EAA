import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { ComponentPreview } from './ui/ComponentPreview';
import 'antd/dist/reset.css';
import './style.css';

const preview = new URLSearchParams(window.location.search).get('preview') === 'components';
createRoot(document.getElementById('root')!).render(<StrictMode>{preview ? <ComponentPreview /> : <App />}</StrictMode>);
