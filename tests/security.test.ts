import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Socket } from 'node:net';
import { PassThrough } from 'node:stream';
import type express from 'express';
import { PriceLedgerDB } from '../server/db.js';
import { createApp } from '../server/index.js';
import {
  AUTH_HEADER,
  MASKED_SECRET,
  assertSafeExternalUrl,
  defaultOrigins,
  defaultPorts,
  isAllowedHost,
  isAllowedOrigin,
  timingSafeEqualStr,
} from '../server/security.js';

const TOKEN = 'pl-test-token-0123456789abcdef0123456789';
const AUTH = { [AUTH_HEADER]: TOKEN };

interface InjectResult {
  status: number;
  headers: Record<string, string | string[] | number | undefined>;
  json: <T>() => T;
  text: () => string;
}

async function inject(
  app: express.Express,
  method: string,
  url: string,
  body?: unknown,
  extraHeaders: Record<string, string> = {}
): Promise<InjectResult> {
  return new Promise((resolve, reject) => {
    const socket = new PassThrough() as unknown as Socket;
    const req = new http.IncomingMessage(socket);
    req.method = method;
    req.url = url;
    req.headers = {
      host: 'localhost:3456',
      'content-type': 'application/json',
      ...extraHeaders,
    };
    const payload = body !== undefined ? JSON.stringify(body) : '';
    if (payload) req.headers['content-length'] = String(Buffer.byteLength(payload));

    const res = new http.ServerResponse(req);
    const chunks: Buffer[] = [];
    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);
    res.write = ((chunk: unknown, ...rest: unknown[]) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      return (origWrite as (...args: unknown[]) => boolean)(chunk, ...rest);
    }) as typeof res.write;
    res.end = ((chunk?: unknown, ...rest: unknown[]) => {
      if (chunk && typeof chunk !== 'function') {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      }
      const ret = (origEnd as (...args: unknown[]) => http.ServerResponse)(chunk, ...rest);
      const raw = Buffer.concat(chunks).toString('utf8');
      resolve({
        status: res.statusCode,
        headers: res.getHeaders() as InjectResult['headers'],
        json: <T>() => JSON.parse(raw) as T,
        text: () => raw,
      });
      return ret;
    }) as typeof res.end;

    app(req, res);
    process.nextTick(() => {
      if (payload) req.push(payload);
      req.push(null);
    });
    res.on('error', reject);
  });
}

function securedApp(db: PriceLedgerDB): express.Express {
  return createApp(db, { authToken: TOKEN, port: 3456 });
}

test('P0-1 无凭证请求被拒，health 与正确 token 放行', async () => {
  const db = new PriceLedgerDB(':memory:');
  try {
    const app = securedApp(db);
    assert.equal((await inject(app, 'GET', '/api/settings')).status, 401);
    assert.equal(
      (await inject(app, 'GET', '/api/settings', undefined, { [AUTH_HEADER]: 'wrong' })).status,
      401
    );
    assert.equal((await inject(app, 'GET', '/api/health')).status, 200);
    assert.equal((await inject(app, 'GET', '/api/settings', undefined, AUTH)).status, 200);
    assert.equal((await inject(app, 'GET', '/api/backup/export')).status, 401);
    assert.equal((await inject(app, 'POST', '/api/demo/clear')).status, 401);
  } finally {
    db.close();
  }
});

test('P0-1 Host 白名单阻断 DNS rebinding，外部 Origin 被拒', async () => {
  const db = new PriceLedgerDB(':memory:');
  try {
    const app = securedApp(db);
    assert.equal(
      (await inject(app, 'GET', '/api/health', undefined, { host: 'evil.example' })).status,
      403
    );
    assert.equal(
      (await inject(app, 'GET', '/api/health', undefined, { host: 'attacker.com:3456' })).status,
      403
    );
    const crossOrigin = await inject(app, 'GET', '/api/settings', undefined, {
      origin: 'https://evil.example',
    });
    assert.equal(crossOrigin.status, 403);
    assert.equal(crossOrigin.headers['access-control-allow-origin'], undefined);
    assert.equal(
      (await inject(app, 'GET', '/api/settings', undefined, {
        'sec-fetch-site': 'cross-site',
      })).status,
      403
    );
  } finally {
    db.close();
  }
});

