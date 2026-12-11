import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { APP_VERSION, DEFAULT_GITHUB_REPO, isNewerVersion, parseVersion } from '../shared/appMeta.js';
import {
  checkForUpdate,
  getUpdateRepo,
  resetUpdateCache,
} from '../server/services/updateService.js';

const pkg = JSON.parse(
  fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8')
) as { version: string };

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function fetchReturning(payload: unknown, status = 200, counter?: { n: number }) {
  return (async () => {
    if (counter) counter.n += 1;
    return jsonResponse(payload, status);
  }) as unknown as typeof fetch;
}

/** 按 URL 片段返回不同响应，用于模拟 API 与 Atom 两条路径 */
function fetchByUrl(
  handlers: Record<string, { status?: number; body: string; type?: string }>,
  counter?: { n: number }
) {
  return (async (url: string) => {
    if (counter) counter.n += 1;
    const key = Object.keys(handlers).find((k) => String(url).includes(k));
    const h = key ? handlers[key] : { status: 404, body: '{}' };
    return new Response(h.body, {
      status: h.status ?? 200,
      headers: { 'content-type': h.type ?? 'application/json' },
    });
  }) as unknown as typeof fetch;
}

const ATOM_WITH_ENTRY = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Release notes from testrepo</title>
  <entry>
    <id>tag:github.com,2008:Repository/123/v9.9.9</id>
    <link type="text/html" rel="alternate" href="https://github.com/testowner/testrepo/releases/tag/v9.9.9"/>
    <title>v9.9.9</title>
    <content type="html">&lt;p&gt;修复若干问题&lt;/p&gt;</content>
  </entry>
</feed>`;

const ATOM_EMPTY = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Release notes from testrepo</title>
  <updated>2026-12-11T03:49:05Z</updated>
</feed>`;

function setRepo(repo: string | undefined) {
  if (repo === undefined) delete process.env.PL_GITHUB_REPO;
  else process.env.PL_GITHUB_REPO = repo;
}

test('版本元数据与 package.json 一致，语义化版本比较正确', () => {
  assert.equal(APP_VERSION, pkg.version);
  assert.deepEqual(parseVersion('v1.2.3'), [1, 2, 3]);
  assert.deepEqual(parseVersion('2.1'), [2, 1, 0]);
  assert.deepEqual(parseVersion('invalid'), [0, 0, 0]);
  assert.equal(isNewerVersion('1.1.0', '1.0.0'), true);
  assert.equal(isNewerVersion('v1.0.1', '1.0.0'), true);
  assert.equal(isNewerVersion('2.0.0', '1.9.9'), true);
  assert.equal(isNewerVersion('1.0.0', '1.0.0'), false);
  assert.equal(isNewerVersion('0.9.9', '1.0.0'), false);
  assert.equal(isNewerVersion('invalid', '1.0.0'), false);
});

test('仓库为占位/非法配置时不发起任何网络请求', async () => {
  const prev = process.env.PL_GITHUB_REPO;
  setRepo('<owner>/<repo>');
  resetUpdateCache();
  const counter = { n: 0 };
  try {
    const res = await checkForUpdate({ fetchImpl: fetchReturning({}, 200, counter) });
    assert.equal(res.ok, true);
    assert.equal(res.configured, false);
    assert.equal(res.hasUpdate, false);
    assert.equal(res.currentVersion, APP_VERSION);
    assert.equal(counter.n, 0);
  } finally {
    setRepo(prev);
    resetUpdateCache();
  }
});

test('默认仓库指向已配置的公开仓库', () => {
  const prev = process.env.PL_GITHUB_REPO;
  setRepo(undefined);
  try {
    assert.equal(getUpdateRepo(), DEFAULT_GITHUB_REPO);
    assert.equal(DEFAULT_GITHUB_REPO, 'hui9999999/jin-ri-mai');
  } finally {
    setRepo(prev);
  }
});

