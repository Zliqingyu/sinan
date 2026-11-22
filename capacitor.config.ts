import type { CapacitorConfig } from '@capacitor/cli';

/**
 * 手机 App 只是客户端：web 资源打包进 APK，第一次启动让用户填电脑上的 hub 地址。
 * 用 https://localhost 作为 WebView 源，hub 那边已放行这个源的 CORS。
 */
const config: CapacitorConfig = {
  appId: 'app.sinan.mobile',
  appName: '司南',
  webDir: 'dist',
  android: {
    allowMixedContent: true, // 局域网 hub 是 http://
    backgroundColor: '#0b0b0c',
  },
  ios: {
    contentInset: 'always',
  },
  server: {
    androidScheme: 'https',
  },
};

export default config;
