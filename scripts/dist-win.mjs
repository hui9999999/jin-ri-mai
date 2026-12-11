import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const env = {
  ...process.env,
  // electron-builder 打包时需要下载 Electron 发行包与 NSIS 工具链，国内走镜像
  ELECTRON_MIRROR:
    process.env.ELECTRON_MIRROR || 'https://npmmirror.com/mirrors/electron/',
  ELECTRON_BUILDER_BINARIES_MIRROR:
    process.env.ELECTRON_BUILDER_BINARIES_MIRROR ||
    'https://npmmirror.com/mirrors/electron-builder-binaries/',
};
delete env.ELECTRON_RUN_AS_NODE;

const cli = path.join(root, 'node_modules', 'electron-builder', 'cli.js');

// electron-builder 解包前会清理已有 win-unpacked 目录（上百个文件）。
// 部分宿主环境的安全守卫会拦截这种批量删除，因此检测到旧产物时改用全新输出目录。
let output = process.env.PL_DIST_OUTPUT || 'release';
if (!process.env.PL_DIST_OUTPUT && fs.existsSync(path.join(root, output, 'win-unpacked'))) {
  output = `release-${new Date().toISOString().replace(/[-:T.]/g, '').slice(0, 12)}`;
  console.log(`[dist:win] 检测到已有 win-unpacked，改用全新输出目录 ${output}/`);
}
console.log(`[dist:win] 产物目录: ${path.join(root, output)}`);

const child = spawn(process.execPath, [cli, '--win', `-c.directories.output=${output}`], {
  cwd: root,
  stdio: 'inherit',
  env,
});

child.on('error', (err) => {
  console.error('启动 electron-builder 失败', err);
  process.exit(1);
});
child.on('exit', (code, signal) => {
  process.exit(code ?? (signal ? 1 : 0));
});
