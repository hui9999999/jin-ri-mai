import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  FolderOpen,
  MapPin,
  Puzzle,
  Sparkles,
} from 'lucide-react';
import { api } from '../api';
import { authorizeExtension, isDesktopApp, openExtensionAuthInBrowser, detectExtension } from '../extBridge';

const ONBOARD_KEY = 'pl_onboarded_v1';
/** 阶段 3 上架后替换为真实的 Edge 加载项商店详情页 */
const EDGE_STORE_URL = 'https://microsoftedge.microsoft.com/addons/';

interface DesktopBridge {
  isDesktop?: boolean;
  openExtensionFolder?: () => Promise<{ ok: boolean; path?: string; error?: string }>;
}

interface OnboardingProps {
  onFinished?: () => void;
}

const LOGO_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#0D7A5F"/><text x="32" y="46" text-anchor="middle" font-family="Microsoft YaHei, PingFang SC, sans-serif" font-size="40" fill="#fff">今</text></svg>';
const LOGO_DATA_URL = `data:image/svg+xml;utf8,${encodeURIComponent(LOGO_SVG)}`;

const STEPS = [
  { label: '常驻城市', icon: MapPin },
  { label: '浏览器扩展', icon: Puzzle },
  { label: 'AI 选购助手', icon: Sparkles },
];

