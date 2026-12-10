export const APP_NAME = 'Frotas 360';
export const APP_VERSION = '1.3.0';
export const APP_BUILD_DATE = '2026-12-10';
export const APP_BUILD_ID = 'build-328';
export const APP_RELEASE_CHANNEL = 'stable';
export const APP_APK_FILENAME = 'frotas360.apk';
export const APP_APK_RELEASE_TAG = 'v1.3.0-build-321';
export const APP_DEFAULT_APK_URL = `https://github.com/Mazenkaleq/frotas360/releases/download/${APP_APK_RELEASE_TAG}/${APP_APK_FILENAME}`;

export function getFullVersionString(): string {
  return `v${APP_VERSION} (${APP_BUILD_ID}) - Nativo Zero-Touch`;
}
