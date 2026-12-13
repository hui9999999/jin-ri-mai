import { useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, Image as ImageIcon, Loader2, RefreshCw, Trash2, X } from 'lucide-react';
import type { PlatformHealthMap } from '@shared/types';
import type { ExtCacheStats } from '../extBridge';
import { api } from '../api';

interface BookmarkletModalProps {
  open: boolean;
  mode?: 'modal' | 'page';
  extensionReady: boolean;
  platformStatus: PlatformHealthMap | null;
  passiveSyncEnabled: boolean;
  cacheStats: ExtCacheStats | null;
  missingImageCount?: number;
  backfillingImages?: boolean;
  onResetPlatformStatus: (platform: 'jd' | 'taobao' | 'pdd' | 'all') => Promise<void>;
  onTogglePassiveSync: (enabled: boolean) => Promise<void>;
  onClearCache: () => Promise<void>;
  onBackfillImages?: () => void;
  onOpenPlatformTab?: (url: string) => Promise<void>;
  onClose?: () => void;
}

const DEFAULT_PLAT_URLS: Record<'jd' | 'taobao' | 'pdd', string> = {
  jd: 'https://www.jd.com/',
  taobao: 'https://www.taobao.com/',
  pdd: 'https://mobile.yangkeduo.com/',
};

