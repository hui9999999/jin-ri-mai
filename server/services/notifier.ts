import { safeFetch } from '../security.js';
import type { AlertRecord, AppSettings } from '../../shared/types.js';

export interface WebhookResult {
  ok: boolean;
  error?: string;
}

export async function dispatchWebhook(
  settings: AppSettings,
  title: string,
  message: string,
  extra?: Record<string, unknown>
): Promise<WebhookResult> {
  const url = (settings.webhookUrl || '').trim();
  if (!url) {
    return { ok: false, error: '未配置 Webhook 地址' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);

  try {
    if (settings.webhookType === 'bark') {
      const base = url.replace(/\/+$/, '');
      const barkUrl = `${base}/${encodeURIComponent(title)}/${encodeURIComponent(message)}`;
      const res = await safeFetch(
        barkUrl,
        { method: 'GET', signal: controller.signal },
        { allowLocal: true }
      );
      return res.ok
        ? { ok: true }
        : { ok: false, error: `Bark 返回 HTTP ${res.status}` };
    }

    let payload: unknown;
    const textBody = `【今日买提醒】${title}\n${message}`;

    if (settings.webhookType === 'feishu') {
      payload = { msg_type: 'text', content: { text: textBody } };
    } else if (settings.webhookType === 'wecom' || settings.webhookType === 'dingtalk') {
      payload = { msgtype: 'text', text: { content: textBody } };
    } else {
      payload = { title, message, ...extra, timestamp: new Date().toISOString() };
    }

    const res = await safeFetch(
      url,
      {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      { allowLocal: true }
    );

    if (!res.ok) {
      return { ok: false, error: `Webhook 返回 HTTP ${res.status}` };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

export type DesktopAlertListener = (alert: AlertRecord, settings: AppSettings) => void;

let desktopAlertListener: DesktopAlertListener | null = null;

/** 注册桌面端原生弹窗通知回调；传 null 注销 */
export function registerDesktopAlertListener(listener: DesktopAlertListener | null): void {
  desktopAlertListener = listener;
}

export async function notifyAlert(
  settings: AppSettings,
  alert: AlertRecord
): Promise<WebhookResult | null> {
  if (desktopAlertListener && settings.desktopNotifications !== false) {
    try {
      desktopAlertListener(alert, settings);
    } catch {
      // 桌面通知异常不应阻断提醒落库或 Webhook 推送
    }
  }
  if (!settings.webhookUrl.trim()) return null;
  return dispatchWebhook(settings, alert.title, alert.message, {
    groupId: alert.groupId,
    groupName: alert.groupName,
    platform: alert.platform,
    type: alert.type,
    oldPrice: alert.oldPrice,
    newPrice: alert.newPrice,
  });
}
