// Content script injected into http://localhost/* and http://127.0.0.1/*
// Bridges window.postMessage requests from 比价台 Web UI to the extension Service Worker.

(function () {
  if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.id) {
    return;
  }

  // manifest 用 localhost 通配以兼容桌面版端口顺延；此处只确认「是回环页面」。
  // 真正的信任锚在 background.js：除 PING / SET_AUTH_TOKEN 外，
  // 其余消息必须来自用户显式授权过的 pairedOrigin。
  function isAppOrigin(raw) {
    try {
      var u = new URL(raw);
      return (
        (u.protocol === 'http:' || u.protocol === 'https:') &&
        (u.hostname === 'localhost' ||
          u.hostname === '127.0.0.1' ||
          u.hostname === '[::1]')
      );
    } catch (_e) {
      return false;
    }
  }
  var APP_ORIGIN = location.origin;
  if (!isAppOrigin(APP_ORIGIN)) return;

  var myBridgeId = 'pl_bridge_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
  var ALLOWED_TYPES = [
    'PING', 'GET_PLATFORM_STATUS', 'RESET_PLATFORM_STATUS', 'SET_PASSIVE_SYNC',
    'CLEAR_EXT_CACHE', 'OPEN_FOREGROUND_TAB', 'FOCUS_APP_TAB',
    'PASSIVE_SEARCH_READY', 'PASSIVE_PAGE_READY', 'PASSIVE_INGEST',
    'PASSIVE_SYNC_ACTION', 'PASSIVE_LOGISTICS_READY', 'SYNC_OPEN_ORDER_TABS',
    'SEARCH_PLATFORMS', 'FETCH_DETAIL', 'FETCH_SKUS', 'SELECT_SKU',
    'SET_AUTH_TOKEN',
  ];

  function markBridgeActive() {
    try {
      if (document.documentElement && document.documentElement.dataset) {
        document.documentElement.dataset.plBridgeId = myBridgeId;
      }
    } catch (_ignore) {}
  }

  function getActiveBridgeId() {
    try {
      return (
        (document.documentElement &&
          document.documentElement.dataset &&
          document.documentElement.dataset.plBridgeId) ||
        ''
      );
    } catch (_ignore) {
      return '';
    }
  }

  markBridgeActive();
  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('DOMContentLoaded', markBridgeActive, { once: true });
  }

  window.addEventListener('message', function (event) {
    if (event.source !== window) return;
    if (event.origin && event.origin !== APP_ORIGIN) return;
    var data = event.data;
    if (!data || data.channel !== 'PRICE_LEDGER_EXT_REQ' || !data.reqId) return;
    if (ALLOWED_TYPES.indexOf(data.type) === -1) return;

    var currentId = getActiveBridgeId();
    if (currentId && currentId !== myBridgeId) {
      // A newer bridge instance has taken over; let it handle the request silently
      return;
    }
    if (!currentId) {
      markBridgeActive();
    }

    // If extension was reloaded and this bridge context was invalidated without a replacement
    if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.id) {
      window.postMessage(
        {
          channel: 'PRICE_LEDGER_EXT_RES',
          reqId: data.reqId,
          ok: false,
          error: '扩展已重新加载，请按 F5 刷新今日买页面后再试',
          data: null,
        },
        APP_ORIGIN
      );
      return;
    }

    try {
      chrome.runtime.sendMessage(
        {
          type: data.type,
          payload: data.payload || {},
        },
        function (response) {
          var err = chrome.runtime.lastError;
          window.postMessage(
            {
              channel: 'PRICE_LEDGER_EXT_RES',
              reqId: data.reqId,
              ok: !err && response && response.ok !== false,
              error: err ? err.message : response && response.error ? response.error : undefined,
              data: response || null,
            },
            APP_ORIGIN
          );
        }
      );
    } catch (e) {
      var errMsg = e && e.message ? e.message : '扩展通信失败';
      if (/context invalidated/i.test(errMsg) || !chrome.runtime || !chrome.runtime.id) {
        errMsg = '扩展已重新加载，请按 F5 刷新今日买页面后再试（Extension context invalidated）';
      }
      window.postMessage(
        {
          channel: 'PRICE_LEDGER_EXT_RES',
          reqId: data.reqId,
          ok: false,
          error: errMsg,
          data: null,
        },
        APP_ORIGIN
      );
    }
  });

  // Forward background push events (platform gate status & passive sync updates) to the Web UI
  chrome.runtime.onMessage.addListener(function (msg) {
    if (!msg || !msg.type) return false;
    var currentId = getActiveBridgeId();
    if (currentId && currentId !== myBridgeId) return false;
    if (
      msg.type === 'PLATFORM_STATUS_CHANGED' ||
      msg.type === 'PASSIVE_SYNC_EVENT' ||
      msg.type === 'SEARCH_RESULT_SYNCED'
    ) {
      window.postMessage(
        {
          channel: 'PRICE_LEDGER_EXT_EVENT',
          event: msg.type,
          payload: msg.payload || null,
        },
        APP_ORIGIN
      );
    }
    return false;
  });

  // Announce presence so the web page knows the extension is installed immediately
  window.postMessage(
    {
      channel: 'PRICE_LEDGER_EXT_READY',
      version: '2.6.1',
    },
    APP_ORIGIN
  );
})();
