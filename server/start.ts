import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import type express from 'express';
import type { AlertRecord, AppSettings } from '../shared/types.js';
import { PriceLedgerDB } from './db.js';
import { createApp, type AppOptions } from './index.js';
import { resolveSecurity } from './security.js';
import { createMonitorScheduler, type MonitorHooks } from './services/monitor.js';
import { registerDesktopAlertListener } from './services/notifier.js';

const DEFAULT_PORT = 3456;
const DEFAULT_DATA_DIR = path.resolve(process.cwd(), 'data');
const DEFAULT_CLIENT_DIST = path.resolve(process.cwd(), 'dist', 'client');

export interface StartServerOptions {
  /** 数据目录：Electron 传 %APPDATA% 下的目录；默认 cwd/data */
  dataDir?: string;
  /** 前端静态产物目录：Electron 传打包后的 dist/client */
  clientDist?: string;
  /** 跳过演示数据灌入：公开发版默认空账本 */
  skipSeed?: boolean;
  /** 起始端口，默认 3456；传 0 由系统分配随机端口（便于测试） */
  port?: number;
  /** 端口尝试次数，默认 1（CLI 固定端口）；Electron 显式传 20 开启顺延 */
  maxPortTries?: number;
  /** undefined=自动生成/读取 token；null=禁用安全（仅测试）；string=固定 token */
  authToken?: string | null;
  /** 桌面端后台采集钩子：注入给定时巡检调度器使用 */
  monitorHooks?: MonitorHooks;
  /** 桌面端提醒弹窗回调 */
  onAlertCreated?: (alert: AlertRecord, settings: AppSettings) => void;
}

export interface RunningServer {
  port: number;
  app: express.Express;
  server: http.Server;
  db: PriceLedgerDB;
  authToken: string;
  triggerMonitorNow: () => Promise<void>;
  /** 干净关闭：停调度器 → 关连接（含空闲 keep-alive）→ 关库；不调用 process.exit */
  stop: () => Promise<void>;
}

/**
 * 先把 http.Server 绑定成功、拿到最终端口，再由 createApp 用该端口构造安全白名单。
 * 这样彻底消除「探测 → 关闭 → 再监听」的竞态，也保证 Origin / CORS 白名单不会停留在旧端口。
 */
async function bindServer(
  startPort: number,
  maxTries: number
): Promise<{ server: http.Server; port: number }> {
  for (let attempt = 0; attempt < maxTries; attempt += 1) {
    const candidate = startPort + attempt;
    const server = http.createServer();
    const bound = await new Promise<boolean>((resolve, reject) => {
      function cleanup() {
        server.removeListener('error', onError);
        server.removeListener('listening', onListening);
      }
      function onError(err: NodeJS.ErrnoException) {
        cleanup();
        if (err.code === 'EADDRINUSE' && attempt + 1 < maxTries) {
          resolve(false);
          return;
        }
        reject(err);
      }
      function onListening() {
        cleanup();
        resolve(true);
      }
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(candidate, '127.0.0.1');
    });
    if (bound) {
      const addr = server.address();
      const port = addr && typeof addr === 'object' ? addr.port : candidate;
      return { server, port };
    }
  }
  throw new Error(`端口 ${startPort} 起连续 ${maxTries} 个端口均被占用`);
}

export async function startServer(
  opts: StartServerOptions = {}
): Promise<RunningServer> {
  const dataDir = opts.dataDir ?? DEFAULT_DATA_DIR;
  const clientDist = opts.clientDist ?? DEFAULT_CLIENT_DIST;
  const startPort = opts.port ?? (Number(process.env.PORT) || DEFAULT_PORT);
  const maxTries = Math.max(1, Math.floor(opts.maxPortTries ?? 1));

  fs.mkdirSync(dataDir, { recursive: true });

  const db = new PriceLedgerDB(path.join(dataDir, 'price-ledger.db'));
  let stopScheduler: (() => void) | undefined;
  let bound: { server: http.Server; port: number } | undefined;
  let stopped = false;

  try {
    if (!opts.skipSeed) db.seedIfEmpty();
    registerDesktopAlertListener(opts.onAlertCreated ?? null);
    const scheduler = createMonitorScheduler(db, opts.monitorHooks);
    stopScheduler = scheduler.stop;
    bound = await bindServer(startPort, maxTries);

    const sec = resolveSecurity({
      port: bound.port,
      dataDir,
      authToken: opts.authToken,
    });

    // createApp 内部会自行 resolveSecurity(options)，此处不再重复解析，
    // 避免把 sec.token（测试模式下为空串）传回去导致 enabled=true 且空 token。
    const appOptions: AppOptions = {
      port: bound.port,
      dataDir,
      clientDist,
      authToken: opts.authToken,
    };
    const app = createApp(db, appOptions);
    // Express 5 的 app 本身就是 (req, res) => void 的 request listener，
    // 等价于 app.listen() 内部的 http.createServer(this)。
    bound.server.on('request', app);

    const server = bound.server;
    const stop = async (): Promise<void> => {
      if (stopped) return;
      stopped = true;
      registerDesktopAlertListener(null);
      stopScheduler?.();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeIdleConnections();
      });
      db.close();
    };

    return {
      port: bound.port,
      app,
      server,
      db,
      authToken: sec.enabled ? sec.token : '',
      triggerMonitorNow: scheduler.runNow,
      stop,
    };
  } catch (err) {
    registerDesktopAlertListener(null);
    stopScheduler?.();
    if (bound) {
      bound.server.removeAllListeners('request');
      bound.server.close();
      bound.server.closeIdleConnections();
    }
    db.close();
    throw err;
  }
}