function formatRemainClock(untilMs: number, nowMs: number): string {
  const sec = Math.max(1, Math.ceil((untilMs - nowMs) / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function BookmarkletModal({
  open,
  mode = 'modal',
  extensionReady,
  platformStatus,
  passiveSyncEnabled,
  cacheStats,
  missingImageCount = 0,
  backfillingImages = false,
  onResetPlatformStatus,
  onTogglePassiveSync,
  onClearCache,
  onBackfillImages,
  onOpenPlatformTab,
  onClose,
}: BookmarkletModalProps) {
  const [tab, setTab] = useState<'extension' | 'bookmarklet'>('extension');
  const [code, setCode] = useState('');
  const [copied, setCopied] = useState<'ext' | 'bm' | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [extPath, setExtPath] = useState('');

  useEffect(() => {
    if (!open) return;
    const origin = window.location.origin;
    void api.getBookmarklet(origin).then((res) => setCode(res.code));
  }, [open]);

  // 打包版的扩展目录在安装包的 resources/extension，开发态才是项目 extension/。
  // 从主进程读取真实路径，避免把开发机路径硬编码给用户。
  useEffect(() => {
    const bridge = (
      window as unknown as {
        plDesktop?: { getExtensionFolder?: () => Promise<string> };
      }
    ).plDesktop;
    if (!bridge?.getExtensionFolder) return;
    void bridge.getExtensionFolder().then(setExtPath).catch(() => setExtPath(''));
  }, []);

  useEffect(() => {
    if (!open || !platformStatus) return;
    const maxCooldownUntil = Math.max(
      ...(['jd', 'taobao', 'pdd'] as const).map((k) =>
        platformStatus[k]?.status === 'cooldown' ? platformStatus[k].cooldownUntil : 0
      )
    );
    if (maxCooldownUntil <= Date.now()) return;
    setNowTick(Date.now());
    const t = setInterval(() => {
      const now = Date.now();
      setNowTick(now);
      if (now >= maxCooldownUntil) clearInterval(t);
    }, 1000);
    return () => clearInterval(t);
  }, [open, platformStatus]);

  if (!open) return null;

  const isPage = mode === 'page';

  const copyText = async (text: string, kind: 'ext' | 'bm') => {
    if (!text) return;
    await navigator.clipboard.writeText(text);
    setCopied(kind);
    setTimeout(() => setCopied(null), 2000);
  };

  return (
    <div
      className={isPage ? 'page-container' : 'overlay'}
      role={isPage ? 'region' : 'dialog'}
      aria-modal={isPage ? undefined : 'true'}
      aria-label="采集通道与浏览器扩展"
    >
      <div className={isPage ? 'page-card-shell' : 'modal'}>
        <div className="modal-header">
          <h3 className="modal-title">采集通道</h3>
          {!isPage && onClose && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
              <X size={16} />
            </button>
          )}
        </div>

        <div className="modal-body" style={isPage ? { padding: '18px 22px' } : undefined}>
          <div className="segmented" style={{ alignSelf: 'flex-start' }}>
            <button
              type="button"
              className={tab === 'extension' ? 'active' : ''}
              onClick={() => setTab('extension')}
            >
              Chrome / Edge 扩展（推荐）
            </button>
            <button
              type="button"
              className={tab === 'bookmarklet' ? 'active' : ''}
              onClick={() => setTab('bookmarklet')}
            >
              免装书签工具（备用）
            </button>
          </div>

          {tab === 'extension' ? (
            <>
              <div
                style={{
                  padding: '10px 12px',
                  borderRadius: 8,
                  background: extensionReady ? 'var(--accent-deal-soft)' : 'var(--bg-subtle)',
                  color: extensionReady ? 'var(--accent-deal)' : 'var(--ink-secondary)',
                  fontSize: 13,
                  fontWeight: 600,
                }}
              >
                当前状态：
                {extensionReady
                  ? '扩展已成功连接！你可以直接在顶部搜索栏一键搜京东/淘宝/拼多多同款。'
                  : '尚未检测到扩展（按下方 3 步加载一次，刷新本页即生效）。'}
              </div>

              {!extensionReady && (
                <ol style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13 }}>
                  <li>
                    在浏览器地址栏打开 <code>chrome://extensions/</code>（Edge 打开 <code>edge://extensions/</code>）。
                  </li>
                  <li>开启右上角的 <strong>「开发者模式」</strong> 开关。</li>
                  <li>
                    点击左上角 <strong>「加载已解压的扩展程序」</strong>，选择下面这个文件夹：
                  </li>
                </ol>
              )}

              {!extensionReady && (
                <>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      padding: '8px 12px',
                      borderRadius: 8,
                      background: 'var(--bg-canvas)',
                      border: '1px solid var(--border)',
                      fontFamily: 'var(--font-mono)',
                      fontSize: 12,
                    }}
                  >
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {extPath || (typeof window !== 'undefined' &&
                  (window as unknown as { plDesktop?: { isDesktop?: boolean } }).plDesktop?.isDesktop
                    ? '正在读取扩展目录...'
                    : '请在桌面应用中打开随包附带的扩展目录（设置 → 采集通道 → 打开离线扩展文件夹）')}
                </span>
                {extPath && (
                  <>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => void copyText(extPath, 'ext')}
                    >
                      {copied === 'ext' ? <Check size={13} /> : <Copy size={13} />}
                      {copied === 'ext' ? '已复制' : '复制路径'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() => {
                        const bridge = (
                          window as unknown as {
                            plDesktop?: { openExtensionFolder?: () => Promise<unknown> };
                          }
                        ).plDesktop;
                        void bridge?.openExtensionFolder?.();
                      }}
                    >
                      <ExternalLink size={13} /> 打开文件夹
                    </button>
                  </>
                )}
              </div>
                </>
              )}

              <div style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>
                {extensionReady
                  ? '如需在浏览器逛电商页时点扩展图标一键采集，才需要在 Edge 中单独安装浏览器扩展。桌面端已内置，无需额外操作。'
                  : '加载后不仅能让「三平台搜同款」复用你日常登录态免风控，在逛任意电商商品页时点浏览器右上角扩展图标，也能一键采集并自动按同链接去重更新。'}
              </div>

              {extensionReady && platformStatus && (
                <div
                  style={{
                    padding: 12,
                    borderRadius: 10,
                    background: 'var(--bg-canvas)',
                    border: '1px solid var(--border)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                    }}
                  >
                    <span style={{ fontWeight: 700, fontSize: 13 }}>通道治理 &amp; 浏览自动同步</span>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {missingImageCount > 0 && onBackfillImages && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={backfillingImages}
                          onClick={onBackfillImages}
                        >
                          {backfillingImages ? (
                            <Loader2 size={12} className="spin" />
                          ) : (
                            <ImageIcon size={12} />
                          )}
                          {backfillingImages ? '补图中...' : `补抓缺图商品 (${missingImageCount})`}
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => void onResetPlatformStatus('all')}
                      >
                        <RefreshCw size={12} />
                        重置冷却
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => void onClearCache()}
                      >
                        <Trash2 size={12} />
                        清空本地缓存
                      </button>
                    </div>
                  </div>

                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    {(['jd', 'taobao', 'pdd'] as const).map((platKey) => {
                      const item = platformStatus[platKey];
                      const isCooling = item?.status === 'cooldown' && item.cooldownUntil > nowTick;
                      const isLogin = item?.status === 'needs_login';
                      const label = platKey === 'jd' ? '京东' : platKey === 'taobao' ? '淘宝/天猫' : '拼多多';
                      const targetUrl = item?.lastUrl || DEFAULT_PLAT_URLS[platKey];
                      return (
                        <span
                          key={platKey}
                          className={`health-chip is-${isCooling ? 'cooldown' : isLogin ? 'needs_login' : 'ok'}`}
                        >
                          <span className={`health-dot ${isCooling ? 'cooldown' : isLogin ? 'needs_login' : 'ok'}`} />
                          <span>{label}</span>
                          <strong className="num">
                            {isCooling
                              ? `冷却 ${formatRemainClock(item.cooldownUntil, nowTick)}`
                              : isLogin
                                ? '需登录'
                                : '正常'}
                          </strong>
                          {(isCooling || isLogin) && onOpenPlatformTab && (
                            <button
                              type="button"
                              className="health-mini-btn"
                              onClick={() => void onOpenPlatformTab(targetUrl)}
                            >
                              去平台页
                              <ExternalLink size={10} style={{ marginLeft: 2 }} />
                            </button>
                          )}
                          {(isCooling || isLogin) && (
                            <button
                              type="button"
                              className="health-mini-btn"
                              onClick={() => void onResetPlatformStatus(platKey)}
                            >
                              已恢复
                            </button>
                          )}
                        </span>
                      );
                    })}
                  </div>

                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      flexWrap: 'wrap',
                      fontSize: 12.5,
                    }}
                  >
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={passiveSyncEnabled}
                        onChange={(e) => void onTogglePassiveSync(e.target.checked)}
                      />
                      <span>浏览商品页时自动同步账本价格（0 风控）</span>
                    </label>
                    {cacheStats && (
                      <span className="num" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                        本地缓存：搜索 {cacheStats.searchCount} · 详情 {cacheStats.detailCount} · SKU {cacheStats.skuCount}
                      </span>
                    )}
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              <p style={{ margin: 0, fontSize: 13.5, color: 'var(--ink-secondary)' }}>
                如果你暂不方便加载扩展，也可以把下方书签按钮拖到书签栏，在商品详情页点击抓取单品价格：
              </p>

              <div
                style={{
                  padding: 14,
                  borderRadius: 10,
                  background: 'var(--bg-canvas)',
                  border: '1px dashed var(--border-strong)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  flexWrap: 'wrap',
                }}
              >
                <div>
                  <div style={{ fontWeight: 700, fontSize: 13.5 }}>拖拽到浏览器书签栏</div>
                  <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                    Ctrl+Shift+B 可显示书签栏
                  </div>
                </div>
                {code && (
                  <a
                    href={code}
                    className="btn btn-primary"
                    onClick={(e) => e.preventDefault()}
                  >
                    采集到今日买
                  </a>
                )}
              </div>

              <div className="field">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <label>或复制书签脚本手动添加</label>
                  <button type="button" className="btn btn-sm" onClick={() => void copyText(code, 'bm')}>
                    {copied === 'bm' ? <Check size={13} /> : <Copy size={13} />}
                    {copied === 'bm' ? '已复制' : '复制脚本'}
                  </button>
                </div>
                <textarea
                  readOnly
                  rows={4}
                  value={code}
                  style={{ fontFamily: 'var(--font-mono)', fontSize: 11.5 }}
                />
              </div>
            </>
          )}
        </div>

        {!isPage && onClose && (
          <div className="modal-footer">
            <button type="button" className="btn btn-primary" onClick={onClose}>
              我知道了
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
