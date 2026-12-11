import { useEffect, useState } from 'react';
import { Download, X } from 'lucide-react';
import { api } from '../api';

interface UpdateInfo {
  ok: boolean;
  configured: boolean;
  currentVersion: string;
  latestVersion: string | null;
  hasUpdate: boolean;
  releaseUrl: string | null;
  releaseNotes: string;
  error?: string;
}

interface DesktopBridge {
  openExternal?: (url: string) => Promise<{ ok: boolean; error?: string }>;
}

const IGNORE_KEY = 'pl_update_ignored';

/** 启动时静默检查 GitHub Releases；有新版本才提示，失败完全静默不影响主功能 */
export function UpdatePrompt() {
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState('');

  /** 静默检查一次，发现新版本且未被忽略则显示提示 */
  const probe = () => {
    void api
      .checkUpdate()
      .then((res) => {
        setInfo(res);
        if (
          res.hasUpdate &&
          res.latestVersion &&
          localStorage.getItem(IGNORE_KEY) !== res.latestVersion
        ) {
          setVisible(true);
        }
      })
      .catch(() => {
        /* 网络失败静默降级 */
      });
  };

  useEffect(() => {
    probe();
    // 应用可能长时间开着：定时复查 + 窗口重新聚焦时复查，避免错过发布后的新版本
    const timer = window.setInterval(probe, 30 * 60 * 1000);
    const onFocus = () => probe();
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, []);

  if (!visible || !info?.hasUpdate || !info.latestVersion) return null;

  const desktop = (window as unknown as { plDesktop?: DesktopBridge }).plDesktop;

  const openRelease = () => {
    const url = info.releaseUrl;
    if (!url) return;
    if (desktop?.openExternal) {
      void desktop.openExternal(url).then((res) => {
        if (!res.ok) setError(res.error || '打开下载页失败');
      });
    } else {
      window.open(url, '_blank', 'noreferrer');
    }
  };

  const dismiss = (remember: boolean) => {
    if (remember && info.latestVersion) {
      localStorage.setItem(IGNORE_KEY, info.latestVersion);
    }
    setVisible(false);
  };

  return (
    <div
      role="status"
      aria-label="发现新版本"
      style={{
        position: 'fixed',
        right: 20,
        bottom: 20,
        zIndex: 900,
        width: 'min(340px, 90vw)',
        background: 'var(--bg-surface)',
        border: '1px solid var(--border)',
        borderRadius: 'var(--radius-md)',
        boxShadow: '0 14px 40px rgba(20,34,28,0.2)',
        padding: 16,
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
        <div>
          <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--ink-primary)' }}>
            发现新版本 {info.latestVersion}
          </div>
          <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 3 }}>
            当前版本 {info.currentVersion}
          </div>
        </div>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          aria-label="关闭更新提示"
          onClick={() => dismiss(false)}
          style={{ padding: 4 }}
        >
          <X size={14} />
        </button>
      </div>

      {info.releaseNotes && (
        <p style={{ margin: '10px 0 0', fontSize: 12, color: 'var(--ink-secondary)', lineHeight: 1.6, maxHeight: 80, overflow: 'hidden' }}>
          {info.releaseNotes}
        </p>
      )}
      {error && (
        <p style={{ margin: '8px 0 0', fontSize: 12, color: 'var(--accent-alert)' }}>{error}</p>
      )}

      <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
        <button type="button" className="btn btn-sm" onClick={openRelease}>
          <Download size={14} /> 下载更新
        </button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => dismiss(true)}>
          忽略此版本
        </button>
      </div>
    </div>
  );
}
