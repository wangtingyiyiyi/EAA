import type { ThemeConfig } from 'antd';

export const appTheme: ThemeConfig = {
  token: {
    colorPrimary: '#176B57', colorInfo: '#176B57', colorText: '#17231F', colorTextSecondary: '#63716B',
    colorBgLayout: '#F4F7F5', colorBorder: '#DDE5E1', borderRadius: 8, borderRadiusLG: 12, fontSize: 14,
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
    controlHeight: 40,
  },
  components: { Button: { primaryShadow: 'none', fontWeight: 600 }, Input: { activeShadow: '0 0 0 3px rgba(23, 107, 87, 0.12)' } },
};