test('P0-1 同源网页经 health 无感配对拿到 HttpOnly Cookie', async () => {
  const db = new PriceLedgerDB(':memory:');
  try {
    const app = securedApp(db);
    const health = await inject(app, 'GET', '/api/health');
    const raw = health.headers['set-cookie'];
    assert.ok(raw, 'health 应下发 Set-Cookie');
    const cookieLine = String(Array.isArray(raw) ? raw[0] : raw);
    assert.match(cookieLine, /HttpOnly/);
    assert.match(cookieLine, /SameSite=Strict/);
    const cookie = cookieLine.split(';')[0];
    assert.equal(cookie.split('=')[1], TOKEN);
    const res = await inject(app, 'GET', '/api/settings', undefined, { cookie });
    assert.equal(res.status, 200);
    assert.equal((await inject(app, 'GET', '/api/auth/token', undefined, AUTH)).json<{ token: string }>().token, TOKEN);
  } finally {
    db.close();
  }
});

test('P0-1 设置接口脱敏，掩码回写不覆盖真实密钥', async () => {
  const db = new PriceLedgerDB(':memory:');
  try {
    const app = securedApp(db);
    await inject(
      app,
      'PATCH',
      '/api/settings',
      { llmApiKey: 'sk-real-secret-123', webSearchApiKey: 'tavily-real-456' },
      AUTH
    );
    const masked = await inject(app, 'GET', '/api/settings', undefined, AUTH);
    const settings = masked.json<{
      settings: { llmApiKey: string; webSearchApiKey: string };
      secretsMasked: boolean;
    }>();
    assert.equal(settings.secretsMasked, true);
    assert.equal(settings.settings.llmApiKey, MASKED_SECRET);
    assert.equal(settings.settings.webSearchApiKey, MASKED_SECRET);
    assert.ok(!masked.text().includes('sk-real-secret-123'));

    // 用户只改城市，表单把掩码原样回传：真实 Key 必须保留
    await inject(
      app,
      'PATCH',
      '/api/settings',
      { userCity: '杭州', llmApiKey: MASKED_SECRET, webSearchApiKey: MASKED_SECRET },
      AUTH
    );
    const full = await inject(app, 'GET', '/api/backup/export?includeSecrets=1', undefined, AUTH);
    const rows = full.json<{ tables: { settings: Array<{ key: string; value: string }> } }>()
      .tables.settings;
    assert.equal(rows.find((r) => r.key === 'llmApiKey')?.value, 'sk-real-secret-123');
    assert.equal(rows.find((r) => r.key === 'webSearchApiKey')?.value, 'tavily-real-456');
    assert.equal(
      (await inject(app, 'GET', '/api/settings', undefined, AUTH)).json<{
        settings: { userCity: string };
      }>().settings.userCity,
      '杭州'
    );
  } finally {
    db.close();
  }
});

test('P0-1 备份导出默认脱敏，破坏性操作需要二次确认', async () => {
  const db = new PriceLedgerDB(':memory:');
  try {
    const app = securedApp(db);
    await inject(app, 'PATCH', '/api/settings', { llmApiKey: 'sk-secret' }, AUTH);
    const exported = await inject(app, 'GET', '/api/backup/export', undefined, AUTH);
    const rows = exported.json<{ tables: { settings: Array<{ key: string; value: string }> } }>()
      .tables.settings;
    assert.equal(rows.find((r) => r.key === 'llmApiKey')?.value, '');

    assert.equal((await inject(app, 'POST', '/api/demo/clear', {}, AUTH)).status, 400);
    assert.equal(
      (await inject(app, 'POST', '/api/demo/reset', {}, AUTH)).status,
      400
    );
    assert.equal(
      (await inject(app, 'POST', '/api/demo/clear', { confirm: 'PL_CONFIRM' }, AUTH)).status,
      200
    );
  } finally {
    db.close();
  }
});

