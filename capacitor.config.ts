import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'io.github.m4hdisa.tune',
  appName: 'tune',
  webDir: 'dist',
  backgroundColor: '#0b0b0c',
  android: {
    backgroundColor: '#0b0b0c',
    // let the WebView keep playing audio while the app is in the background
    allowMixedContent: false,
  },
  server: {
    androidScheme: 'https',
  },
};

export default config;
