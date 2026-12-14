import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Loader2,
  LocateFixed,
  LogIn,
  MapPin,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { LLM_PROVIDER_PRESETS, type Platform } from '@shared/types';
import { api } from '../api';
import {
  getPlatformLoginState,
  isDesktopApp,
  openPlatformLogin,
} from '../desktopBridge';
import { PlatformBadge } from './PlatformBadge';

const ONBOARD_KEY = 'pl_onboarded_v1';

interface OnboardingProps {
  forceOpenSeq?: number;
  onFinished?: () => void;
}

const LOGO_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#0D7A5F"/><text x="32" y="46" text-anchor="middle" font-family="Microsoft YaHei, PingFang SC, sans-serif" font-size="40" fill="#fff">今</text></svg>';
const LOGO_DATA_URL = `data:image/svg+xml;utf8,${encodeURIComponent(LOGO_SVG)}`;

const STEPS = [
  { label: '平台账号', icon: ShieldCheck },
  { label: '城市与桌面', icon: MapPin },
  { label: 'AI 助手', icon: Sparkles },
];

const PREFERRED_PRESET_ORDER = [
  'deepseek',
  'dashscope',
  'zhipu',
  'moonshot',
  'openai',
  'siliconflow',
  'ollama',
];

const ORDERED_PRESETS = PREFERRED_PRESET_ORDER.map((id) =>
  LLM_PROVIDER_PRESETS.find((p) => p.id === id)
).filter((p): p is NonNullable<typeof p> => Boolean(p));

const PLATFORM_ITEMS: Array<{ key: Platform; label: string; desc: string }> = [
  { key: 'jd', label: '京东', desc: '自营 / 旗舰店搜同款、SKU 与订单同步' },
  { key: 'taobao', label: '淘宝 / 天猫', desc: '百亿补贴 / 天猫旗舰店比价与选型号' },
  { key: 'pdd', label: '拼多多', desc: '多多果园 / 百亿补贴实价检索与订单' },
];

