import {
  APP_VERSION,
  DEFAULT_GITHUB_REPO,
  isNewerVersion,
} from '../../shared/appMeta.js';
import { safeFetch } from '../security.js';

export interface UpdateCheckResult {
  ok: boolean;
  configured: boolean;
  currentVersion: string;
  latestVersion: string | null;
  hasUpdate: boolean;
  releaseUrl: string | null;
  releaseNotes: string;
  checkedAt: string;
  /** 结果来源：GitHub API 或公开 Releases Atom feed 兜底 */
  source?: 'api' | 'atom';
  error?: string;
}

const CACHE_TTL_MS = 30 * 60 * 1000;
type CachedPayload = Omit<UpdateCheckResult, 'checkedAt'>;
let cached: { at: number; payload: CachedPayload } | null = null;

export function getUpdateRepo(): string {
  return String(process.env.PL_GITHUB_REPO || DEFAULT_GITHUB_REPO || '').trim();
}

/** 仅供测试清空缓存 */
export function resetUpdateCache(): void {
  cached = null;
}

function emptyResult(now: string, configured: boolean, error?: string): UpdateCheckResult {
  return {
    ok: !error,
    configured,
    currentVersion: APP_VERSION,
    latestVersion: null,
    hasUpdate: false,
    releaseUrl: null,
    releaseNotes: '',
    checkedAt: now,
    error,
  };
}

function friendlyError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (/HTTP 403|HTTP 429|rate limit/i.test(msg)) {
    return '更新检查暂不可用（GitHub 接口限流），请稍后再试';
  }
  if (/HTTP 404/.test(msg)) return '尚未发布任何版本';
  return msg || '检查更新失败';
}

function decodeXml(raw: string): string {
  return raw
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 解析 GitHub 公开 releases.atom：不受 API 未认证限流影响 */
function parseLatestFromAtom(
  xml: string
): { tag: string; url: string; notes: string } | null {
  const entry = xml.match(/<entry>[\s\S]*?<\/entry>/);
  if (!entry) return null;
  const body = entry[0];
  const link = body.match(/<link[^>]*href="([^"]*\/releases\/tag\/[^"]+)"/);
  const title = body.match(/<title[^>]*>([\s\S]*?)<\/title>/);
  const content = body.match(/<content[^>]*>([\s\S]*?)<\/content>/);
  const url = link ? decodeXml(link[1]) : '';
  const tag =
    (url && decodeURIComponent(url.split('/releases/tag/')[1] || '')) ||
    (title ? decodeXml(title[1]) : '');
  if (!tag) return null;
  return {
    tag,
    url,
    notes: content ? decodeXml(content[1]).slice(0, 500) : '',
  };
}

/**
 * 检查 GitHub Releases 最新正式版。所有出站请求走 safeFetch（SSRF 校验 + 超时 + 大小上限），
 * 失败静默降级，不影响本地比价主功能。未配置仓库时不做任何网络请求。
 * 主路径为 GitHub API；遇限流/404/网络抖动时回退公开 releases.atom。
 */
export async function checkForUpdate(
  opts: { force?: boolean; fetchImpl?: typeof fetch } = {}
): Promise<UpdateCheckResult> {
  const now = new Date().toISOString();
  const repo = getUpdateRepo();
  if (!repo || /[<>\s]/.test(repo)) {
    return emptyResult(now, false);
  }
  if (!opts.force && cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return { ...cached.payload, checkedAt: now };
  }

  try {
    const res = await safeFetch(
      `https://api.github.com/repos/${encodeURI(repo)}/releases/latest`,
      {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'jinrimai-update-check',
        },
      },
      { timeoutMs: 8000, maxBytes: 512 * 1024, fetchImpl: opts.fetchImpl }
    );
    if (!res.ok) throw new Error(`GitHub API 返回 HTTP ${res.status}`);

    const data = (await res.json()) as {
      tag_name?: string;
      name?: string;
      body?: string;
      html_url?: string;
      draft?: boolean;
      prerelease?: boolean;
    };
    // 草稿 / 预发布不作为可更新版本提示
    if (data.draft || data.prerelease) {
      const skipped: CachedPayload = emptyResult(now, true);
      cached = { at: Date.now(), payload: skipped };
      return { ...skipped, checkedAt: now };
    }

    const latestVersion = String(data.tag_name || data.name || '').trim();
    const payload: CachedPayload = {
      ok: true,
      configured: true,
      currentVersion: APP_VERSION,
      latestVersion: latestVersion || null,
      hasUpdate: isNewerVersion(latestVersion, APP_VERSION),
      releaseUrl:
        typeof data.html_url === 'string' && data.html_url
          ? data.html_url
          : `https://github.com/${repo}/releases`,
      releaseNotes: String(data.body || data.name || '').trim().slice(0, 500),
      source: 'api',
    };
    cached = { at: Date.now(), payload };
    return { ...payload, checkedAt: now };
  } catch (apiErr) {
    // GitHub API 未认证限流仅 60 次/小时，共享出口 IP 很容易耗尽；
    // 回退到公开 releases.atom（网页内容，不受该限流影响）。
    try {
      const feedRes = await safeFetch(
        `https://github.com/${encodeURI(repo)}/releases.atom`,
        {},
        { timeoutMs: 8000, maxBytes: 512 * 1024, fetchImpl: opts.fetchImpl }
      );
      if (!feedRes.ok) throw new Error(`发布订阅返回 HTTP ${feedRes.status}`);
      const latest = parseLatestFromAtom(await feedRes.text());
      const payload: CachedPayload = latest
        ? {
            ok: true,
            configured: true,
            currentVersion: APP_VERSION,
            latestVersion: latest.tag,
            hasUpdate: isNewerVersion(latest.tag, APP_VERSION),
            releaseUrl: latest.url || `https://github.com/${repo}/releases`,
            releaseNotes: latest.notes,
            source: 'atom',
          }
        : {
            ok: true,
            configured: true,
            currentVersion: APP_VERSION,
            latestVersion: null,
            hasUpdate: false,
            releaseUrl: null,
            releaseNotes: '',
            source: 'atom',
          };
      cached = { at: Date.now(), payload };
      return { ...payload, checkedAt: now };
    } catch {
      return emptyResult(now, true, friendlyError(apiErr));
    }
  }
}
