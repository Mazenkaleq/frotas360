export const APP_VERSION = '1.2.0';
export const APP_BUILD_DATE = '2026-10-28';
export const APP_BUILD_ID = 'build-124';

export function getFullVersionString(): string {
  return `v${APP_VERSION} (${APP_BUILD_ID})`;
}
