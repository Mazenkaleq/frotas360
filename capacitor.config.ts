import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.frotas360.app',
  appName: 'Frotas 360',
  webDir: 'dist',
  // Removemos o bloco 'server: { url: ... }' para que o app carregue os arquivos da pasta 'dist' localmente no aparelho
  android: {
    versionCode: 252
  }
};

export default config;
