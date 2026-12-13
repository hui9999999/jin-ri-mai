import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import dns from 'node:dns';
import net from 'node:net';
import type { Express, Request } from 'express';
import cors from 'cors';

/** 本地鉴权 Cookie 名（HttpOnly + SameSite=Strict，同源网页无感携带） */
export const AUTH_COOKIE = 'pl_auth';
/** 扩展 / 桌面端使用的显式凭证 header */
export const AUTH_HEADER = 'x-pl-token';
/** 设置接口返回的密钥占位符；前端未编辑时不得回写 */
export const MASKED_SECRET = '********';
/** 需要脱敏的密钥字段 */
export const SECRET_KEYS = ['llmApiKey', 'webSearchApiKey', 'logisticsApiKey'] as const;
/** 破坏性操作的二次确认口令 */
export const DESTRUCTIVE_CONFIRM = 'PL_CONFIRM';

export interface CreateAppOptions {
  /** 显式传 null 可完全禁用安全防护（仅供单元/集成测试使用） */
  authToken?: string | null;
  allowedOrigins?: string[];
  allowedPorts?: number[];
  port?: number;
  dataDir?: string;
}

export interface ResolvedSecurity {
  enabled: boolean;
  token: string;
  allowedOrigins: string[];
  allowedPorts: number[];
  port: number;
}

function defaultDataDir(): string {
  return path.resolve(process.cwd(), 'data');
}

/** 首次启动生成随机 token 并落盘；后续启动复用，避免每次重启都要重新授权扩展 */
export function getOrCreateAuthToken(dataDir: string = defaultDataDir()): string {
  const file = path.join(dataDir, 'auth-token');
  try {
    const existing = fs.readFileSync(file, 'utf8').trim();
    if (existing.length >= 32) return existing;
  } catch {
    // 文件不存在则创建
  }
  const token = crypto.randomBytes(32).toString('hex');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(file, token, { mode: 0o600 });
  return token;
}

/** 轮换 token（设置页「重新授权」时调用，扩展需重新一键授权） */
export function rotateAuthToken(dataDir: string = defaultDataDir()): string {
  const token = crypto.randomBytes(32).toString('hex');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'auth-token'), token, { mode: 0o600 });
  return token;
}

export function maskSecret(value: string): string {
  return value ? MASKED_SECRET : '';
}

export function isMaskedSecret(value: unknown): boolean {
  return typeof value === 'string' && (value === MASKED_SECRET || /^\*+$/.test(value));
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function splitHost(host: string): { hostname: string; port: number } {
  const raw = host.trim();
  if (raw.startsWith('[')) {
    const end = raw.indexOf(']');
    return {
      hostname: raw.slice(1, end),
      port: Number(raw.slice(end + 2)) || 80,
    };
  }
  const idx = raw.lastIndexOf(':');
  if (idx === -1) return { hostname: raw, port: 80 };
  return {
    hostname: raw.slice(0, idx),
    port: Number(raw.slice(idx + 1)) || 80,
  };
}

/** 开发端口 5173、生产端口 3456，以及桌面版顺延端口 3456~3465 */
export function defaultPorts(port: number): number[] {
  return [...new Set<number>([port, 5173])];
}

export function defaultOrigins(ports: number[]): string[] {
  const origins: string[] = [];
  for (const p of ports) {
    origins.push(`http://localhost:${p}`);
    origins.push(`http://127.0.0.1:${p}`);
  }
  return origins;
}

/** 扩展 origin 单独放行：它必须靠 X-PL-Token 鉴权，Cookie 对它不生效 */
export function isAllowedOrigin(origin: string, allowedOrigins: string[]): boolean {
  if (allowedOrigins.includes(origin)) return true;
  return origin.startsWith('chrome-extension://');
}

export function isAllowedHost(host: string | undefined): boolean {
  if (!host) return false;
  const { hostname } = splitHost(host);
  const h = hostname.toLowerCase();
  return h === 'localhost' || h === '127.0.0.1' || h === '::1';
}

function readCookie(req: Request, name: string): string {
  const raw = req.headers.cookie;
  if (!raw) return '';
  for (const part of raw.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim());
      } catch {
        return part.slice(eq + 1).trim();
      }
    }
  }
  return '';
}

export function resolveSecurity(options: CreateAppOptions): ResolvedSecurity {
  const port = options.port ?? (Number(process.env.PORT) || 3456);
  const dataDir = options.dataDir ?? defaultDataDir();
  const token =
    options.authToken === undefined ? getOrCreateAuthToken(dataDir) : options.authToken;
  const allowedPorts = options.allowedPorts ?? defaultPorts(port);
  return {
    enabled: token !== null,
    token: token ?? '',
    allowedOrigins: options.allowedOrigins ?? defaultOrigins(allowedPorts),
    allowedPorts,
    port,
  };
}

