/** 应用版本；需与 package.json 的 version 保持一致（tests/update.test.ts 有断言） */
export const APP_VERSION = '1.0.3';

/**
 * GitHub Releases 仓库（owner/repo）。可用环境变量 PL_GITHUB_REPO 覆盖。
 */
export const DEFAULT_GITHUB_REPO = 'hui9999999/jin-ri-mai';

/** 解析 tag（允许 v 前缀、允许 1.2 形式），无法解析时返回 [0,0,0] */
export function parseVersion(raw: string): [number, number, number] {
  const m = String(raw || '')
    .trim()
    .replace(/^v/i, '')
    .match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
  if (!m) return [0, 0, 0];
  return [Number(m[1]), Number(m[2] || 0), Number(m[3] || 0)];
}

/** latest 是否比 current 更新（语义化版本三段比较） */
export function isNewerVersion(latest: string, current: string): boolean {
  const a = parseVersion(latest);
  const b = parseVersion(current);
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}
