import { createContext } from 'react';
import { theme, type ThemeConfig } from 'antd';

const palettes = {
  light: {
    canvas: '#FAFAFB', rail: '#FFFFFF', surface: '#FFFFFF', raised: '#F3F4F7', border: '#E4E7EC',
    text: '#101828', secondary: '#475467', muted: '#606B80', primary: '#5555CC', accent: '#4D46C5',
    selected: '#EFEEFF', positive: '#08774B', negative: '#B42336', warning: '#8A5100', control: '#858B99',
    composer: '#FFFFFF', series: ['#5555CC', '#7069DB', '#8983E6', '#A49FEB', '#BBB8F4'],
  },
  dark: {
    canvas: '#101012', rail: '#131315', surface: '#18181B', raised: '#232327', border: '#303036',
    text: '#F2F2F5', secondary: '#B4B4BD', muted: '#A2A2AF', primary: '#5B5BD6', accent: '#A6A6FF',
    selected: '#27273E', positive: '#70D6AA', negative: '#FF969C', warning: '#E7BF76', control: '#747481',
    composer: '#1D1D21', series: ['#6663F4', '#8582F8', '#9D9BF7', '#B0AFF5', '#C8C7FA'],
  },
};
export type Mode = keyof typeof palettes;
export const PaletteContext = createContext(palettes.light);
export const fontFamily = 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
const key = 'eaa-theme';
export const systemDark = window.matchMedia('(prefers-color-scheme: dark)');

function preference(): Mode | null {
  try {
    const value = localStorage.getItem(key);
    if (value === 'light' || value === 'dark') return value;
  } catch { /* Private browsing may deny storage. */ }
  return null;
}

export const savedMode = preference();
export const systemMode = (): Mode => systemDark.matches ? 'dark' : 'light';

export function applyTheme(mode: Mode, remember = false) {
  const root = document.documentElement;
  root.dataset.theme = mode;
  root.style.colorScheme = mode;
  root.style.setProperty('--font', fontFamily);
  for (const [name, value] of Object.entries(palettes[mode])) {
    if (typeof value === 'string') root.style.setProperty('--' + name, value);
  }
  if (remember) {
    try { localStorage.setItem(key, mode); } catch { /* Keep this page's selection. */ }
  }
}

function makeTheme(mode: Mode) {
  const p = palettes[mode];
  const config: ThemeConfig = {
    algorithm: mode === 'dark' ? theme.darkAlgorithm : theme.defaultAlgorithm,
    token: {
      colorPrimary: p.primary, colorInfo: p.accent, colorSuccess: p.positive, colorWarning: p.warning,
      colorError: p.negative, colorText: p.text, colorTextSecondary: p.secondary, colorTextPlaceholder: p.muted,
      colorBgContainer: p.surface, colorBgLayout: p.canvas, colorBgElevated: p.raised,
      colorBorder: p.control, colorBorderSecondary: p.border, colorTextDisabled: p.muted,
      borderRadius: 8, borderRadiusLG: 10, fontFamily, fontSize: 14, fontSizeLG: 14, fontWeightStrong: 600,
    },
    components: {
      Button: { primaryShadow: 'none', fontWeight: 500, colorPrimary: p.primary },
      Input: { activeShadow: 'none' },
      Tooltip: { colorBgSpotlight: p.raised, colorTextLightSolid: p.text },
      Card: { headerFontSize: 14 },
    },
  };
  return { palette: p, config };
}

export const themes = { light: makeTheme('light'), dark: makeTheme('dark') };
applyTheme(savedMode ?? systemMode());