/**
 * 安装本地服务安全边界。顺序不可调换：
 * Host 白名单 → CORS → 跨站校验 → Cookie 下发 → API 鉴权。
 */
export function installSecurity(app: Express, sec: ResolvedSecurity): void {
  if (!sec.enabled) {
    // 测试兼容模式：显式传入 authToken: null 才走这里
    app.use(cors({ origin: true, credentials: false }));
    return;
  }

  // 1. DNS rebinding 防护：只接受回环 Host
  app.use((req, res, next) => {
    if (!isAllowedHost(req.headers.host)) {
      res.status(403).json({ error: '非法 Host：仅允许本地回环地址访问' });
      return;
    }
    next();
  });

  // 2. CORS 白名单；不再下发 Access-Control-Allow-Private-Network
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || isAllowedOrigin(origin, sec.allowedOrigins)) {
          callback(null, true);
          return;
        }
        callback(null, false);
      },
      credentials: true,
    })
  );

  // 3. CSRF 双保险：Origin / Sec-Fetch-Site
  app.use((req, res, next) => {
    const origin = req.get('origin');
    if (origin && !isAllowedOrigin(origin, sec.allowedOrigins)) {
      res.status(403).json({ error: '非法来源 Origin' });
      return;
    }
    if (req.get('sec-fetch-site') === 'cross-site') {
      res.status(403).json({ error: '拒绝跨站请求' });
      return;
    }
    next();
  });

  // 4. 同源网页无感配对：下发 HttpOnly Cookie（若已有 cookie 与当前 token 不一致则刷新）
  app.use((req, res, next) => {
    const existingCookie = readCookie(req, AUTH_COOKIE);
    if (existingCookie && timingSafeEqualStr(existingCookie, sec.token)) {
      next();
      return;
    }
    const site = req.get('sec-fetch-site');
    if (site && site !== 'same-origin' && site !== 'none') {
      next();
      return;
    }
    res.setHeader(
      'Set-Cookie',
      `${AUTH_COOKIE}=${sec.token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=86400`
    );
    next();
  });

  // 5. API 鉴权：health 用于配对放行，静态资源放行
  app.use((req, res, next) => {
    if (req.path === '/api/health' || !req.path.startsWith('/api/')) {
      next();
      return;
    }
    const bearer = (req.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
    const provided =
      (req.get(AUTH_HEADER) || '').trim() || bearer || readCookie(req, AUTH_COOKIE);
    if (!provided || !timingSafeEqualStr(provided, sec.token)) {
      res.status(401).json({
        error: '未授权：请先打开今日买首页完成本地配对，或在扩展中重新授权连接',
      });
      return;
    }
    next();
  });
}

const PRIVATE_IPV4_PATTERNS = [
  /^127\./,
  /^10\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^192\.168\./,
  /^169\.254\./,
  /^0\./,
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
];

function isPrivateIpv4(ip: string): boolean {
  return PRIVATE_IPV4_PATTERNS.some((re) => re.test(ip));
}

function hexWordsToIpv4(hiHex: string, loHex: string): string {
  const hi = Number.parseInt(hiHex, 16);
  const lo = Number.parseInt(loHex, 16);
  return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
}

