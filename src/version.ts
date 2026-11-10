export const APP_VERSION = '1.2.0';
export const APP_BUILD_DATE = '2026-11-09';
export const APP_BUILD_ID = 'build-205';

export function getFullVersionString(): string {
  return `v${APP_VERSION} (${APP_BUILD_ID})`;
}
