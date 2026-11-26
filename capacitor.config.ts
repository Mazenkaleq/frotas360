import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.frotas360.app',
  appName: 'Frotas 360',
  webDir: 'dist',
  // Removemos o bloco 'server: { url: ... }' para que o app carregue os arquivos da pasta 'dist' localmente no aparelho
  android: {
    versionCode: 280
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 2000,
      launchAutoHide: true,
      backgroundColor: "#010810",
      androidSplashResourceName: "splash",
      androidScaleType: "CENTER_INSIDE",
      showSpinner: false,
      splashFullScreen: true,
      splashImmersive: true
    }
  }
};

export default config;
