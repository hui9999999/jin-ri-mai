import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { startServer } from '../server/start.ts';
import electronPath from 'electron';

const root = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pl-shots-'));

// 用临时目录 + 演示数据，绝不拿真实账本截图对外发布
const running = await startServer({
  dataDir: tmp,
  clientDist: path.join(root, 'dist', 'client'),
  port: 3480,
  maxPortTries: 20,
  skipSeed: false,
});

console.log(`[capture] 临时服务已启动: http://127.0.0.1:${running.port}`);

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const child = spawn(
  electronPath,
  [
    path.join(root, 'scripts', 'electron-capture.cjs'),
    String(running.port),
    path.join(root, 'docs', 'screenshots'),
  ],
  { stdio: 'inherit', env, cwd: root }
);

await new Promise((resolve) => child.on('exit', resolve));

try {
  await running.stop();
  fs.rmSync(tmp, { recursive: true, force: true });
} finally {
  console.log('[capture] 临时服务与数据已清理');
}
