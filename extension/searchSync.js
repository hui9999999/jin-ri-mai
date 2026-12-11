/* global chrome */
// Content script injected into JD / Taobao / PDD search result pages.
// Passively syncs already-rendered foreground search results back to 比价台 (0 extra tabs, 0 extra requests, 0 synthetic scroll).

(function () {
  if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.id) {
    return;
  }

  var HOST_ID = 'price-ledger-search-sync-host';
  var state = {
    dismissedForUrl: '',
    syncedHref: '',
    syncedCount: 0,
    fromApp: false,
    lastTriggerAt: 0,
    lastKnownHref: location.href,
    collapsed: false,
    collapseTimer: null,
    syncing: false,
    serverOrigin: 'http://localhost:3456',
  };

  var hostEl = null;
  var shadow = null;

  function detectSearchContext() {
    var host = (location.hostname || '').toLowerCase();
    var pathName = (location.pathname || '').toLowerCase();
    var params = new URLSearchParams(location.search || '');
    var platform = '';
    var keyword = '';

    if (
      (host.indexOf('yangkeduo.com') !== -1 || host.indexOf('pinduoduo.com') !== -1) &&
      pathName.indexOf('search_result') !== -1
    ) {
      platform = 'pdd';
      keyword =
        params.get('search_key') ||
        params.get('keyword') ||
        params.get('q') ||
        params.get('key') ||
        '';
    } else if (host.indexOf('search.jd.com') !== -1) {
      platform = 'jd';
      keyword = params.get('keyword') || params.get('q') || '';
    } else if (host.indexOf('s.taobao.com') !== -1) {
      platform = 'taobao';
      keyword = params.get('q') || params.get('keyword') || '';
    }

    if (!platform) return null;

    var cleanKw = String(keyword || '').trim();
    if (!cleanKw) {
      var inputEl = document.querySelector(
        'input[type="search"], input[name="search_key"], input[name="keyword"], input[name="q"]'
      );
      if (inputEl && typeof inputEl.value === 'string') {
        cleanKw = inputEl.value.trim();
      }
    }

    if (!cleanKw) return null;
    return { platform: platform, keyword: cleanKw };
  }

  function ensureHost() {
    if (hostEl && document.documentElement.contains(hostEl)) {
      return shadow;
    }
    hostEl = document.getElementById(HOST_ID);
    if (!hostEl) {
      hostEl = document.createElement('div');
      hostEl.id = HOST_ID;
      hostEl.style.cssText =
        'position:fixed;right:18px;bottom:22px;z-index:2147483640;font-family:"PingFang SC","Microsoft YaHei",system-ui,sans-serif;';
      (document.body || document.documentElement).appendChild(hostEl);
    }
    if (!hostEl.shadowRoot) {
      shadow = hostEl.attachShadow({ mode: 'open' });
    } else {
      shadow = hostEl.shadowRoot;
    }
    return shadow;
  }

  function removeHost() {
    if (state.collapseTimer) {
      clearTimeout(state.collapseTimer);
      state.collapseTimer = null;
    }
    if (hostEl && hostEl.parentNode) {
      hostEl.parentNode.removeChild(hostEl);
    }
    hostEl = null;
    shadow = null;
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function scheduleCollapse() {
    if (state.collapseTimer) clearTimeout(state.collapseTimer);
    state.collapsed = false;
    state.collapseTimer = setTimeout(function () {
      if (state.syncedHref === location.href && state.syncedCount > 0) {
        state.collapsed = true;
        renderPill();
      }
    }, 7000);
  }

  function renderPill() {
    if (state.dismissedForUrl === location.href) {
      removeHost();
      return;
    }

    var isSynced = state.syncedHref === location.href && state.syncedCount > 0;
    if (!isSynced && !state.fromApp) {
      removeHost();
      return;
    }

    var root = ensureHost();
    var isCollapsed = isSynced && state.collapsed;

    root.innerHTML =
      '<style>' +
      '*{box-sizing:border-box;margin:0;padding:0;font-family:"PingFang SC","Microsoft YaHei",system-ui,sans-serif;}' +
      '.pill{display:inline-flex;align-items:center;gap:8px;padding:7px 11px;border-radius:999px;' +
      'background:' + (isSynced ? '#0D7A5F' : '#FFFFFF') + ';' +
      'color:' + (isSynced ? '#FFFFFF' : '#14221C') + ';' +
      'border:1px solid ' + (isSynced ? '#0A614B' : '#D2DDD7') + ';' +
      'box-shadow:0 8px 24px rgba(15,35,28,0.16);font-size:12.5px;line-height:1.2;transition:all .18s ease;}' +
      '.dot{width:7px;height:7px;border-radius:50%;background:' + (isSynced ? '#86EFAC' : '#0D7A5F') + ';flex-shrink:0;}' +
      '.btn{border:none;border-radius:999px;padding:4px 9px;font-size:11.5px;font-weight:600;cursor:pointer;line-height:1.2;}' +
      '.btn-light{background:rgba(255,255,255,0.2);color:#fff;}' +
      '.btn-light:hover{background:rgba(255,255,255,0.3);}' +
      '.btn-primary{background:#0D7A5F;color:#fff;}' +
      '.btn-primary:hover{background:#0A614B;}' +
      '.btn:disabled{opacity:0.65;cursor:not-allowed;}' +
      '.close{border:none;background:transparent;color:' + (isSynced ? 'rgba(255,255,255,0.75)' : '#6B7D74') + ';cursor:pointer;font-size:14px;padding:0 3px;line-height:1;}' +
      '.close:hover{color:' + (isSynced ? '#fff' : '#14221C') + ';}' +
      '</style>' +
      '<div class="pill" id="plSearchPill">' +
      '<span class="dot"></span>' +
      (isCollapsed
        ? '<span>✓ 已同步 ' + escapeHtml(String(state.syncedCount)) + ' 条</span>' +
          '<button type="button" class="btn btn-light" id="plBackApp">回今日买</button>'
        : isSynced
          ? '<span>✓ 今日买已同步 ' + escapeHtml(String(state.syncedCount)) + ' 条结果</span>' +
            '<button type="button" class="btn btn-light" id="plBackApp">回今日买</button>'
          : '<span>今日买 · 页面刷出后自动同步</span>' +
            '<button type="button" class="btn btn-primary" id="plManualSync"' +
            (state.syncing ? ' disabled' : '') +
            '>' +
            (state.syncing ? '同步中...' : '立即同步') +
            '</button>') +
      '<button type="button" class="close" id="plCloseBtn" title="本次浏览隐藏">×</button>' +
      '</div>';

    var pillEl = root.getElementById('plSearchPill');
    if (pillEl && isCollapsed) {
      pillEl.addEventListener('mouseenter', function () {
        state.collapsed = false;
        renderPill();
        scheduleCollapse();
      });
    }

    var closeBtn = root.getElementById('plCloseBtn');
    if (closeBtn) {
      closeBtn.addEventListener('click', function () {
        state.dismissedForUrl = location.href;
        removeHost();
      });
    }

    var backBtn = root.getElementById('plBackApp');
    if (backBtn) {
      backBtn.addEventListener('click', function () {
        try {
          chrome.runtime.sendMessage({ type: 'FOCUS_APP_TAB' }, function (res) {
            if (chrome.runtime.lastError || !res || !res.ok) {
              window.open(state.serverOrigin || 'http://localhost:3456', '_blank');
            }
          });
        } catch (_ignoreFocus) {
          window.open(state.serverOrigin || 'http://localhost:3456', '_blank');
        }
      });
    }

    var syncBtn = root.getElementById('plManualSync');
    if (syncBtn) {
      syncBtn.addEventListener('click', function () {
        triggerSearchSync(true);
      });
    }
  }

  function triggerSearchSync(manual) {
    if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.id) return;
    if (state.dismissedForUrl === location.href) return;
    if (!manual && state.syncedHref === location.href && state.syncedCount > 0) return;

    var ctx = detectSearchContext();
    if (!ctx) return;

    var now = Date.now();
    if (!manual && now - state.lastTriggerAt < 3500) return;
    state.lastTriggerAt = now;

    if (manual) {
      state.syncing = true;
      renderPill();
    }

    try {
      chrome.runtime.sendMessage(
        {
          type: 'PASSIVE_SEARCH_READY',
          payload: {
            platform: ctx.platform,
            keyword: ctx.keyword,
            url: location.href,
          },
        },
        function (resp) {
          state.syncing = false;
          if (chrome.runtime.lastError || !resp) {
            if (state.fromApp) renderPill();
            return;
          }
          if (resp.serverOrigin) {
            state.serverOrigin = resp.serverOrigin;
          }
          if (resp.fromApp) {
            state.fromApp = true;
          }
          if (resp.ignored) {
            removeHost();
            return;
          }
          if (resp.synced && resp.count > 0) {
            state.syncedHref = location.href;
            state.syncedCount = resp.count;
            state.collapsed = false;
            renderPill();
            scheduleCollapse();
          } else if (state.fromApp) {
            renderPill();
          } else {
            removeHost();
          }
        }
      );
    } catch (_ignoreMsgErr) {
      state.syncing = false;
    }
  }

  // Initial passive extraction once search page finishes initial hydration
  setTimeout(function () {
    triggerSearchSync(false);
    setTimeout(function () {
      if (state.syncedHref !== location.href) {
        triggerSearchSync(false);
      }
    }, 3500);
  }, 1800);

  // Re-check gently when user switches back to this search tab
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && state.syncedHref !== location.href) {
      setTimeout(function () {
        triggerSearchSync(false);
      }, 1200);
    }
  });

  // Re-check after user completes verification / clicks retry inside the foreground page
  var clickSyncTimer = null;
  document.addEventListener(
    'click',
    function (ev) {
      var target = ev && ev.target;
      if (hostEl && target && hostEl.contains(target)) return;
      if (state.syncedHref === location.href && state.syncedCount > 0) return;
      if (clickSyncTimer) clearTimeout(clickSyncTimer);
      clickSyncTimer = setTimeout(function () {
        if (Date.now() - state.lastTriggerAt >= 4000) {
          triggerSearchSync(false);
        }
      }, 2200);
    },
    true
  );

  // Detect SPA keyword/page navigation within the search tab
  setInterval(function () {
    if (location.href !== state.lastKnownHref) {
      state.lastKnownHref = location.href;
      state.syncedHref = '';
      state.syncedCount = 0;
      state.collapsed = false;
      setTimeout(function () {
        triggerSearchSync(false);
      }, 1800);
    }
  }, 1500);
})();
