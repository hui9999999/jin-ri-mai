import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { startServer, type RunningServer } from '../server/start.js';

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pl-start-'));
}

function cleanup(dir: string): void {
  fs.rmSync(dir, { recursive: true, force: true });
}

async function shutdown(running: RunningServer | undefined): Promise<void> {
  if (running) await running.stop();
}

test('startServer 创建全新嵌套数据目录、默认空账本、返回实际端口', async () => {
  const tmp = tempDir();
  const dataDir = path.join(tmp, 'nested', 'appdata');
  let running: RunningServer | undefined;
  try {
    running = await startServer({
      dataDir,
      clientDist: path.join(tmp, 'no-client-dist'),
      skipSeed: true,
      port: 0,
    });
    assert.ok(running.port > 0);
    assert.equal(running.server.listening, true);
    assert.ok(fs.existsSync(path.join(dataDir, 'price-ledger.db')));
    assert.ok(fs.existsSync(path.join(dataDir, 'auth-token')));

    const health = await fetch(`http://127.0.0.1:${running.port}/api/health`);
    assert.equal(health.status, 200);
    const cookie = (health.headers.get('set-cookie') || '').split(';')[0];
    assert.ok(cookie.startsWith('pl_auth='));

    const groups = await fetch(`http://127.0.0.1:${running.port}/api/groups`, {
      headers: { cookie },
    });
    assert.equal(groups.status, 200);
    assert.deepEqual((await groups.json()) as { groups: unknown[] }, { groups: [] });

    const settingsRes = await fetch(`http://127.0.0.1:${running.port}/api/settings`, {
      headers: { cookie },
    });
    assert.equal(settingsRes.status, 200);
    const settingsPayload = (await settingsRes.json()) as { settings: { checkIntervalMinutes: number } };
    assert.equal(typeof settingsPayload.settings.checkIntervalMinutes, 'number');
  } finally {
    await shutdown(running);
    cleanup(tmp);
  }
});

test('startServer authToken:null 走测试模式，API 不再恒 401', async () => {
  const tmp = tempDir();
  let running: RunningServer | undefined;
  try {
    running = await startServer({
      dataDir: path.join(tmp, 'data'),
      clientDist: path.join(tmp, 'dist'),
      skipSeed: true,
      port: 0,
      authToken: null,
    });
    const res = await fetch(`http://127.0.0.1:${running.port}/api/settings`);
    assert.equal(res.status, 200, 'authToken:null 必须禁用鉴权而非启用空 token');
  } finally {
    await shutdown(running);
    cleanup(tmp);
  }
});

test('startServer maxPortTries=1 固定端口，占用时明确报错', async () => {
  const tmp = tempDir();
  const blocker = http.createServer();
  await new Promise<void>((resolve) => blocker.listen(0, '127.0.0.1', resolve));
  const addr = blocker.address();
  const occupied = addr && typeof addr === 'object' ? addr.port : 0;
  try {
    await assert.rejects(
      startServer({
        dataDir: path.join(tmp, 'data'),
        clientDist: path.join(tmp, 'dist'),
        skipSeed: true,
        port: occupied,
        maxPortTries: 1,
      }),
      /EADDRINUSE|被占用/
    );
  } finally {
    blocker.close();
    cleanup(tmp);
  }
});

test('startServer maxPortTries=3 自动顺延，安全白名单跟随实际端口', async () => {
  const tmp = tempDir();
  const blocker = http.createServer();
  await new Promise<void>((resolve) => blocker.listen(0, '127.0.0.1', resolve));
  const addr = blocker.address();
  const occupied = addr && typeof addr === 'object' ? addr.port : 0;
  let running: RunningServer | undefined;
  try {
    running = await startServer({
      dataDir: path.join(tmp, 'data'),
      clientDist: path.join(tmp, 'dist'),
      skipSeed: true,
      port: occupied,
      maxPortTries: 3,
    });
    assert.equal(running.port, occupied + 1);

    const health = await fetch(`http://127.0.0.1:${running.port}/api/health`);
    const cookie = (health.headers.get('set-cookie') || '').split(';')[0];
    const settings = await fetch(
      `http://127.0.0.1:${running.port}/api/settings`,
      { headers: { cookie } }
    );
    assert.equal(settings.status, 200, '顺延后 Cookie 配对仍应通过 Host/CORS 白名单');

    const crossOrigin = await fetch(
      `http://127.0.0.1:${running.port}/api/settings`,
      { headers: { origin: 'https://evil.example' } }
    );
    assert.equal(crossOrigin.status, 403);
  } finally {
    await shutdown(running);
    blocker.close();
    cleanup(tmp);
  }
});

test('stop() 在 Keep-Alive 空闲连接下快速退出且不触发 process.exit', async () => {
  const tmp = tempDir();
  let running: RunningServer | undefined;
  const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    running = await startServer({
      dataDir: path.join(tmp, 'data'),
      clientDist: path.join(tmp, 'dist'),
      skipSeed: true,
      port: 0,
    });
    await new Promise<void>((resolve, reject) => {
      http
        .get(
          {
            host: '127.0.0.1',
            port: running!.port,
            path: '/api/health',
            agent,
          },
          (res) => {
            res.resume();
            res.on('end', () => resolve());
          }
        )
        .on('error', reject);
    });

    const started = Date.now();
    await Promise.race([
      running.stop(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('stop() 超过 2s，疑似 Keep-Alive 等待')), 2000);
      }),
    ]);
    assert.ok(Date.now() - started < 2000);
    assert.equal(running.server.listening, false);
    // 若 stop() 调用了 process.exit，本测试进程会直接退出，断言自然无法到达
  } finally {
    if (timer) clearTimeout(timer);
    agent.destroy();
    await shutdown(running);
    cleanup(tmp);
  }
});