test('检测到更高版本时返回更新信息与发布页', async () => {
  const prev = process.env.PL_GITHUB_REPO;
  setRepo('testowner/testrepo');
  resetUpdateCache();
  try {
    const res = await checkForUpdate({
      fetchImpl: fetchReturning({
        tag_name: 'v9.9.9',
        name: 'v9.9.9 新版本',
        body: '修复若干问题',
        html_url: 'https://github.com/testowner/testrepo/releases/tag/v9.9.9',
      }),
    });
    assert.equal(res.ok, true);
    assert.equal(res.configured, true);
    assert.equal(res.latestVersion, 'v9.9.9');
    assert.equal(res.hasUpdate, true);
    assert.match(String(res.releaseUrl), /^https:\/\/github\.com\//);
    assert.equal(res.releaseNotes, '修复若干问题');
  } finally {
    setRepo(prev);
    resetUpdateCache();
  }
});

test('同版本或更低版本不提示更新', async () => {
  const prev = process.env.PL_GITHUB_REPO;
  setRepo('testowner/testrepo');
  resetUpdateCache();
  try {
    const res = await checkForUpdate({
      fetchImpl: fetchReturning({ tag_name: `v${APP_VERSION}`, html_url: 'https://github.com/x/y/releases' }),
    });
    assert.equal(res.ok, true);
    assert.equal(res.hasUpdate, false);
  } finally {
    setRepo(prev);
    resetUpdateCache();
  }
});

test('草稿 / 预发布版本不作为可更新版本', async () => {
  const prev = process.env.PL_GITHUB_REPO;
  setRepo('testowner/testrepo');
  resetUpdateCache();
  try {
    const res = await checkForUpdate({
      fetchImpl: fetchReturning({ tag_name: 'v9.9.9', prerelease: true }),
    });
    assert.equal(res.hasUpdate, false);
    assert.equal(res.latestVersion, null);
  } finally {
    setRepo(prev);
    resetUpdateCache();
  }
});

test('GitHub API 失败时静默降级，不影响主功能', async () => {
  const prev = process.env.PL_GITHUB_REPO;
  setRepo('testowner/testrepo');
  resetUpdateCache();
  try {
    const res = await checkForUpdate({ fetchImpl: fetchReturning({}, 500) });
    assert.equal(res.ok, false);
    assert.equal(res.configured, true);
    assert.equal(res.hasUpdate, false);
    assert.match(String(res.error), /HTTP 500/);
  } finally {
    setRepo(prev);
    resetUpdateCache();
  }
});

test('检查结果缓存 30 分钟，force 可强制重新检查', async () => {
  const prev = process.env.PL_GITHUB_REPO;
  setRepo('testowner/testrepo');
  resetUpdateCache();
  const counter = { n: 0 };
  try {
    await checkForUpdate({ fetchImpl: fetchReturning({ tag_name: 'v1.0.0' }, 200, counter) });
    await checkForUpdate({ fetchImpl: fetchReturning({ tag_name: 'v1.0.0' }, 200, counter) });
    assert.equal(counter.n, 1, '缓存命中不应再次请求');
    await checkForUpdate({ force: true, fetchImpl: fetchReturning({ tag_name: 'v1.0.0' }, 200, counter) });
    assert.equal(counter.n, 2, 'force 应绕过缓存');
  } finally {
    setRepo(prev);
    resetUpdateCache();
  }
});

test('GitHub API 限流时回退 releases.atom 并识别新版本', async () => {
  const prev = process.env.PL_GITHUB_REPO;
  setRepo('testowner/testrepo');
  resetUpdateCache();
  try {
    const res = await checkForUpdate({
      fetchImpl: fetchByUrl({
        'api.github.com': { status: 403, body: '{"message":"API rate limit exceeded"}' },
        'releases.atom': { body: ATOM_WITH_ENTRY, type: 'application/atom+xml' },
      }),
    });
    assert.equal(res.ok, true);
    assert.equal(res.source, 'atom');
    assert.equal(res.hasUpdate, true);
    assert.equal(res.latestVersion, 'v9.9.9');
    assert.equal(res.releaseNotes, '修复若干问题');
    assert.match(String(res.releaseUrl), /releases\/tag\/v9\.9\.9/);
  } finally {
    setRepo(prev);
    resetUpdateCache();
  }
});

test('仓库尚未发布 Release 时视为正常无更新', async () => {
  const prev = process.env.PL_GITHUB_REPO;
  setRepo('testowner/testrepo');
  resetUpdateCache();
  try {
    const res = await checkForUpdate({
      fetchImpl: fetchByUrl({
        'api.github.com': { status: 404, body: '{"message":"Not Found"}' },
        'releases.atom': { body: ATOM_EMPTY, type: 'application/atom+xml' },
      }),
    });
    assert.equal(res.ok, true);
    assert.equal(res.configured, true);
    assert.equal(res.hasUpdate, false);
    assert.equal(res.latestVersion, null);
    assert.equal(res.source, 'atom');
    assert.equal(res.error, undefined);
  } finally {
    setRepo(prev);
    resetUpdateCache();
  }
});

test('API 限流且 Atom 也失败时给出友好文案', async () => {
  const prev = process.env.PL_GITHUB_REPO;
  setRepo('testowner/testrepo');
  resetUpdateCache();
  try {
    const res = await checkForUpdate({
      fetchImpl: fetchByUrl({
        'api.github.com': { status: 403, body: '{"message":"rate limit"}' },
        'releases.atom': { status: 500, body: '<error/>' },
      }),
    });
    assert.equal(res.ok, false);
    assert.equal(res.hasUpdate, false);
    assert.match(String(res.error), /限流/);
  } finally {
    setRepo(prev);
    resetUpdateCache();
  }
});
