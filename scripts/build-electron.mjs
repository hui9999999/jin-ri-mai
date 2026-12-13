import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const outDir = path.join(root, 'dist-electron');

await build({
  entryPoints: [path.join(root, 'electron', 'main.ts')],
  outfile: path.join(outDir, 'main.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  minify: true,
  external: ['electron', 'node:*'],
  logLevel: 'info',
});

// Electron 需要把 app 当成「目录」加载才能进入 app 模式；
// 单个 .cjs 文件会被当作 Node 脚本执行，require('electron') 只返回路径。
// preload 是独立的沙箱脚本，不能并进主进程 bundle，直接复制到产物目录。
fs.mkdirSync(outDir, { recursive: true });
fs.copyFileSync(
  path.join(root, 'electron', 'preload.cjs'),
  path.join(outDir, 'preload.cjs')
);
fs.writeFileSync(
  path.join(outDir, 'package.json'),
  JSON.stringify(
    { name: 'jinrimai-electron', version: '1.0.0', main: 'main.cjs' },
    null,
    2
  ) + '\n',
  'utf8'
);

console.log('Electron 主进程构建完成:', path.join(outDir, 'main.cjs'));
