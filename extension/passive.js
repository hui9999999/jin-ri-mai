/* global chrome */
// Content script injected into JD / Taobao / Tmall / PDD product detail pages.
// Passively reads the already-rendered active page DOM (0 extra tabs, 0 extra requests).

(function () {
  if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.id) {
    return;
  }

  var HOST_ID = 'price-ledger-passive-host';
  var state = {
    dismissedForUrl: '',
    lastSignature: '',
    lastTriggerAt: 0,
    popoverOpen: false,
    ingesting: false,
    collapsed: false,
    collapseTimer: null,
    actionLoading: false,
    latestResp: null,
    lastKnownHref: location.href,
  };

  var hostEl = null;
  var shadow = null;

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

  function formatMoney(v) {
    var num = Number(v);
    if (!isFinite(num)) return '-';
    return num % 1 === 0 ? String(num) : num.toFixed(2).replace(/0$/, '').replace(/\.$/, '');
  }

  function scheduleCollapse() {
    if (state.collapseTimer) clearTimeout(state.collapseTimer);
    state.collapsed = false;
    state.collapseTimer = setTimeout(function () {
      if (!state.popoverOpen && state.latestResp && state.latestResp.sync && state.latestResp.sync.matched) {
        state.collapsed = true;
        renderPill();
      }
    }, 9000);
  }

  function renderPill() {
    if (!state.latestResp || state.dismissedForUrl === location.href) {
      removeHost();
      return;
    }

    var resp = state.latestResp;
    var detail = resp.detail || {};
    var sync = resp.sync || {};
    var origin = resp.serverOrigin || 'http://localhost:3456';
    var root = ensureHost();
    var matched = Boolean(sync.matched);
    var syncAction = sync.action || '';
    var isMismatch = !matched && syncAction === 'sku_mismatch';
    var isUnbound = !matched && syncAction === 'sku_unbound';
    var isUnselected = !matched && syncAction === 'sku_unselected';
    var isWarnPill = isMismatch || isUnbound;
    var priceDiff = typeof sync.priceDiff === 'number' ? sync.priceDiff : 0;

    var diffBadgeHtml = '';
    if (matched) {
      if (syncAction === 'created_variant') {
        diffBadgeHtml = '<span class="badge drop">已另存对比</span>';
      } else if (syncAction === 'switched') {
        diffBadgeHtml = '<span class="badge drop">已切换盯盘</span>';
      } else if (priceDiff < -0.009) {
        diffBadgeHtml = '<span class="badge drop">↓降 ¥' + escapeHtml(formatMoney(Math.abs(priceDiff))) + '</span>';
      } else if (priceDiff > 0.009) {
        diffBadgeHtml = '<span class="badge rise">↑涨 ¥' + escapeHtml(formatMoney(priceDiff)) + '</span>';
      } else {
        diffBadgeHtml = '<span class="badge flat">持平</span>';
      }
    }

    var trackedSkuRaw = String(sync.trackedSkuLabel || '').trim() || '未命名型号';
    var trackedSkuShort = trackedSkuRaw.length > 16 ? trackedSkuRaw.slice(0, 16) + '…' : trackedSkuRaw;
    var trackedPriceStr =
      typeof sync.trackedPrice === 'number' && sync.trackedPrice > 0
        ? ' ¥' + formatMoney(sync.trackedPrice)
        : '';

    var recentGroups = Array.isArray(sync.recentGroups) ? sync.recentGroups : [];
    var groupOptionsHtml = '<option value="">新建比价组（按商品名）</option>';
    for (var i = 0; i < recentGroups.length; i++) {
      groupOptionsHtml +=
        '<option value="' + escapeHtml(recentGroups[i].id) + '">并入「' + escapeHtml(recentGroups[i].name) + '」</option>';
    }

    var isCollapsed = matched && state.collapsed && !state.popoverOpen;

    var pillBg = matched ? '#0D7A5F' : isWarnPill ? '#FFFBEB' : '#FFFFFF';
    var pillColor = matched ? '#FFFFFF' : isWarnPill ? '#92400E' : '#14221C';
    var pillBorder = matched ? '#0A614B' : isWarnPill ? '#F59E0B' : '#D2DDD7';
    var dotColor = matched ? '#86EFAC' : isWarnPill ? '#D97706' : '#0D7A5F';

    root.innerHTML =
      '<style>' +
      '*{box-sizing:border-box;margin:0;padding:0;font-family:"PingFang SC","Microsoft YaHei",system-ui,sans-serif;}' +
      '.wrap{position:relative;display:flex;flex-direction:column;align-items:flex-end;gap:8px;}' +
      '.pill{display:inline-flex;align-items:center;gap:7px;padding:7px 10px 7px 11px;border-radius:999px;flex-wrap:wrap;max-width:520px;' +
      'background:' + pillBg + ';' +
      'color:' + pillColor + ';' +
      'border:1px solid ' + pillBorder + ';' +
      'box-shadow:0 8px 24px rgba(15,35,28,0.16);font-size:12.5px;line-height:1.2;transition:all .18s ease;}' +
      '.dot{width:7px;height:7px;border-radius:50%;background:' + dotColor + ';flex-shrink:0;}' +
      '.price{font-weight:700;font-variant-numeric:tabular-nums;}' +
      '.sub{font-size:11.5px;opacity:0.86;}' +
      '.badge{padding:2px 6px;border-radius:999px;font-size:11px;font-weight:600;}' +
      '.badge.drop{background:#DCFCE7;color:#14532D;}' +
      '.badge.rise{background:#FEF3C7;color:#92400E;}' +
      '.badge.flat{background:rgba(255,255,255,0.18);color:#ECFDF5;}' +
      '.btn{border:none;border-radius:999px;padding:4px 9px;font-size:11.5px;font-weight:600;cursor:pointer;line-height:1.2;}' +
      '.btn:disabled{opacity:0.6;cursor:not-allowed;}' +
      '.btn-primary{background:#0D7A5F;color:#fff;}' +
      '.btn-primary:hover{background:#0A614B;}' +
      '.btn-warn{background:#D97706;color:#fff;}' +
      '.btn-warn:hover{background:#B45309;}' +
      '.btn-soft{background:rgba(146,64,14,0.1);color:#92400E;}' +
      '.btn-soft:hover{background:rgba(146,64,14,0.18);}' +
      '.btn-light{background:rgba(255,255,255,0.2);color:#fff;}' +
      '.btn-light:hover{background:rgba(255,255,255,0.3);}' +
      '.close{border:none;background:transparent;color:' + (matched ? 'rgba(255,255,255,0.75)' : '#6B7D74') + ';cursor:pointer;font-size:14px;padding:0 3px;line-height:1;}' +
      '.close:hover{color:' + (matched ? '#fff' : '#14221C') + ';}' +
      '.pop{width:270px;background:#fff;color:#14221C;border:1px solid #DCE3DF;border-radius:12px;padding:12px;' +
      'box-shadow:0 12px 32px rgba(15,35,28,0.18);display:flex;flex-direction:column;gap:8px;}' +
      '.pop-title{font-size:12.5px;font-weight:700;line-height:1.35;color:#14221C;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;}' +
      '.pop-meta{font-size:11.5px;color:#56675F;}' +
      'select{width:100%;padding:6px 8px;border:1px solid #CFDAD4;border-radius:8px;font-size:12px;background:#F9FBFA;color:#14221C;}' +
      '.pop-actions{display:flex;justify-content:flex-end;gap:6px;margin-top:2px;}' +
      '.btn-cancel{background:#F1F5F3;color:#475850;border:none;border-radius:8px;padding:6px 10px;font-size:12px;cursor:pointer;}' +
      '.btn-confirm{background:#0D7A5F;color:#fff;border:none;border-radius:8px;padding:6px 12px;font-size:12px;font-weight:600;cursor:pointer;}' +
      '.btn-confirm:disabled{opacity:0.6;cursor:not-allowed;}' +
      '</style>' +
      '<div class="wrap">' +
      (state.popoverOpen && !matched && !isWarnPill && !isUnselected
        ? '<div class="pop">' +
          '<div class="pop-title">' + escapeHtml(detail.title || document.title) + '</div>' +
          '<div class="pop-meta">当前页价格：<strong>¥' + escapeHtml(formatMoney(detail.price)) + '</strong>' +
          (detail.skuLabel ? ' · ' + escapeHtml(detail.skuLabel) : '') +
          '</div>' +
          '<select id="plGroupSelect">' + groupOptionsHtml + '</select>' +
          '<div class="pop-actions">' +
          '<button type="button" class="btn-cancel" id="plPopCancel">取消</button>' +
          '<button type="button" class="btn-confirm" id="plPopConfirm"' + (state.ingesting ? ' disabled' : '') + '>' +
          (state.ingesting ? '入库中...' : '确认加入今日买') +
          '</button>' +
          '</div>' +
          '</div>'
        : '') +
      '<div class="pill" id="plPill" title="' +
      (isMismatch
        ? escapeHtml('账本盯盘：' + trackedSkuRaw + trackedPriceStr)
        : isUnbound
          ? escapeHtml('账本暂无具体型号，点绑定后只对该型号自动同步')
          : '') +
      '">' +
      '<span class="dot"></span>' +
      (isCollapsed
        ? '<span class="price">今日买 ¥' + escapeHtml(formatMoney(detail.price)) + '</span>' + diffBadgeHtml
        : matched
          ? '<span>今日买已同步</span><span class="price">¥' +
            escapeHtml(formatMoney(detail.price)) +
            '</span>' +
            diffBadgeHtml +
            '<button type="button" class="btn btn-light" id="plOpenLedger">打开账本</button>'
          : isMismatch
            ? '<span>型号不同，未同步</span><span class="price">¥' +
              escapeHtml(formatMoney(detail.price)) +
              '</span><span class="sub">盯盘:' +
              escapeHtml(trackedSkuShort) +
              escapeHtml(trackedPriceStr) +
              '</span>' +
              '<button type="button" class="btn btn-warn" id="plSwitchSkuBtn"' +
              (state.actionLoading ? ' disabled' : '') +
              '>改盯此型号</button>' +
              '<button type="button" class="btn btn-soft" id="plAddVariantBtn"' +
              (state.actionLoading ? ' disabled' : '') +
              '>另存对比</button>'
            : isUnbound
              ? '<span>账本未锁定型号</span><span class="price">¥' +
                escapeHtml(formatMoney(detail.price)) +
                '</span>' +
                '<button type="button" class="btn btn-warn" id="plSwitchSkuBtn"' +
                (state.actionLoading ? ' disabled' : '') +
                '>绑定此型号</button>' +
                '<button type="button" class="btn btn-soft" id="plAddVariantBtn"' +
                (state.actionLoading ? ' disabled' : '') +
                '>另存对比</button>'
              : isUnselected
                ? '<span>选定型号后同步</span><span class="sub">（盯盘：' +
                  escapeHtml(trackedSkuShort) +
                  '）</span>'
                : '<span>今日买</span><span class="price">¥' +
                  escapeHtml(formatMoney(detail.price)) +
                  '</span>' +
                  '<button type="button" class="btn btn-primary" id="plAddBtn">+ 加入比价</button>') +
      '<button type="button" class="close" id="plCloseBtn" title="本次浏览隐藏">×</button>' +
      '</div>' +
      '</div>';

    var pillEl = root.getElementById('plPill');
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
        state.popoverOpen = false;
        removeHost();
      });
    }

    var openBtn = root.getElementById('plOpenLedger');
    if (openBtn) {
      openBtn.addEventListener('click', function () {
        window.open(origin, '_blank');
      });
    }

    var addBtn = root.getElementById('plAddBtn');
    if (addBtn) {
      addBtn.addEventListener('click', function () {
        state.popoverOpen = !state.popoverOpen;
        renderPill();
      });
    }

    var cancelBtn = root.getElementById('plPopCancel');
    if (cancelBtn) {
      cancelBtn.addEventListener('click', function () {
        state.popoverOpen = false;
        renderPill();
      });
    }

    var sendSyncAction = function (actionMode) {
      if (state.actionLoading) return;
      state.actionLoading = true;
      renderPill();
      try {
        chrome.runtime.sendMessage(
          {
            type: 'PASSIVE_SYNC_ACTION',
            payload: {
              mode: actionMode,
              targetOfferId: sync.offerId || undefined,
              targetGroupId: sync.groupId || undefined,
              platform: detail.platform,
              shopName: detail.shopName,
              title: detail.title,
              url: detail.url || location.href,
              skuLabel: detail.skuLabel,
              skuGroups: detail.skuGroups,
              skuOptions: detail.skuOptions,
              listPrice: detail.price,
              imageUrl: detail.imageUrl,
              isOfficial: detail.isOfficial,
            },
          },
          function (res) {
            state.actionLoading = false;
            if (chrome.runtime.lastError) {
              renderPill();
              return;
            }
            if (res && res.ok && res.sync) {
              state.latestResp.sync = res.sync;
              state.lastSignature = '';
              renderPill();
              scheduleCollapse();
            } else {
              renderPill();
            }
          }
        );
      } catch (_err) {
        state.actionLoading = false;
        renderPill();
      }
    };

    var switchBtn = root.getElementById('plSwitchSkuBtn');
    if (switchBtn) {
      switchBtn.addEventListener('click', function () {
        sendSyncAction('switch_sku');
      });
    }

    var addVarBtn = root.getElementById('plAddVariantBtn');
    if (addVarBtn) {
      addVarBtn.addEventListener('click', function () {
        sendSyncAction('add_variant');
      });
    }

    var confirmBtn = root.getElementById('plPopConfirm');
    if (confirmBtn) {
      confirmBtn.addEventListener('click', function () {
        if (state.ingesting) return;
        var selectEl = root.getElementById('plGroupSelect');
        var chosenGroupId = selectEl ? selectEl.value : '';
        state.ingesting = true;
        renderPill();

        try {
          chrome.runtime.sendMessage(
            {
              type: 'PASSIVE_INGEST',
              payload: {
                groupId: chosenGroupId || undefined,
                groupName: !chosenGroupId ? String(detail.title || document.title).slice(0, 80) : undefined,
                platform: detail.platform,
                shopName: detail.shopName,
                title: detail.title,
                url: detail.url || location.href,
                skuLabel: detail.skuLabel,
                skuGroups: detail.skuGroups,
                skuOptions: detail.skuOptions,
                listPrice: detail.price,
                imageUrl: detail.imageUrl,
                isOfficial: detail.isOfficial,
              },
            },
            function (res) {
              state.ingesting = false;
              if (chrome.runtime.lastError) {
                renderPill();
                return;
              }
              if (res && res.ok) {
                state.popoverOpen = false;
                state.latestResp.sync = {
                  matched: true,
                  action: res.action || 'created',
                  groupId: res.group ? res.group.id : '',
                  groupName: res.group ? res.group.name : '',
                  priceDiff: 0,
                };
                renderPill();
                scheduleCollapse();
              } else {
                renderPill();
              }
            }
          );
        } catch (_err) {
          state.ingesting = false;
          renderPill();
        }
      });
    }
  }

  function triggerPassiveSync(forceCheck) {
    if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.id) return;
    if (state.dismissedForUrl === location.href) return;
    var now = Date.now();
    if (!forceCheck && now - state.lastTriggerAt < 3500) return;
    state.lastTriggerAt = now;

    try {
      chrome.runtime.sendMessage({ type: 'PASSIVE_PAGE_READY' }, function (resp) {
        if (chrome.runtime.lastError || !resp) return;
        if (resp.ignored || resp.serverOffline || !resp.ok || !resp.detail) {
          if (resp.ignored || resp.serverOffline) removeHost();
          return;
        }

        var sig =
          String(resp.detail.price || '') +
          '::' +
          String(resp.detail.skuLabel || '') +
          '::' +
          location.href +
          '::' +
          String(Boolean(resp.sync && resp.sync.matched)) +
          '::' +
          String((resp.sync && resp.sync.action) || '') +
          '::' +
          String((resp.sync && resp.sync.trackedSkuLabel) || '');
        var isNew = sig !== state.lastSignature;
        state.lastSignature = sig;
        state.latestResp = resp;
        if (isNew || !hostEl) {
          renderPill();
          if (resp.sync && resp.sync.matched) {
            scheduleCollapse();
          }
        }
      });
    } catch (_ignoreMsgErr) {}
  }

  // Initial sync after SPA price & SKU hydration
  setTimeout(function () {
    triggerPassiveSync(true);
  }, 2200);

  // Re-sync when user switches SKU variant on the page (debounced, 0 extra requests)
  var clickTimer = null;
  document.addEventListener(
    'click',
    function (ev) {
      var target = ev && ev.target;
      if (!target || !target.closest) return;
      if (hostEl && hostEl.contains(target)) return;
      if (
        target.closest(
          '[class*="sku"], [class*="SkuItem"], [class*="skuItem"], [class*="valueItem"], [class*="ValueItem"], [class*="spec"], #choose-attrs, .tb-prop, dl.tm-sale-prop'
        )
      ) {
        if (clickTimer) clearTimeout(clickTimer);
        clickTimer = setTimeout(function () {
          triggerPassiveSync(false);
        }, 1500);
      }
    },
    true
  );

  // Detect SPA navigation changes across item variants
  setInterval(function () {
    if (location.href !== state.lastKnownHref) {
      state.lastKnownHref = location.href;
      state.popoverOpen = false;
      state.collapsed = false;
      setTimeout(function () {
        triggerPassiveSync(true);
      }, 1500);
    }
  }, 1200);
})();
