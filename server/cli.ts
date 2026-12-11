import { startServer } from './start.js';

const running = await startServer();

console.log(
  `今日买服务已启动: http://localhost:${running.port}（仅本机 127.0.0.1 可访问）`
);

let shuttingDown = false;
const shutdown = () => {
  if (shuttingDown) return;
  shuttingDown = true;
  void running
    .stop()
    .then(() => process.exit(0))
    .catch((err: unknown) => {
      console.error('关闭服务失败', err);
      process.exit(1);
    });
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
