/* global chrome */
(function () {
  var serverInput = document.getElementById('serverUrl');
  var captureBtn = document.getElementById('captureBtn');
  var openBtn = document.getElementById('openBtn');
  var statusBox = document.getElementById('statusBox');
  var pillsBox = document.getElementById('platformStatusPills');
  var resetBtn = document.getElementById('resetCooldownBtn');
  var passiveToggle = document.getElementById('passiveSyncToggle');
  var authTokenInput = document.getElementById('authTokenInput');
  var saveTokenBtn = document.getElementById('saveTokenBtn');

  function safeOrigin(value) {
    var raw = String(value || '').trim().replace(/\/+$/, '');
    try {
      var u = new URL(raw);
      // 与桌面版端口顺延一致：回环地址任意端口合法，不再写死端口区间
      if (
        (u.protocol === 'http:' || u.protocol === 'https:') &&
        (u.hostname === 'localhost' || u.hostname === '127.0.0.1')
      ) {
        return u.origin;
      }
    } catch (_e) {
      /* 非法地址回落到默认本地服务 */
    }
    return 'http://localhost:3456';
  }

  var PLATFORMS = [
    { key: 'jd', label: '京东' },
    { key: 'taobao', label: '淘宝' },
    { key: 'pdd', label: '拼多多' },
  ];

  var latestPlatforms = null;

  chrome.storage.local.get(['serverOrigin', 'authToken'], function (res) {
    if (res && res.serverOrigin) {
      serverInput.value = res.serverOrigin;
    }
    if (res && res.authToken && authTokenInput) {
      authTokenInput.value = res.authToken;
    }
  });

  if (saveTokenBtn && authTokenInput) {
    saveTokenBtn.addEventListener('click', function () {
      var token = String(authTokenInput.value || '').trim();
      chrome.storage.local.set({ authToken: token });
      showStatus(token ? '扩展凭证已保存，可重新采集' : '已清除扩展凭证', true);
    });
  }

  function showStatus(text, isOk) {
    statusBox.textContent = text;
    statusBox.className = 'status ' + (isOk ? 'ok' : 'err');
  }

  function formatRemain(ms) {
    var sec = Math.max(1, Math.ceil(ms / 1000));
    var m = Math.floor(sec / 60);
    var s = sec % 60;
    return m + ':' + (s < 10 ? '0' : '') + s;
  }

  function renderGovernance() {
    if (!pillsBox || !latestPlatforms) return;
    var now = Date.now();
    var anyWarn = false;
    var html = '';

    for (var i = 0; i < PLATFORMS.length; i++) {
      var p = PLATFORMS[i];
      var item = latestPlatforms[p.key];
      var cls = 'ok';
      var text = p.label + ' · 正常';
      if (item && item.status === 'cooldown' && item.cooldownUntil > now) {
        cls = 'warn';
        text = p.label + ' · 冷却 ' + formatRemain(item.cooldownUntil - now);
        anyWarn = true;
      } else if (item && item.status === 'needs_login') {
        cls = 'warn';
        text = p.label + ' · 需登录';
        anyWarn = true;
      }
      html += '<span class="gov-pill ' + cls + '">' + text + '</span>';
    }

    pillsBox.innerHTML = html;
    if (resetBtn) {
      resetBtn.style.display = anyWarn ? 'inline-block' : 'none';
    }
  }

  function refreshGovernance() {
    chrome.runtime.sendMessage({ type: 'GET_PLATFORM_STATUS' }, function (res) {
      if (chrome.runtime.lastError || !res || !res.ok) return;
      latestPlatforms = res.platforms;
      if (passiveToggle && typeof res.passiveSyncEnabled === 'boolean') {
        passiveToggle.checked = res.passiveSyncEnabled;
      }
      renderGovernance();
    });
  }

  refreshGovernance();
  setInterval(renderGovernance, 1000);

  if (resetBtn) {
    resetBtn.addEventListener('click', function () {
      chrome.runtime.sendMessage(
        { type: 'RESET_PLATFORM_STATUS', payload: { platform: 'all' } },
        function (res) {
          if (res && res.ok) {
            latestPlatforms = res.platforms;
            renderGovernance();
          }
        }
      );
    });
  }

  if (passiveToggle) {
    passiveToggle.addEventListener('change', function () {
      chrome.runtime.sendMessage(
        { type: 'SET_PASSIVE_SYNC', payload: { enabled: Boolean(passiveToggle.checked) } },
        function (res) {
          if (res && res.ok) {
            latestPlatforms = res.platforms;
            renderGovernance();
          }
        }
      );
    });
  }

  openBtn.addEventListener('click', function () {
    var origin = safeOrigin(serverInput.value);
    chrome.tabs.create({ url: origin });
  });

  captureBtn.addEventListener('click', async function () {
    var origin = safeOrigin(serverInput.value);
    chrome.storage.local.set({ serverOrigin: origin });
    captureBtn.disabled = true;
    captureBtn.textContent = '采集中...';

    try {
      var tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      var activeTab = tabs && tabs[0];
      if (!activeTab || !activeTab.id) {
        showStatus('未找到当前活动标签页', false);
        return;
      }

      await chrome.scripting.executeScript({
        target: { tabId: activeTab.id },
        world: 'MAIN',
        files: ['parsers/extractors.js'],
      });

      var execRes = await chrome.scripting.executeScript({
        target: { tabId: activeTab.id },
        world: 'MAIN',
        func: async function () {
          var detail = priceLedgerExtractDetail();
          if (detail && detail.ok && typeof priceLedgerExtractSkus === 'function') {
            try {
              var skuRes = await priceLedgerExtractSkus();
              detail.skuGroups = skuRes && skuRes.ok && Array.isArray(skuRes.groups) ? skuRes.groups : [];
              detail.skuOptions = skuRes && skuRes.ok && Array.isArray(skuRes.options) ? skuRes.options : [];
              if (!detail.skuLabel && skuRes && skuRes.selectedLabel) {
                detail.skuLabel = skuRes.selectedLabel;
              }
            } catch (_ignoreSkuErr) {
              detail.skuGroups = [];
              detail.skuOptions = [];
            }
          }
          return detail;
        },
      });

      var extracted = execRes && execRes[0] && execRes[0].result;
      if (!extracted || !extracted.ok) {
        showStatus((extracted && extracted.error) || '当前页面无法提取商品信息', false);
        return;
      }

      var tokenRes = await new Promise(function (resolve) {
        chrome.storage.local.get(['authToken'], resolve);
      });
      var token = String((tokenRes && tokenRes.authToken) || '').trim();
      var reqHeaders = { 'Content-Type': 'application/json' };
      if (token) reqHeaders['X-PL-Token'] = token;

      var resp = await fetch(origin + '/api/ingest', {
        method: 'POST',
        headers: reqHeaders,
        body: JSON.stringify(extracted),
      });

      var json = await resp.json().catch(function () { return {}; });
      if (resp.status === 401) {
        showStatus('未授权：请在今日买主界面「设置 → 一键授权扩展连接」后重试', false);
        return;
      }
      if (!resp.ok) {
        showStatus(json.error || '推送失败，请确认本地今日买服务已启动', false);
        return;
      }

      if (extracted.platform) {
        chrome.runtime.sendMessage(
          { type: 'RESET_PLATFORM_STATUS', payload: { platform: extracted.platform } },
          function () {
            refreshGovernance();
          }
        );
      }

      var verb = json.action === 'updated' ? '已自动去重并更新原报价' : '已新增入库';
      var skuHint =
        extracted.skuGroups && extracted.skuGroups.length > 0
          ? '，已同步 ' + extracted.skuGroups.length + ' 组型号'
          : '';
      showStatus(
        verb + '：' + (json.group ? json.group.name : extracted.title) + '（¥' + (extracted.price || '-') + skuHint + '）',
        true
      );
    } catch (err) {
      showStatus('连接今日买失败：' + (err && err.message ? err.message : String(err)), false);
    } finally {
      captureBtn.disabled = false;
      captureBtn.textContent = '一键采集 / 更新当前商品';
    }
  });
})();
