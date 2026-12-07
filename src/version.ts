export const APP_VERSION = '1.3.0';
export const APP_BUILD_DATE = '2026-12-07';
export const APP_BUILD_ID = 'build-308';

export function getFullVersionString(): string {
  return `v${APP_VERSION} (${APP_BUILD_ID}) - Nativo Zero-Touch`;
}
