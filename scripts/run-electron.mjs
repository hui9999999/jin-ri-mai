import { spawn } from 'node:child_process';
import path from 'node:path';
import electronPath from 'electron';

const root = path.resolve(import.meta.dirname, '..');
const env = { ...process.env };

// 部分宿主环境（IDE / CI / 沙箱）会预设 ELECTRON_RUN_AS_NODE=1，
// 这会让 Electron 以纯 Node 模式运行，require('electron') 拿不到 app 对象。
delete env.ELECTRON_RUN_AS_NODE;

const child = spawn(electronPath, [path.join(root, 'dist-electron')], {
  stdio: 'inherit',
  env,
  windowsHide: false,
});

child.on('error', (err) => {
  console.error('启动 Electron 失败', err);
  process.exit(1);
});
child.on('exit', (code, signal) => {
  process.exit(code ?? (signal ? 1 : 0));
});
