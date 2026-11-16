import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.frotas360.app',
  appName: 'Frotas 360',
  webDir: 'dist',
  server: {
    url: 'https://frotas360.vercel.app',
    cleartext: true
  },
  android: {
    versionCode: 245
  }
};

export default config;
