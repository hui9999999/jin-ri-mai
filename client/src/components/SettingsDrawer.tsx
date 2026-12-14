import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bell,
  Bot,
  Check,
  CheckCircle2,
  Database,
  Download,
  Globe,
  LocateFixed,
  LogIn,
  LogOut,
  MapPin,
  Monitor,
  Moon,
  Palette,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  Sun,
  Trash2,
  Truck,
  Upload,
  X,
} from 'lucide-react';
import {
  LLM_PROVIDER_PRESETS,
  type AppSettings,
  type LedgerBackupPayload,
  type LogisticsProvider,
  type WebhookType,
  type WebSearchProvider,
} from '@shared/types';
import { api, isMaskedSecretInput } from '../api';
import {
  clearPlatformCookies,
  getPlatformLoginState,
  isDesktopApp,
  openOrderLoginViaDesktop,
  openPlatformLogin,
  testDesktopNotification,
} from '../desktopBridge';
import { APP_VERSION } from '@shared/appMeta';
import { THEME_ACCENTS, useTheme, type ThemeMode } from '../theme';

type SettingsTab = 'general' | 'ai' | 'location' | 'alerts' | 'logistics' | 'data';

interface SettingsDrawerProps {
  open: boolean;
  mode?: 'drawer' | 'page';
  onClose?: () => void;
  onDemoChanged: () => Promise<void>;
  onOpenOnboarding?: () => void;
}