export function isPrivateIpOrHost(host: string): boolean {
  const clean = host.trim().toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  if (!clean) return true;
  if (
    clean === 'localhost' ||
    clean.endsWith('.localhost') ||
    clean === 'metadata.google.internal'
  ) {
    return true;
  }
  if (net.isIPv4(clean)) {
    return isPrivateIpv4(clean);
  }
  if (net.isIPv6(clean)) {
    if (
      clean === '::1' ||
      clean === '::' ||
      /^0{1,4}(:0{1,4}){6}:0{0,3}[01]$/.test(clean)
    ) {
      return true;
    }
    // Unique local (fc00::/7) and link-local (fe80::/10)
    if (/^f[cd][0-9a-f]{2}:/.test(clean) || /^fe[89ab][0-9a-f]:/.test(clean)) {
      return true;
    }
    // IPv4-mapped IPv6 (::ffff:127.0.0.1 / ::ffff:7f00:1 / 0:0:0:0:0:ffff:7f00:1)
    const mappedDot = clean.match(/^(?:(?:0{1,4}:){5}|::)ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
    if (mappedDot) {
      return isPrivateIpv4(mappedDot[1]);
    }
    const mappedHex = clean.match(
      /^(?:(?:0{1,4}:){5}|::)ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/
    );
    if (mappedHex) {
      return isPrivateIpv4(hexWordsToIpv4(mappedHex[1], mappedHex[2]));
    }
    // Deprecated IPv4-compatible IPv6 (::7f00:1)
    const compatHex = clean.match(/^::([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (compatHex) {
      return isPrivateIpv4(hexWordsToIpv4(compatHex[1], compatHex[2]));
    }
    return false;
  }
  return isPrivateIpv4(clean);
}

export interface SafeFetchOptions {
  /** 允许 http://localhost（本地 Ollama 等），其余一律 https */
  allowLocal?: boolean;
  maxBytes?: number;
  timeoutMs?: number;
  /** 可注入的 fetch 实现，便于单元测试隔离外部网络 */
  fetchImpl?: typeof fetch;
}

/** SSRF 防护：协议、内网/元数据地址、重定向逐跳校验、响应体上限 */
export function assertSafeExternalUrl(raw: string, opts: SafeFetchOptions = {}): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('无效的 URL');
  }
  if (url.protocol !== 'https:' && !(opts.allowLocal && url.protocol === 'http:')) {
    throw new Error('仅允许 HTTPS 外部地址');
  }
  const h = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (opts.allowLocal && url.protocol === 'http:') {
    if (h !== 'localhost' && h !== '127.0.0.1' && h !== '::1') {
      throw new Error('HTTP 仅允许本机地址');
    }
    return url;
  }
  if (isPrivateIpOrHost(h)) {
    throw new Error('禁止访问内网或本机地址');
  }
  return url;
}

function combineAbortSignals(a: AbortSignal, b: AbortSignal): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  if (typeof AbortSignal.any === 'function') {
    return { signal: AbortSignal.any([a, b]), cleanup: () => {} };
  }
  const combo = new AbortController();
  const onAbort = () => combo.abort();
  if (a.aborted || b.aborted) {
    combo.abort();
    return { signal: combo.signal, cleanup: () => {} };
  }
  a.addEventListener('abort', onAbort, { once: true });
  b.addEventListener('abort', onAbort, { once: true });
  return {
    signal: combo.signal,
    cleanup: () => {
      a.removeEventListener('abort', onAbort);
      b.removeEventListener('abort', onAbort);
    },
  };
}

/** 带逐跳重定向校验的 fetch；超过 maxBytes 直接拒绝 */
export async function safeFetch(
  raw: string,
  init: RequestInit = {},
  opts: SafeFetchOptions = {},
  depth = 0
): Promise<Response> {
  if (depth > 4) throw new Error('重定向次数过多');
  const url = assertSafeExternalUrl(raw, opts);
  const hostBare = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const isLocalLoopback =
    opts.allowLocal && (hostBare === 'localhost' || hostBare === '127.0.0.1' || hostBare === '::1');
  if (!opts.fetchImpl && !isLocalLoopback && net.isIP(hostBare) === 0) {
    let addrs: Array<{ address: string }>;
    try {
      addrs = await dns.promises.lookup(hostBare, { all: true });
    } catch {
      throw new Error('域名解析失败');
    }
    if (addrs.some((a) => isPrivateIpOrHost(a.address))) {
      throw new Error('禁止访问解析到内网的地址');
    }
  }
  const maxBytes = opts.maxBytes ?? 2 * 1024 * 1024;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 8000);
  const combined = init.signal ? combineAbortSignals(init.signal, controller.signal) : null;
  let res: Response;
  try {
    const signal = combined ? combined.signal : controller.signal;
    const doFetch = opts.fetchImpl ?? fetch;
    res = await doFetch(url.toString(), {
      ...init,
      redirect: 'manual',
      signal,
    });
  } finally {
    clearTimeout(timer);
    combined?.cleanup();
  }
  if (res.status >= 300 && res.status < 400) {
    const location = res.headers.get('location');
    if (!location) throw new Error('重定向缺少 Location');
    const nextUrl = new URL(location, url);
    let nextInit: RequestInit = init;
    if (nextUrl.origin !== url.origin) {
      const headers = new Headers(init.headers);
      headers.delete('authorization');
      headers.delete('x-api-key');
      headers.delete('cookie');
      nextInit = { ...init, headers };
    }
    const method = (nextInit.method || 'GET').toUpperCase();
    if ((res.status === 301 || res.status === 302 || res.status === 303) && method === 'POST') {
      nextInit = { ...nextInit, method: 'GET', body: undefined };
    }
    return safeFetch(nextUrl.toString(), nextInit, opts, depth + 1);
  }
  const declared = Number(res.headers.get('content-length') || 0);
  if (declared > maxBytes) throw new Error('响应体过大，已拒绝读取');
  return res;
}

/** 流式读取响应体并强制累计上限，防止 Content-Length 缺失/伪造导致内存打满 */
export async function readTextLimited(
  res: Response,
  maxBytes = 2 * 1024 * 1024
): Promise<string> {
  if (!res.body) return res.text();
  const reader = res.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error('响应体过大，已中断读取');
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString('utf8');
}