test('P0-1/P0-2 更换服务地址必须提供新 Key，测试端点拒绝混用旧 Key', async () => {
  const db = new PriceLedgerDB(':memory:');
  try {
    const app = securedApp(db);
    await inject(app, 'PATCH', '/api/settings', { llmApiKey: 'sk-real-secret' }, AUTH);

    const patch = await inject(
      app,
      'PATCH',
      '/api/settings',
      { llmBaseUrl: 'https://attacker.example/v1' },
      AUTH
    );
    assert.equal(patch.status, 400);

    for (const endpoint of ['/api/settings/fetch-models', '/api/settings/test-llm']) {
      const res = await inject(
        app,
        'POST',
        endpoint,
        { llmBaseUrl: 'https://attacker.example/v1', llmApiKey: MASKED_SECRET },
        AUTH
      );
      assert.equal(res.status, 400, `${endpoint} 应拒绝混用`);
      assert.match(res.text(), /API Key/);
    }

    const illegal = await inject(
      app,
      'PATCH',
      '/api/settings',
      { webhookUrl: 'http://192.168.1.10/hook' },
      AUTH
    );
    assert.equal(illegal.status, 400);
  } finally {
    db.close();
  }
});

test('P0-2 内网/元数据/非 HTTPS 地址一律拒绝，本地模型地址需显式放行', () => {
  const blocked = [
    'http://127.0.0.1:3456/api/health',
    'https://127.0.0.1/secret',
    'http://169.254.169.254/latest/meta-data',
    'https://192.168.1.1/admin',
    'https://10.0.0.5/internal',
    'file:///etc/passwd',
    'http://attacker.example/collect',
    'not-a-url',
  ];
  for (const url of blocked) {
    assert.throws(() => assertSafeExternalUrl(url), Error, url);
  }
  assert.equal(assertSafeExternalUrl('https://api.openai.com/v1').hostname, 'api.openai.com');
  assert.doesNotThrow(() =>
    assertSafeExternalUrl('http://localhost:11434/v1', { allowLocal: true })
  );
  assert.equal(isAllowedHost('evil.example:3456'), false);
  assert.equal(isAllowedHost('localhost:40999'), true, '端口顺延到任意值都应合法');
  assert.equal(isAllowedHost('127.0.0.1:5173'), true);
  assert.equal(isAllowedOrigin('https://evil.example', defaultOrigins(defaultPorts(3456))), false);
  assert.equal(isAllowedOrigin('http://localhost:5173', defaultOrigins(defaultPorts(3456))), true);
  assert.equal(timingSafeEqualStr(TOKEN, TOKEN), true);
  assert.equal(timingSafeEqualStr(TOKEN, TOKEN + 'x'), false);
});

test('P0-1 书签改走同源导入，不再跨域 POST /api/ingest', async () => {
  const db = new PriceLedgerDB(':memory:');
  try {
    const app = securedApp(db);
    const res = await inject(
      app,
      'GET',
      '/api/bookmarklet?origin=http%3A%2F%2Flocalhost%3A3456',
      undefined,
      AUTH
    );
    assert.equal(res.status, 200);
    const code = res.json<{ code: string }>().code;
    assert.ok(code.startsWith('javascript:'));
    assert.ok(code.includes('/?import='));
    assert.ok(!code.includes('/api/ingest'));

    const evil = await inject(
      app,
      'GET',
      '/api/bookmarklet?origin=https%3A%2F%2Fevil.example',
      undefined,
      AUTH
    );
    assert.equal(evil.status, 400);
  } finally {
    db.close();
  }
});

test('测试模式显式禁用安全防护时行为与原契约一致', async () => {
  const db = new PriceLedgerDB(':memory:');
  try {
    const app = createApp(db, { authToken: null });
    assert.equal((await inject(app, 'GET', '/api/settings')).status, 200);
    assert.equal((await inject(app, 'GET', '/api/health', undefined, { host: 'evil.example' })).status, 200);
  } finally {
    db.close();
  }
});