export function Onboarding({ forceOpenSeq = 0, onFinished }: OnboardingProps) {
  const [open, setOpen] = useState(() => !localStorage.getItem(ONBOARD_KEY));
  const [step, setStep] = useState(0);
  const [desktop] = useState(() => isDesktopApp());

  // Step 1: 平台登录态
  const [loginState, setLoginState] = useState<{
    jd: boolean;
    taobao: boolean;
    pdd: boolean;
  } | null>(null);
  const [loadingLoginState, setLoadingLoginState] = useState(false);
  const [loggingInPlatform, setLoggingInPlatform] = useState<Platform | null>(null);

  // Step 2: 城市与桌面通知
  const [city, setCity] = useState('');
  const [minimizeToTray, setMinimizeToTray] = useState(true);
  const [desktopNotifications, setDesktopNotifications] = useState(true);

  // Step 3: AI 配置
  const [selectedPresetId, setSelectedPresetId] = useState('deepseek');
  const [llmBaseUrl, setLlmBaseUrl] = useState('https://api.deepseek.com/v1');
  const [llmModel, setLlmModel] = useState('deepseek-chat');
  const [apiKey, setApiKey] = useState('');
  const [hasExistingKey, setHasExistingKey] = useState(false);
  const [testingLlm, setTestingLlm] = useState(false);
  const [testMsg, setTestMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  const refreshLoginState = useCallback(async () => {
    if (!isDesktopApp()) return;
    setLoadingLoginState(true);
    try {
      const state = await getPlatformLoginState();
      if (state) setLoginState(state);
    } finally {
      setLoadingLoginState(false);
    }
  }, []);

  useEffect(() => {
    if (forceOpenSeq > 0) {
      setStep(0);
      setMsg('');
      setTestMsg(null);
      setApiKey('');
      setOpen(true);
    }
  }, [forceOpenSeq]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    void (async () => {
      try {
        const res = await api.getSettings();
        if (!active) return;
        const s = res.settings;
        setCity(s.userCity || '');
        setMinimizeToTray(s.minimizeToTray);
        setDesktopNotifications(s.desktopNotifications);
        setHasExistingKey(Boolean(s.llmApiKey));

        const normalizedUrl = (s.llmBaseUrl || '').replace(/\/+$/, '');
        const matched = LLM_PROVIDER_PRESETS.find(
          (p) => p.baseUrl && p.baseUrl === normalizedUrl
        );
        if (matched) {
          setSelectedPresetId(matched.id);
          setLlmBaseUrl(matched.baseUrl);
          setLlmModel(s.llmModel || matched.defaultModel);
        } else {
          const fallback = LLM_PROVIDER_PRESETS.find((p) => p.id === 'deepseek')!;
          setSelectedPresetId(fallback.id);
          setLlmBaseUrl(normalizedUrl || fallback.baseUrl);
          setLlmModel(s.llmModel || fallback.defaultModel);
        }
      } catch {
        // Ignore preload error on fresh boot
      }
      if (active && isDesktopApp()) {
        await refreshLoginState();
      }
    })();
    return () => {
      active = false;
    };
  }, [open, refreshLoginState]);

  if (!open) return null;

  const activePreset = LLM_PROVIDER_PRESETS.find((p) => p.id === selectedPresetId);

  const finish = () => {
    localStorage.setItem(ONBOARD_KEY, '1');
    setOpen(false);
    onFinished?.();
  };

  const handleOpenLogin = async (plat: Platform) => {
    if (loggingInPlatform) return;
    setLoggingInPlatform(plat);
    setMsg('');
    try {
      const res = await openPlatformLogin(plat);
      if (!res.ok && res.error) {
        setMsg(res.error);
      }
      await refreshLoginState();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : '打开登录窗口失败');
    } finally {
      setLoggingInPlatform(null);
    }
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

  const handleSaveStep2 = async () => {
    setBusy(true);
    setMsg('');
    try {
      const patch: {
        userCity?: string;
        minimizeToTray?: boolean;
        desktopNotifications?: boolean;
      } = {};
      if (city.trim()) patch.userCity = city.trim();
      if (desktop) {
        patch.minimizeToTray = minimizeToTray;
        patch.desktopNotifications = desktopNotifications;
      }
      if (Object.keys(patch).length > 0) {
        await api.updateSettings(patch);
      }
      setStep(2);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : '保存设置失败');
    } finally {
      setBusy(false);
    }
  };

  const handleSelectPreset = (presetId: string) => {
    const preset = LLM_PROVIDER_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setSelectedPresetId(preset.id);
    setLlmBaseUrl(preset.baseUrl);
    setLlmModel(preset.defaultModel);
    setTestMsg(null);
    setMsg('');
  };

  const handleTestLlm = async () => {
    setTestingLlm(true);
    setTestMsg(null);
    setMsg('');
    try {
      const trimmedKey = apiKey.trim();
      const res = await api.testLlm({
        llmBaseUrl,
        llmApiKey: trimmedKey,
        llmModel,
      });
      setTestMsg(
        res.ok
          ? { ok: true, text: `连通成功！模型响应：${res.reply}` }
          : { ok: false, text: `连通失败：${res.error || '请检查接口地址与 Key'}` }
      );
    } catch (err) {
      setTestMsg({
        ok: false,
        text: err instanceof Error ? err.message : '连通测试失败',
      });
    } finally {
      setTestingLlm(false);
    }
  };

  const handleFinishWithAi = async () => {
    setBusy(true);
    setMsg('');
    try {
      const trimmedKey = apiKey.trim();
      const shouldUpdate =
        Boolean(trimmedKey) ||
        selectedPresetId === 'ollama' ||
        hasExistingKey;
      if (shouldUpdate) {
        await api.updateSettings({
          llmBaseUrl: llmBaseUrl.trim(),
          llmModel: llmModel.trim(),
          ...(trimmedKey ? { llmApiKey: trimmedKey } : {}),
        });
      }
      finish();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : '保存 AI 设置失败');
    } finally {
      setBusy(false);
    }
  };

  const loggedInCount = loginState
    ? [loginState.jd, loginState.taobao, loginState.pdd].filter(Boolean).length
    : 0;

  return (
    <div className="onboard-backdrop">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="首次启动引导"
        className="onboard-modal"
      >
        <div className="onboard-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <img src={LOGO_DATA_URL} alt="今日买" width={30} height={30} />
            <div>
              <h2 style={{ margin: 0, fontSize: 17.5, color: 'var(--ink-primary)' }}>
                欢迎使用今日买
              </h2>
              <p style={{ margin: '2px 0 0', fontSize: 12.5, color: 'var(--ink-muted)' }}>
                3 步快速就绪，数据与账号凭证均只保存在本机。
              </p>
            </div>
          </div>
          <button
            type="button"
            className="btn-icon-xs"
            aria-label="关闭引导"
            title="跳过并关闭引导"
            onClick={finish}
          >
            <X size={16} />
          </button>
        </div>

        <div className="onboard-steps" role="tablist" aria-label="新手引导步骤">
          {STEPS.map((s, i) => {
            const Icon = s.icon;
            const active = i === step;
            const done = i < step;
            return (
              <button
                key={s.label}
                type="button"
                role="tab"
                aria-selected={active}
                className={`onboard-step-btn ${active ? 'is-active' : done ? 'is-done' : ''}`}
                onClick={() => {
                  setMsg('');
                  setStep(i);
                }}
              >
                {done ? <CheckCircle2 size={14} /> : <Icon size={14} />}
                <span>{i + 1}. {s.label}</span>
              </button>
            );
          })}
        </div>

        {step === 0 && (
          <div className="onboard-body">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--ink-primary)' }}>
                登录常用电商平台（推荐至少 1 个）
              </div>
              {desktop && (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  disabled={loadingLoginState}
                  onClick={() => void refreshLoginState()}
                >
                  <RefreshCw size={12} className={loadingLoginState ? 'spin' : undefined} />
                  刷新状态
                </button>
              )}
            </div>
            <p style={{ margin: '4px 0 12px', fontSize: 12, color: 'var(--ink-muted)', lineHeight: 1.55 }}>
              三平台搜同款、自动读取 SKU、价格巡检与订单物流同步共用应用内登录态（仅存本机）。也可跳过，后续在「系统设置 → 账号与桌面」随时登录。
            </p>

            {desktop ? (
              <div className="onboard-platform-list">
                {PLATFORM_ITEMS.map((plat) => {
                  const key = plat.key as 'jd' | 'taobao' | 'pdd';
                  const loggedIn = Boolean(loginState?.[key]);
                  const isBusy = loggingInPlatform === plat.key;
                  return (
                    <div key={plat.key} className="onboard-platform-row">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                        <PlatformBadge platform={plat.key} />
                        <div style={{ minWidth: 0 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <span style={{ fontWeight: 600, fontSize: 13 }}>{plat.label}</span>
                            <span className={`pill ${loggedIn ? 'pill-deal' : 'pill-neutral'}`} style={{ fontSize: 10.5 }}>
                              {loggedIn ? '已登录' : '未登录'}
                            </span>
                          </div>
                          <div style={{ fontSize: 11.5, color: 'var(--ink-muted)', marginTop: 2 }}>
                            {plat.desc}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        className={`btn btn-sm ${loggedIn ? '' : 'btn-primary'}`}
                        disabled={Boolean(loggingInPlatform)}
                        onClick={() => void handleOpenLogin(plat.key)}
                      >
                        {isBusy ? (
                          <Loader2 size={12} className="spin" />
                        ) : (
                          <LogIn size={12} />
                        )}
                        {isBusy ? '登录中...' : loggedIn ? '重新登录' : '去登录'}
                      </button>
                    </div>
                  );
                })}
                {loggedInCount > 0 && (
                  <div style={{ fontSize: 12, color: 'var(--accent-deal)', fontWeight: 600 }}>
                    已就绪 {loggedInCount} / 3 个平台账号，点击「下一步」继续。
                  </div>
                )}
              </div>
            ) : (
              <div className="onboard-msg">
                当前运行在独立网页模式下，如需免扩展同步各平台登录态与采集价格，请使用桌面客户端；网页版仍可手动录入链接与比价。
              </div>
            )}
          </div>
        )}

        {step === 1 && (
          <div className="onboard-body">
            <label style={{ display: 'block', fontSize: 13.5, fontWeight: 700, marginBottom: 4 }}>
              常驻城市与桌面提醒
            </label>
            <p style={{ margin: '0 0 12px', fontSize: 12, color: 'var(--ink-muted)', lineHeight: 1.55 }}>
              用于 AI 选购时的季节气候、及各省市国补/消费券判断；桌面托盘与弹窗让你不错过降价通知。
            </p>

            <div style={{ display: 'flex', gap: 8, marginBottom: desktop ? 14 : 0 }}>
              <input
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="例如：杭州（留空可跳过）"
                style={{
                  flex: 1,
                  padding: '8px 10px',
                  border: '1px solid var(--border-strong)',
                  borderRadius: 'var(--radius-sm)',
                  fontSize: 13,
                }}
              />
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy}
                onClick={() => void handleDetectCity()}
              >
                <LocateFixed size={13} />
                自动定位
              </button>
            </div>

            {desktop && (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                  padding: '10px 12px',
                  borderRadius: 'var(--radius-md)',
                  background: 'var(--bg-canvas)',
                  border: '1px solid var(--border)',
                }}
              >
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 12.5 }}>
                  <input
                    type="checkbox"
                    checked={minimizeToTray}
                    onChange={(e) => setMinimizeToTray(e.target.checked)}
                  />
                  关闭主窗口时最小化到系统托盘（后台继续盯盘与物流巡检）
                </label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 12.5 }}>
                  <input
                    type="checkbox"
                    checked={desktopNotifications}
                    onChange={(e) => setDesktopNotifications(e.target.checked)}
                  />
                  开启 Windows 原生弹窗提醒（达目标价 / 价保退差 / 快递派送）
                </label>
              </div>
            )}
          </div>
        )}

        {step === 2 && (
          <div className="onboard-body">
            <label style={{ display: 'block', fontSize: 13.5, fontWeight: 700, marginBottom: 4 }}>
              配置 AI 选购助手（可选）
            </label>
            <p style={{ margin: '0 0 10px', fontSize: 12, color: 'var(--ink-muted)', lineHeight: 1.55 }}>
              选好模型服务商再填 Key（留空也可直接比价、盯盘和查走势，稍后可在系统设置补充）。
            </p>

            <div className="onboard-provider-chips">
              {ORDERED_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={`preset-chip ${selectedPresetId === p.id ? 'active' : ''}`}
                  onClick={() => handleSelectPreset(p.id)}
                >
                  {p.label}
                  {p.id === 'deepseek' && '（推荐）'}
                </button>
              ))}
            </div>

            {activePreset && (
              <div style={{ fontSize: 11.5, color: 'var(--ink-muted)', marginTop: 6 }}>
                默认模型：<code>{llmModel}</code> · {activePreset.hint}
              </div>
            )}

            <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
              <input
                type="password"
                value={apiKey}
                onChange={(e) => {
                  setApiKey(e.target.value);
                  setTestMsg(null);
                }}
                placeholder={
                  selectedPresetId === 'ollama'
                    ? '本地 Ollama 无需填写 Key'
                    : hasExistingKey
                      ? '已配置密钥（留空保持原密钥不变）'
                      : 'sk-...（留空跳过）'
                }
                style={{
                  flex: 1,
                  boxSizing: 'border-box',
                  padding: '8px 10px',
                  border: '1px solid var(--border-strong)',
                  borderRadius: 'var(--radius-sm)',
                  fontSize: 13,
                }}
              />
              <button
                type="button"
                className="btn btn-sm"
                disabled={
                  testingLlm ||
                  (selectedPresetId !== 'ollama' && !apiKey.trim() && !hasExistingKey)
                }
                onClick={() => void handleTestLlm()}
              >
                {testingLlm ? <Loader2 size={12} className="spin" /> : null}
                {testingLlm ? '测试中...' : '测试连通'}
              </button>
            </div>

            {testMsg && (
              <div
                className="onboard-msg"
                style={{
                  marginTop: 10,
                  background: testMsg.ok ? 'var(--accent-deal-soft)' : 'var(--accent-amber-soft)',
                  color: testMsg.ok ? 'var(--accent-deal)' : 'var(--accent-amber)',
                }}
              >
                {testMsg.text}
              </div>
            )}
          </div>
        )}

        {msg && <div className="onboard-msg">{msg}</div>}

        <div className="onboard-footer">
          <button type="button" className="btn btn-sm btn-ghost" onClick={finish}>
            跳过引导
          </button>
          <div style={{ display: 'flex', gap: 8 }}>
            {step > 0 && (
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                disabled={busy}
                onClick={() => {
                  setMsg('');
                  setStep((s) => s - 1);
                }}
              >
                上一步
              </button>
            )}
            {step === 0 && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => {
                  setMsg('');
                  setStep(1);
                }}
              >
                下一步
              </button>
            )}
            {step === 1 && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={busy}
                onClick={() => void handleSaveStep2()}
              >
                下一步
              </button>
            )}
            {step === 2 && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={busy}
                onClick={() => void handleFinishWithAi()}
              >
                {busy ? '保存中...' : '开始使用'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