export function Onboarding({ onFinished }: OnboardingProps) {
  const [open, setOpen] = useState(() => !localStorage.getItem(ONBOARD_KEY));
  const [step, setStep] = useState(0);
  const [city, setCity] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [extReady, setExtReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  const desktop = (window as unknown as { plDesktop?: DesktopBridge }).plDesktop;

  useEffect(() => {
    if (!open) return;
    void detectExtension().then(setExtReady);
  }, [open]);

  if (!open) return null;

  const finish = () => {
    localStorage.setItem(ONBOARD_KEY, '1');
    setOpen(false);
    onFinished?.();
  };

  const next = () => {
    setMsg('');
    setStep((s) => Math.min(2, s + 1));
  };

  const handleDetectCity = async () => {
    setBusy(true);
    setMsg('');
    try {
      const res = await api.detectLocation();
      if (res.ok && res.city) setCity(res.city);
      else setMsg(res.error || '未能自动定位，请手动填写城市');
    } catch (err) {
      setMsg(err instanceof Error ? err.message : '定位失败');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveCity = async () => {
    setBusy(true);
    setMsg('');
    try {
      if (city.trim()) await api.updateSettings({ userCity: city.trim() });
      next();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : '保存城市失败');
    } finally {
      setBusy(false);
    }
  };

  const handleOpenFolder = async () => {
    setMsg('');
    if (!desktop?.openExtensionFolder) {
      setMsg('请在桌面版中使用此按钮；纯网页模式请手动打开应用目录下的 extension 文件夹');
      return;
    }
    const res = await desktop.openExtensionFolder();
    setMsg(res.ok ? '已打开离线扩展目录：在扩展管理页选择「加载已解压的扩展程序」即可' : `打开失败：${res.error || '未知错误'}`);
  };

  const handleAuthorize = async () => {
    setBusy(true);
    setMsg('');
    try {
      // 桌面窗口内没有扩展的 bridge.js，授权消息无人接收；改在浏览器页面里完成
      if (isDesktopApp()) {
        const opened = await openExtensionAuthInBrowser();
        setMsg(
          opened.ok
            ? '已用浏览器打开本地页面，请在浏览器窗口的「系统设置」里点「一键授权扩展连接」，完成后继续下一步。'
            : `无法自动打开浏览器：${opened.error || '请手动用 Edge 打开本地页面'}`
        );
        return;
      }
      const { token, origin } = await api.getExtensionToken();
      if (!token) {
        setMsg('当前为测试模式，无需授权扩展');
        return;
      }
      const res = await authorizeExtension({ token, origin });
      setMsg(res.ok ? `扩展已授权（服务地址 ${origin}）` : `授权失败：${res.error || '请确认扩展已安装启用后刷新页面重试'}`);
      if (res.ok) setExtReady(true);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : '授权失败');
    } finally {
      setBusy(false);
    }
  };

  const handleFinishWithKey = async () => {
    setBusy(true);
    setMsg('');
    try {
      if (apiKey.trim()) await api.updateSettings({ llmApiKey: apiKey.trim() });
      finish();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : '保存失败');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(20,34,28,0.5)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1000,
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="首次启动引导"
        style={{
          width: 'min(540px, 92vw)',
          background: 'var(--bg-surface)',
          borderRadius: 'var(--radius-lg)',
          boxShadow: '0 24px 70px rgba(20,34,28,0.28)',
          padding: 24,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 }}>
          <img src={LOGO_DATA_URL} alt="今日买" width={30} height={30} />
          <h2 style={{ margin: 0, fontSize: 18, color: 'var(--ink-primary)' }}>欢迎使用今日买</h2>
        </div>
        <p style={{ margin: '6px 0 18px', fontSize: 13, color: 'var(--ink-muted)' }}>
          3 步完成设置，全程数据只留在本机。
        </p>

        <div style={{ display: 'flex', gap: 8, marginBottom: 20 }}>
          {STEPS.map((s, i) => {
            const Icon = s.icon;
            const active = i === step;
            const done = i < step;
            return (
              <div
                key={s.label}
                style={{
                  flex: 1,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '8px 10px',
                  borderRadius: 'var(--radius-sm)',
                  border: `1px solid ${active ? 'var(--accent-deal)' : 'var(--border)'}`,
                  background: active ? 'var(--accent-deal-soft)' : 'var(--bg-subtle)',
                  color: active ? 'var(--accent-deal)' : 'var(--ink-muted)',
                  fontSize: 12,
                  fontWeight: active ? 700 : 500,
                }}
              >
                {done ? <CheckCircle2 size={14} /> : <Icon size={14} />}
                <span>{i + 1}. {s.label}</span>
              </div>
            );
          })}
        </div>

        {step === 0 && (
          <div>
            <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
              设置常驻城市
            </label>
            <p style={{ margin: '0 0 12px', fontSize: 12, color: 'var(--ink-muted)' }}>
              用于天气与选购建议的本地化判断；可随时在设置里修改。
            </p>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="例如：杭州"
                style={{ flex: 1, padding: '8px 10px', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)', fontSize: 13 }}
              />
              <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => void handleDetectCity()}>
                自动定位
              </button>
            </div>
          </div>
        )}

        {step === 1 && (
          <div>
            <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
              安装浏览器扩展（推荐）
            </label>
            <p style={{ margin: '0 0 12px', fontSize: 12, color: 'var(--ink-muted)', lineHeight: 1.6 }}>
              扩展复用你日常浏览器的登录态，用于三平台搜同款、刷新报价与同步订单物流。
              不装也能手动录入比价与盯盘。
              <br />
              当前状态：<strong style={{ color: extReady ? 'var(--accent-deal)' : 'var(--ink-secondary)' }}>
                {extReady ? '已检测到扩展' : '尚未检测到扩展'}
              </strong>
            </p>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <a className="btn btn-sm" href={EDGE_STORE_URL} target="_blank" rel="noreferrer" style={{ textDecoration: 'none' }}>
                <ExternalLink size={14} /> 前往 Edge 加载项商店
              </a>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => void handleOpenFolder()}>
                <FolderOpen size={14} /> 打开离线扩展文件夹
              </button>
              <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => void handleAuthorize()}>
                {isDesktopApp() ? '在浏览器中授权' : '一键授权连接'}
              </button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div>
            <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
              填写 AI Key（可选）
            </label>
            <p style={{ margin: '0 0 12px', fontSize: 12, color: 'var(--ink-muted)', lineHeight: 1.6 }}>
              用于 AI 选购助手与自然对话；不填也能直接比价、盯盘和看价格走势。
              Key 只保存在本机，可在设置里随时修改。
            </p>
            <input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="sk-...（留空跳过）"
              style={{ width: '100%', boxSizing: 'border-box', padding: '8px 10px', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)', fontSize: 13 }}
            />
          </div>
        )}

        {msg && (
          <div style={{ marginTop: 12, padding: '8px 10px', borderRadius: 'var(--radius-sm)', background: 'var(--bg-subtle)', fontSize: 12, color: 'var(--ink-secondary)', lineHeight: 1.5 }}>
            {msg}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 22 }}>
          <button type="button" className="btn btn-sm btn-ghost" onClick={finish}>
            跳过引导
          </button>
          <div style={{ display: 'flex', gap: 8 }}>
            {step > 0 && (
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => { setMsg(''); setStep((s) => s - 1); }}>
                上一步
              </button>
            )}
            {step === 0 && (
              <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void handleSaveCity()}>
                下一步
              </button>
            )}
            {step === 1 && <button type="button" className="btn btn-sm" onClick={next}>下一步</button>}
            {step === 2 && (
              <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void handleFinishWithKey()}>
                开始使用
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