export function SettingsDrawer({
  open,
  mode = 'drawer',
  onClose,
  onDemoChanged,
  onOpenOnboarding,
}: SettingsDrawerProps) {
  const desktop = isDesktopApp();
  const { config: themeConfig, effectiveMode, setMode: setThemeMode, setAccent: setThemeAccent } = useTheme();
  const [activeTab, setActiveTab] = useState<SettingsTab>(desktop ? 'general' : 'ai');
  const [form, setForm] = useState<AppSettings | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [testingLlm, setTestingLlm] = useState(false);
  const [testingWebSearch, setTestingWebSearch] = useState(false);
  const [detectingCity, setDetectingCity] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testingWebhook, setTestingWebhook] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateMsg, setUpdateMsg] = useState('');
  const [updateReleaseUrl, setUpdateReleaseUrl] = useState<string | null>(null);
  const [includeSecretsBackup, setIncludeSecretsBackup] = useState(false);
  const [restoreMode, setRestoreMode] = useState<'replace' | 'merge'>('replace');
  const [backingUp, setBackingUp] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const backupFileRef = useRef<HTMLInputElement | null>(null);
  const [loginState, setLoginState] = useState<{
    jd: boolean;
    taobao: boolean;
    pdd: boolean;
  } | null>(null);
  const [loadingLoginState, setLoadingLoginState] = useState(false);
  const [busyAccountKey, setBusyAccountKey] = useState<string | null>(null);
  const [accountNotice, setAccountNotice] = useState('');
  const [testingNotify, setTestingNotify] = useState(false);

  const refreshLoginState = useCallback(async () => {
    if (!isDesktopApp()) return;
    setLoadingLoginState(true);
    try {
      const state = await getPlatformLoginState();
      setLoginState(state);
    } finally {
      setLoadingLoginState(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setStatusMsg('');
    setAccountNotice('');
    setModels([]);
    void api.getSettings().then((res) => setForm(res.settings));
    void refreshLoginState();
  }, [open, refreshLoginState]);

  if (!open || !form) return null;

  const activePreset = LLM_PROVIDER_PRESETS.find(
    (p) => p.baseUrl && p.baseUrl === form.llmBaseUrl.replace(/\/+$/, '')
  );

  const handleSelectPreset = (presetId: string) => {
    const preset = LLM_PROVIDER_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setModels([]);
    setForm({
      ...form,
      llmBaseUrl: preset.baseUrl || form.llmBaseUrl,
      llmModel: preset.defaultModel || form.llmModel,
    });
    setStatusMsg(preset.hint);
  };

  const handleFetchModels = async () => {
    setFetchingModels(true);
    setStatusMsg('');
    try {
      const res = await api.fetchLlmModels(
        form.llmBaseUrl,
        isMaskedSecretInput(form.llmApiKey) ? '' : form.llmApiKey
      );
      if (res.ok && res.models.length > 0) {
        setModels(res.models);
        if (!res.models.includes(form.llmModel)) {
          setForm({ ...form, llmModel: res.models[0] });
        }
        setStatusMsg(`已拉取 ${res.models.length} 个可用模型，可在下拉框直接选择。`);
      } else {
        setStatusMsg(res.error || '未拉取到模型列表，请检查 URL/Key 或直接手填模型名。');
      }
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : '拉取模型失败');
    } finally {
      setFetchingModels(false);
    }
  };

  const handleTestLlm = async () => {
    setTestingLlm(true);
    setStatusMsg('');
    try {
      const res = await api.testLlm({
        llmBaseUrl: form.llmBaseUrl,
        llmApiKey: isMaskedSecretInput(form.llmApiKey) ? '' : form.llmApiKey,
        llmModel: form.llmModel,
      });
      setStatusMsg(res.ok ? `模型连通成功！响应：${res.reply}` : `连通失败：${res.error}`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : '连通测试失败');
    } finally {
      setTestingLlm(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setStatusMsg('');
    try {
      // 设置接口返回的是掩码占位符；未编辑的密钥字段一律不回传，避免覆盖真实 Key
      const payload: Partial<AppSettings> = { ...form };
      if (isMaskedSecretInput(form.llmApiKey)) delete payload.llmApiKey;
      if (isMaskedSecretInput(form.webSearchApiKey)) delete payload.webSearchApiKey;
      if (isMaskedSecretInput(form.logisticsApiKey)) delete payload.logisticsApiKey;
      const res = await api.updateSettings(payload);
      setForm(res.settings);
      setStatusMsg('设置已保存。');
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    setUpdateMsg('');
    setUpdateReleaseUrl(null);
    try {
      const info = await api.checkUpdate(true);
      if (!info.configured) {
        setUpdateMsg('尚未配置更新源（阶段 3 建好 GitHub 仓库后自动启用）');
      } else if (info.error) {
        setUpdateMsg(`检查失败：${info.error}`);
      } else if (info.hasUpdate) {
        setUpdateMsg(`发现新版本 ${info.latestVersion}（当前 ${info.currentVersion}）`);
        setUpdateReleaseUrl(info.releaseUrl);
      } else {
        setUpdateMsg(`已是最新版本 ${info.currentVersion}`);
      }
    } catch (err) {
      setUpdateMsg(err instanceof Error ? err.message : '检查更新失败');
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleTestWebhook = async () => {
    setTestingWebhook(true);
    setStatusMsg('');
    try {
      const res = await api.testWebhook({
        webhookUrl: form.webhookUrl,
        webhookType: form.webhookType,
      });
      setStatusMsg(res.ok ? '测试推送发送成功！' : `推送失败：${res.error}`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : '推送失败');
    } finally {
      setTestingWebhook(false);
    }
  };

  const isPage = mode === 'page';

  const navItems: Array<{
    key: SettingsTab;
    label: string;
    icon: typeof ShieldCheck;
  }> = [
    { key: 'general', label: desktop ? '账号与桌面' : '通用与更新', icon: ShieldCheck },
    { key: 'ai', label: 'AI 与联网', icon: Bot },
    { key: 'location', label: '城市与天气', icon: MapPin },
    { key: 'alerts', label: '提醒与推送', icon: Bell },
    { key: 'logistics', label: '物流监控', icon: Truck },
    { key: 'data', label: '数据与备份', icon: Database },
  ];

  return (
    <div
      className={isPage ? 'page-container is-settings' : 'drawer-overlay'}
      role={isPage ? 'region' : 'dialog'}
      aria-modal={isPage ? undefined : 'true'}
      aria-label="系统设置"
    >
      <div className={isPage ? 'page-card-shell' : 'drawer'}>
        <div className="modal-header">
          <h3 className="modal-title">系统设置</h3>
          {isPage ? (
            <span className="pill pill-neutral" style={{ fontSize: 11.5 }}>
              v{APP_VERSION}
            </span>
          ) : (
            onClose && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
                <X size={16} />
              </button>
            )
          )}
        </div>

        <form
          onSubmit={handleSave}
          style={{
            display: 'flex',
            flexDirection: 'column',
            flex: 1,
            minHeight: 0,
            overflow: 'hidden',
          }}
        >
          <div className={`settings-layout ${isPage ? '' : 'is-drawer'}`}>
            <nav className="settings-subnav" role="tablist" aria-label="系统设置分类">
              <div className="settings-subnav-sticky">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      className={`settings-subnav-item ${active ? 'is-active' : ''}`}
                      onClick={() => {
                        setStatusMsg('');
                        setActiveTab(item.key);
                      }}
                    >
                      <Icon size={15} />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </nav>

            <div className="settings-content-col">
              <div
                className="modal-body"
                style={isPage ? { padding: '20px 24px', flex: 1 } : undefined}
              >
                {activeTab === 'general' && (
                  <>
                    {desktop && (
                      <>
                        <div>
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 8,
                              marginBottom: 6,
                            }}
                          >
                            <h4
                              style={{
                                margin: 0,
                                fontSize: 13.5,
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 6,
                              }}
                            >
                              <ShieldCheck size={15} />
                              平台账号状态（共享持久化登录态）
                            </h4>
                            <button
                              type="button"
                              className="btn btn-sm"
                              disabled={loadingLoginState}
                              onClick={() => void refreshLoginState()}
                            >
                              <RefreshCw size={12} className={loadingLoginState ? 'spin' : undefined} />
                              刷新状态
                            </button>
                          </div>
                          <p style={{ margin: '0 0 10px', fontSize: 12, color: 'var(--ink-muted)' }}>
                            搜索、刷新报价、SKU 切换与订单同步共用应用内登录态（仅保存在本机）。若遇到风控验证或需切换账号，可在此重新登录或清除对应平台 Cookie。
                          </p>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                            {(
                              [
                                { key: 'jd', label: '京东' },
                                { key: 'taobao', label: '淘宝 / 天猫' },
                                { key: 'pdd', label: '拼多多' },
                              ] as const
                            ).map((plat) => {
                              const loggedIn = Boolean(loginState?.[plat.key]);
                              return (
                                <div
                                  key={plat.key}
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'space-between',
                                    gap: 10,
                                    flexWrap: 'wrap',
                                    padding: '8px 12px',
                                    borderRadius: 10,
                                    border: '1px solid var(--border)',
                                    background: 'var(--bg-subtle)',
                                  }}
                                >
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                    <strong style={{ fontSize: 13 }}>{plat.label}</strong>
                                    <span
                                      className={`pill ${loggedIn ? 'pill-deal' : 'pill-neutral'}`}
                                      style={{ fontSize: 11.5 }}
                                    >
                                      {loginState === null
                                        ? '检测中...'
                                        : loggedIn
                                          ? '已登录'
                                          : '未登录'}
                                    </span>
                                  </div>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                    <button
                                      type="button"
                                      className="btn btn-sm"
                                      disabled={busyAccountKey !== null}
                                      onClick={async () => {
                                        setBusyAccountKey(`login:${plat.key}`);
                                        setAccountNotice('');
                                        try {
                                          const res = await openPlatformLogin(plat.key);
                                          await refreshLoginState();
                                          setAccountNotice(
                                            res.loggedIn
                                              ? `${plat.label} 已完成登录并保存会话。`
                                              : `已关闭 ${plat.label} 登录窗口。`
                                          );
                                        } finally {
                                          setBusyAccountKey(null);
                                        }
                                      }}
                                    >
                                      <LogIn size={12} />
                                      {loggedIn ? '重新登录' : '登录'}
                                    </button>
                                    <button
                                      type="button"
                                      className="btn btn-sm"
                                      disabled={busyAccountKey !== null}
                                      onClick={async () => {
                                        setBusyAccountKey(`order:${plat.key}`);
                                        setAccountNotice('');
                                        try {
                                          const res = await openOrderLoginViaDesktop(plat.key);
                                          await refreshLoginState();
                                          setAccountNotice(
                                            res.loggedIn
                                              ? `${plat.label} 订单页已完成登录，可自动同步运单与物流。`
                                              : `已关闭 ${plat.label} 订单页登录窗口。`
                                          );
                                        } finally {
                                          setBusyAccountKey(null);
                                        }
                                      }}
                                    >
                                      订单页登录
                                    </button>
                                    <button
                                      type="button"
                                      className="btn btn-sm btn-ghost"
                                      disabled={busyAccountKey !== null || !loggedIn}
                                      onClick={async () => {
                                        setBusyAccountKey(`clear:${plat.key}`);
                                        setAccountNotice('');
                                        try {
                                          const res = await clearPlatformCookies(plat.key);
                                          await refreshLoginState();
                                          setAccountNotice(
                                            res.ok
                                              ? `已清除 ${plat.label} 登录态（共移除 ${res.removed} 条 Cookie）。`
                                              : res.error || `清除 ${plat.label} 登录态失败`
                                          );
                                        } finally {
                                          setBusyAccountKey(null);
                                        }
                                      }}
                                    >
                                      <LogOut size={12} />
                                      退出登录
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                          {accountNotice && (
                            <div style={{ marginTop: 8, fontSize: 12, color: 'var(--ink-secondary)' }}>
                              {accountNotice}
                            </div>
                          )}
                        </div>

                        <hr className="settings-section-divider" />

                        <div>
                          <h4
                            style={{
                              margin: '0 0 8px',
                              fontSize: 13.5,
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 6,
                            }}
                          >
                            <Bell size={15} />
                            桌面端托盘与系统通知
                          </h4>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}>
                              <input
                                type="checkbox"
                                checked={form.minimizeToTray}
                                onChange={(e) =>
                                  setForm({ ...form, minimizeToTray: e.target.checked })
                                }
                              />
                              关闭主窗口时最小化到系统托盘（保持后台自动盯盘与采集）
                            </label>
                            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}>
                              <input
                                type="checkbox"
                                checked={form.desktopNotifications}
                                onChange={(e) =>
                                  setForm({ ...form, desktopNotifications: e.target.checked })
                                }
                              />
                              开启 Windows 桌面原生弹窗提醒（降价 / 价保退差 / 物流变动）
                            </label>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                              <button
                                type="button"
                                className="btn btn-sm"
                                disabled={testingNotify}
                                onClick={async () => {
                                  setTestingNotify(true);
                                  setStatusMsg('');
                                  try {
                                    const res = await testDesktopNotification();
                                    setStatusMsg(
                                      res.ok
                                        ? '已触发桌面测试通知，请查看系统右下角通知提示。'
                                        : res.error || '发送桌面测试通知失败'
                                    );
                                  } finally {
                                    setTestingNotify(false);
                                  }
                                }}
                              >
                                <Bell size={13} />
                                {testingNotify ? '发送中...' : '发送测试桌面通知'}
                              </button>
                              <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                                记得点击底部「保存设置」使托盘与通知开关持久化生效
                              </span>
                            </div>
                          </div>
                        </div>

                        <hr className="settings-section-divider" />
                      </>
                    )}

                    <div>
                      <h4
                        style={{
                          margin: '0 0 8px',
                          fontSize: 13.5,
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 6,
                        }}
                      >
                        <Palette size={15} />
                        外观与主题（实时生效）
                      </h4>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                          <span style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>外观模式：</span>
                          <div className="segmented" role="group" aria-label="外观模式">
                            {(
                              [
                                { id: 'light', label: '浅色', icon: Sun },
                                { id: 'dark', label: '深色', icon: Moon },
                                { id: 'system', label: '跟随系统', icon: Monitor },
                              ] as Array<{ id: ThemeMode; label: string; icon: typeof Sun }>
                            ).map((item) => {
                              const Icon = item.icon;
                              return (
                                <button
                                  key={item.id}
                                  type="button"
                                  className={themeConfig.mode === item.id ? 'active' : ''}
                                  onClick={() => setThemeMode(item.id)}
                                  style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                                >
                                  <Icon size={12} />
                                  {item.label}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        <div>
                          <div style={{ fontSize: 12.5, color: 'var(--ink-secondary)', marginBottom: 8 }}>
                            配色风格：
                          </div>
                          <div className="theme-accent-grid">
                            {THEME_ACCENTS.map((item) => {
                              const selected = themeConfig.accent === item.id;
                              const swatch =
                                effectiveMode === 'dark' ? item.darkSwatch : item.lightSwatch;
                              return (
                                <button
                                  key={item.id}
                                  type="button"
                                  className={`theme-accent-card ${selected ? 'is-active' : ''}`}
                                  aria-pressed={selected}
                                  onClick={() => setThemeAccent(item.id)}
                                >
                                  <div
                                    className="theme-swatch-preview"
                                    style={{ background: swatch.canvas }}
                                  >
                                    <div
                                      className="theme-swatch-card"
                                      style={{ background: swatch.surface }}
                                    >
                                      <span
                                        className="theme-swatch-bar"
                                        style={{ background: swatch.accent }}
                                      />
                                      <span
                                        className="theme-swatch-line"
                                        style={{ background: swatch.accent, opacity: 0.35 }}
                                      />
                                    </div>
                                    {selected && (
                                      <span
                                        className="theme-swatch-check"
                                        style={{
                                          background: swatch.accent,
                                          color: swatch.surface,
                                        }}
                                      >
                                        <Check size={10} />
                                      </span>
                                    )}
                                  </div>
                                  <div className="theme-accent-name">{item.label}</div>
                                  <div className="theme-accent-desc">{item.desc}</div>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    </div>

                    <hr className="settings-section-divider" />

                    <div>
                      <h4 style={{ margin: '0 0 8px', fontSize: 13.5 }}>版本与更新</h4>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={checkingUpdate}
                          onClick={handleCheckUpdate}
                        >
                          {checkingUpdate ? '检查中...' : '检查更新'}
                        </button>
                        {onOpenOnboarding && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={onOpenOnboarding}
                          >
                            <Sparkles size={13} />
                            重新打开新手引导
                          </button>
                        )}
                        <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                          当前版本 v{APP_VERSION}
                        </span>
                        {updateMsg && (
                          <span style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>{updateMsg}</span>
                        )}
                        {updateReleaseUrl && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => {
                              const desktopBridge = (
                                window as unknown as {
                                  plDesktop?: { openExternal?: (url: string) => Promise<{ ok: boolean; error?: string }> };
                                }
                              ).plDesktop;
                              if (desktopBridge?.openExternal) void desktopBridge.openExternal(updateReleaseUrl);
                              else window.open(updateReleaseUrl, '_blank', 'noreferrer');
                            }}
                          >
                            <Download size={14} /> 下载更新
                          </button>
                        )}
                      </div>
                    </div>
                  </>
                )}

                {activeTab === 'ai' && (
                  <>
                    <div>
                      <h4 style={{ margin: '0 0 6px', fontSize: 13.5 }}>通用大模型接入（填入 API URL + Key 自动选模型）</h4>
              <p style={{ margin: '0 0 10px', fontSize: 12, color: 'var(--ink-muted)' }}>
                统一兼容 OpenAI 协议。选一个服务商预设或自填兼容 Base URL 与 Key，点「拉取可选模型」即可选择对应模型；留空 Key 时自动用本地规则引擎兜底。
              </p>

              <div className="promo-presets">
                {LLM_PROVIDER_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={`preset-chip ${activePreset?.id === p.id ? 'active' : ''}`}
                    onClick={() => handleSelectPreset(p.id)}
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div className="field">
                  <label>API Base URL</label>
                  <input
                    value={form.llmBaseUrl}
                    onChange={(e) => setForm({ ...form, llmBaseUrl: e.target.value })}
                    placeholder="https://api.openai.com/v1"
                  />
                </div>
                <div className="field">
                  <label>API Key</label>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input
                      style={{ flex: 1 }}
                      type="password"
                      value={form.llmApiKey}
                      onChange={(e) => setForm({ ...form, llmApiKey: e.target.value })}
                      placeholder="sk-..."
                    />
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={fetchingModels || !form.llmBaseUrl.trim()}
                      onClick={() => void handleFetchModels()}
                    >
                      <RefreshCw size={13} />
                      {fetchingModels ? '拉取中...' : '拉取可选模型'}
                    </button>
                  </div>
                </div>

                <div className="field">
                  <label>主力对话与选购模型</label>
                  <div style={{ display: 'flex', gap: 8 }}>
                    {models.length > 0 ? (
                      <select
                        style={{ flex: 1 }}
                        value={models.includes(form.llmModel) ? form.llmModel : '__custom__'}
                        onChange={(e) => {
                          if (e.target.value !== '__custom__') {
                            setForm({ ...form, llmModel: e.target.value });
                          }
                        }}
                      >
                        {models.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                        {!models.includes(form.llmModel) && (
                          <option value="__custom__">手动输入：{form.llmModel}</option>
                        )}
                      </select>
                    ) : (
                      <input
                        style={{ flex: 1 }}
                        value={form.llmModel}
                        onChange={(e) => setForm({ ...form, llmModel: e.target.value })}
                        placeholder="gpt-4o-mini / deepseek-chat / qwen-plus"
                      />
                    )}
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={testingLlm}
                      onClick={() => void handleTestLlm()}
                    >
                      <CheckCircle2 size={13} />
                      {testingLlm ? '测试中' : '测试连通'}
                    </button>
                  </div>
                  {models.length > 0 && (
                    <input
                      style={{ marginTop: 6 }}
                      value={form.llmModel}
                      onChange={(e) => setForm({ ...form, llmModel: e.target.value })}
                      placeholder="也可在此直接微调模型 ID"
                    />
                  )}
                </div>

                <div className="field">
                  <label>视觉识图模型（用于购物车截图识价，留空则复用主模型）</label>
                  {models.length > 0 ? (
                    <select
                      value={form.llmVisionModel}
                      onChange={(e) => setForm({ ...form, llmVisionModel: e.target.value })}
                    >
                      <option value="">跟随主力模型（{form.llmModel}）</option>
                      {models.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      value={form.llmVisionModel}
                      onChange={(e) => setForm({ ...form, llmVisionModel: e.target.value })}
                      placeholder="留空复用主模型，或填 qwen-vl-max / gpt-4o"
                    />
                  )}
                </div>
              </div>
            </div>

            <hr style={{ border: 'none', borderTop: '1px solid var(--border)', width: '100%' }} />

            <div>
              <h4 style={{ margin: '0 0 6px', fontSize: 13.5 }}>实时联网搜索（AI 选购最新机型与资讯）</h4>
              <p style={{ margin: '0 0 10px', fontSize: 12, color: 'var(--ink-muted)' }}>
                若上方接入的是 <strong>DeepSeek 官方接口</strong>，「自动」会直接复用 DeepSeek Key 调用官方搜索（<code>/v1/tools/search</code>）；否则自动使用内置 <strong>Bing 网页+资讯检索（免 Key）</strong>，也可填写 Tavily / 博查 Bocha / Serper 密钥。
              </p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div className="field">
                  <label>联网搜索引擎</label>
                  <select
                    value={form.webSearchProvider}
                    onChange={(e) =>
                      setForm({ ...form, webSearchProvider: e.target.value as WebSearchProvider })
                    }
                  >
                    <option value="auto">自动（DeepSeek Key 优先官方搜 / 其余免 Key 用 Bing）</option>
                    <option value="deepseek">DeepSeek 官方联网搜索（复用上方 DeepSeek Key）</option>
                    <option value="bing">Bing 实时搜索（免 Key）</option>
                    <option value="tavily">Tavily Search API（需 Key）</option>
                    <option value="bocha">博查 Bocha AI 中文搜索（需 Key）</option>
                    <option value="serper">Serper Google 搜索（需 Key）</option>
                  </select>
                </div>

                <div className="field">
                  <label>搜索 API Key（用 DeepSeek 官方搜或内置 Bing 时留空即可）</label>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input
                      style={{ flex: 1 }}
                      type="password"
                      value={form.webSearchApiKey}
                      onChange={(e) => setForm({ ...form, webSearchApiKey: e.target.value })}
                      placeholder="选填：tvly-... / sk-..."
                    />
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={testingWebSearch}
                      onClick={async () => {
                        setTestingWebSearch(true);
                        setStatusMsg('');
                        try {
                          const res = await api.testWebSearch({
                            webSearchProvider: form.webSearchProvider,
                            webSearchApiKey: isMaskedSecretInput(form.webSearchApiKey)
                              ? undefined
                              : form.webSearchApiKey,
                            llmBaseUrl: form.llmBaseUrl,
                            llmApiKey: isMaskedSecretInput(form.llmApiKey)
                              ? ''
                              : form.llmApiKey,
                          });
                          setStatusMsg(
                            res.ok
                              ? `联网搜索测试成功（${res.provider}），命中 ${res.count} 条结果，如：${res.items[0]?.title || ''}`
                              : `联网测试未命中：${res.error || '请检查网络或更换搜索源'}`
                          );
                        } catch (err) {
                          setStatusMsg(err instanceof Error ? err.message : '联网测试失败');
                        } finally {
                          setTestingWebSearch(false);
                        }
                      }}
                    >
                      <Globe size={13} />
                      {testingWebSearch ? '检索中...' : '测试联网搜索'}
                    </button>
                  </div>
                </div>
              </div>
            </div>
                  </>
                )}

                {activeTab === 'location' && (
                  <div>
              <h4 style={{ margin: '0 0 6px', fontSize: 13.5 }}>常驻城市与天气感知（AI 选购与国补联动）</h4>
              <p style={{ margin: '0 0 10px', fontSize: 12, color: 'var(--ink-secondary)' }}>
                供 AI 选购助手在服饰/寝具/季节家电、各省市国补与时效判断时按需参考（免 Key 免费天气源，非相关品类不强行提及）。
              </p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={form.enableWeatherContext}
                    onChange={(e) =>
                      setForm({ ...form, enableWeatherContext: e.target.checked })
                    }
                  />
                  <span>AI 选购助手自动结合所在城市与实时天气（并联动国补/本地政策搜索）</span>
                </label>

                <div className="field">
                  <label>常驻城市</label>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input
                      style={{ flex: 1 }}
                      value={form.userCity}
                      onChange={(e) => setForm({ ...form, userCity: e.target.value })}
                      placeholder="如：杭州、上海、深圳（留空则不注入位置天气）"
                    />
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={detectingCity}
                      onClick={async () => {
                        setDetectingCity(true);
                        setStatusMsg('');
                        try {
                          const res = await api.detectLocation();
                          if (res.ok && res.city) {
                            if (res.isProxySuspected) {
                              setStatusMsg(
                                `检测到 IP 位于海外（${res.countryCode || ''} ${res.city}），可能开启了代理，建议手动输入国内常驻城市。`
                              );
                            } else {
                              setForm((prev) => (prev ? { ...prev, userCity: res.city } : prev));
                              setStatusMsg(
                                res.weather
                                  ? `已识别城市：${res.city}（当前 ${res.weather.condition} ${res.weather.temperature}°C），点击下方保存生效。`
                                  : `已识别城市：${res.city}，点击下方保存生效。`
                              );
                            }
                          } else {
                            setStatusMsg(res.error || '自动识别城市失败，请手动输入城市名。');
                          }
                        } catch (err) {
                          setStatusMsg(err instanceof Error ? err.message : '自动识别失败');
                        } finally {
                          setDetectingCity(false);
                        }
                      }}
                    >
                      <LocateFixed size={13} />
                      {detectingCity ? '定位中...' : '自动识别'}
                    </button>
                  </div>
                </div>
              </div>
            </div>
                )}

                {activeTab === 'alerts' && (
                  <div>
              <h4 style={{ margin: '0 0 8px', fontSize: 13.5 }}>降价与价保退差推送 Webhook</h4>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div className="field">
                  <label>推送通道</label>
                  <select
                    value={form.webhookType}
                    onChange={(e) =>
                      setForm({ ...form, webhookType: e.target.value as WebhookType })
                    }
                  >
                    <option value="feishu">飞书机器人</option>
                    <option value="wecom">企业微信机器人</option>
                    <option value="dingtalk">钉钉机器人</option>
                    <option value="bark">iOS Bark 推送</option>
                    <option value="custom">通用 JSON Webhook</option>
                  </select>
                </div>

                <div className="field">
                  <label>Webhook URL</label>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input
                      style={{ flex: 1 }}
                      value={form.webhookUrl}
                      onChange={(e) => setForm({ ...form, webhookUrl: e.target.value })}
                      placeholder="https://open.feishu.cn/open-apis/bot/v2/hook/..."
                    />
                    <button
                      type="button"
                      className="btn"
                      disabled={testingWebhook || !form.webhookUrl.trim()}
                      onClick={() => void handleTestWebhook()}
                    >
                      <Send size={13} />
                      {testingWebhook ? '发送中' : '测试'}
                    </button>
                  </div>
                </div>

                <div className="calc-grid">
                  <div className="field">
                    <label>后台巡检间隔 (分钟)</label>
                    <input
                      type="number"
                      min={5}
                      max={1440}
                      value={form.checkIntervalMinutes}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          checkIntervalMinutes: Number(e.target.value) || 60,
                        })
                      }
                    />
                  </div>
                  <div className="field">
                    <label>单次降幅提醒阈值 (%)</label>
                    <input
                      type="number"
                      min={1}
                      max={90}
                      value={form.dropAlertPct}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          dropAlertPct: Number(e.target.value) || 5,
                        })
                      }
                    />
                  </div>
                </div>
              </div>
                  </div>
                )}

                {activeTab === 'logistics' && (
                  <div>
              <h4 style={{ margin: '0 0 6px', fontSize: 13.5 }}>物流监控与快递查询 API（混合模式）</h4>
              <p style={{ margin: '0 0 10px', fontSize: 12, color: 'var(--ink-muted)' }}>
                桌面端内置京东/淘宝/拼多多订单同步；若填了快递单号，也可配置快递100 / 快递鸟 Key 让后端定时追踪轨迹并推送已发货、派送中、已签收与滞留告警到上方 Webhook。
              </p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div className="calc-grid">
                  <div className="field">
                    <label>快递查询服务商</label>
                    <select
                      value={form.logisticsProvider}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          logisticsProvider: e.target.value as LogisticsProvider,
                        })
                      }
                    >
                      <option value="auto">自动（有 Key 用快递100，无 Key 尝试公共通道）</option>
                      <option value="kuaidi100">快递100 官方接口</option>
                      <option value="kdniao">快递鸟官方接口</option>
                    </select>
                  </div>
                  <div className="field">
                    <label>异常滞留提醒阈值 (小时)</label>
                    <input
                      type="number"
                      min={6}
                      max={336}
                      value={form.logisticsStalledHours}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          logisticsStalledHours: Number(e.target.value) || 48,
                        })
                      }
                    />
                  </div>
                </div>

                <div className="calc-grid">
                  <div className="field">
                    <label>Customer / EBusinessID（选填）</label>
                    <input
                      value={form.logisticsCustomerId}
                      onChange={(e) =>
                        setForm({ ...form, logisticsCustomerId: e.target.value })
                      }
                      placeholder="快递100 Customer 或快递鸟商户 ID"
                    />
                  </div>
                  <div className="field">
                    <label>快递 API Key（选填）</label>
                    <input
                      type="password"
                      value={form.logisticsApiKey}
                      onChange={(e) =>
                        setForm({ ...form, logisticsApiKey: e.target.value })
                      }
                      placeholder="留空则使用桌面端订单同步或公共通道"
                    />
                  </div>
                </div>
              </div>
            </div>
                )}

                {activeTab === 'data' && (
                  <>
                    <div>
              <h4 style={{ margin: '0 0 8px', fontSize: 13.5 }}>数据备份与恢复（本地全量 JSON）</h4>
              <p style={{ margin: '0 0 10px', fontSize: 12, color: 'var(--ink-muted)' }}>
                一键导出全部商品组、跨平台报价、历史价格曲线、AI 会话记录与长期偏好记忆，换机或防误删随时恢复。
              </p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}>
                    <input
                      type="checkbox"
                      checked={includeSecretsBackup}
                      onChange={(e) => setIncludeSecretsBackup(e.target.checked)}
                    />
                    备份包含大模型与搜索 API Key（个人自用推荐勾选）
                  </label>

                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={backingUp}
                    onClick={async () => {
                      setBackingUp(true);
                      setStatusMsg('');
                      try {
                        const data = await api.exportBackup(includeSecretsBackup);
                        const blob = new Blob([JSON.stringify(data, null, 2)], {
                          type: 'application/json;charset=utf-8',
                        });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = `price-ledger-backup-${new Date().toISOString().slice(0, 10)}.json`;
                        document.body.appendChild(a);
                        a.click();
                        a.remove();
                        URL.revokeObjectURL(url);
                        setStatusMsg(
                          `已导出完整备份：${data.tables.product_groups.length} 个商品组、${data.tables.platform_offers.length} 条报价、${data.tables.price_snapshots.length} 条历史快照、${data.tables.user_memories.length} 条偏好记忆。`
                        );
                      } catch (err) {
                        setStatusMsg(err instanceof Error ? err.message : '导出备份失败');
                      } finally {
                        setBackingUp(false);
                      }
                    }}
                  >
                    <Download size={13} />
                    {backingUp ? '导出中...' : '导出完整备份 (.json)'}
                  </button>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <select
                    value={restoreMode}
                    onChange={(e) => setRestoreMode(e.target.value as 'replace' | 'merge')}
                    style={{
                      padding: '5px 8px',
                      border: '1px solid var(--border)',
                      borderRadius: 6,
                      fontSize: 12.5,
                    }}
                  >
                    <option value="replace">覆盖恢复（清空现有数据并完全还原）</option>
                    <option value="merge">合并导入（保留当前数据并补全缺失条目）</option>
                  </select>

                  <input
                    ref={backupFileRef}
                    type="file"
                    accept=".json,application/json"
                    style={{ display: 'none' }}
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      const confirmTip =
                        restoreMode === 'replace'
                          ? `确定用「${file.name}」覆盖恢复全部本地数据吗？现有未备份的修改将被替换。`
                          : `确定将「${file.name}」合并导入到当前关注清单吗？`;
                      if (!confirm(confirmTip)) return;

                      setRestoring(true);
                      setStatusMsg('');
                      try {
                        const text = await file.text();
                        const parsed = JSON.parse(text) as LedgerBackupPayload;
                        const res = await api.importBackup(parsed, restoreMode);
                        const freshSettings = await api.getSettings();
                        setForm(freshSettings.settings);
                        await onDemoChanged();
                        setStatusMsg(
                          `恢复成功（${res.mode === 'replace' ? '覆盖模式' : '合并模式'}）：${res.counts.groups} 个商品组、${res.counts.offers} 条报价、${res.counts.snapshots} 条历史快照、${res.counts.memories} 条记忆。`
                        );
                      } catch (err) {
                        setStatusMsg(err instanceof Error ? err.message : '导入备份失败，请确认文件格式正确');
                      } finally {
                        setRestoring(false);
                      }
                    }}
                  />

                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={restoring}
                    onClick={() => backupFileRef.current?.click()}
                  >
                    <Upload size={13} />
                    {restoring ? '恢复中...' : '从备份文件恢复'}
                  </button>
                </div>
              </div>
            </div>

            <hr style={{ border: 'none', borderTop: '1px solid var(--border)', width: '100%' }} />

            <div>
              <h4 style={{ margin: '0 0 8px', fontSize: 13.5 }}>示例数据与数据重置</h4>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn"
                  onClick={async () => {
                    await api.resetDemo();
                    await onDemoChanged();
                    setStatusMsg('已恢复 5 组预置示例比价数据。');
                  }}
                >
                  <RotateCcw size={14} />
                  重置示例数据
                </button>
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={async () => {
                    if (confirm('确定清空所有商品组、报价和历史快照吗？')) {
                      await api.clearDemo();
                      await onDemoChanged();
                      setStatusMsg('已清空全部数据，可从头录入你的个人关注商品。');
                    }
                  }}
                >
                  <Trash2 size={14} />
                  清空全部数据
                </button>
              </div>
            </div>
                  </>
                )}

                {statusMsg && (
                  <div
                    style={{
                      padding: '9px 12px',
                      borderRadius: 6,
                      background: 'var(--bg-subtle)',
                      fontSize: 12.5,
                      color: 'var(--ink-primary)',
                    }}
                  >
                    {statusMsg}
                  </div>
                )}
              </div>

              <div className="modal-footer">
                {!isPage && onClose && (
                  <button type="button" className="btn" onClick={onClose}>
                    关闭
                  </button>
                )}
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  {saving ? '保存中...' : '保存设置'}
                </button>
              </div>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
