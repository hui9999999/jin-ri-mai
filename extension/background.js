/* global chrome */
importScripts('parsers/extractors.js');

var EXT_VERSION = '2.6.1';
var DEFAULT_SERVER_ORIGIN = 'http://localhost:3456';
var HEALTH_STORAGE_KEY = 'pl_platform_health_v1';
var CACHE_STORAGE_KEY = 'pl_ext_cache_v1';
var PASSIVE_ENABLED_KEY = 'pl_passive_sync_enabled';
var SERVER_ORIGIN_KEY = 'serverOrigin';
var AUTH_TOKEN_KEY = 'authToken';
var PAIRED_ORIGIN_KEY = 'pairedOrigin';

var PLATFORM_LABELS_MAP = {
  jd: '京东',
  taobao: '淘宝 / 天猫',
  pdd: '拼多多',
};

var PLATFORM_MIN_INTERVAL_MS = {
  jd: 4500,
  taobao: 4500,
  pdd: 9000,
};

var COOLDOWN_LADDER_MS = [3 * 60 * 1000, 6 * 60 * 1000, 10 * 60 * 1000];
var SEARCH_CACHE_TTL_MS = 15 * 60 * 1000;
var PDD_SEARCH_CACHE_TTL_MS = 60 * 60 * 1000;
var DETAIL_CACHE_TTL_MS = 20 * 60 * 1000;
var SKU_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

var MAX_SEARCH_CACHE = 35;
var MAX_DETAIL_CACHE = 80;
var MAX_SKU_CACHE = 120;

var FG_TABS_SESSION_KEY = 'pl_opened_fg_tabs_v1';

var internalBackgroundTabIds = new Set();
var openedForegroundSearchTabIds = new Set();

function persistOpenedForegroundTabs() {
  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.session) {
    var obj = {};
    obj[FG_TABS_SESSION_KEY] = Array.from(openedForegroundSearchTabIds);
    try {
      var p = chrome.storage.session.set(obj);
      if (p && typeof p.catch === 'function') p.catch(function () {});
    } catch (_e) {}
  }
}

if (typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.onRemoved) {
  chrome.tabs.onRemoved.addListener(function (tabId) {
    internalBackgroundTabIds.delete(tabId);
    if (openedForegroundSearchTabIds.delete(tabId)) {
      persistOpenedForegroundTabs();
    }
  });
}

function defaultHealthItem(plat) {
  return {
    platform: plat,
    status: 'ok',
    cooldownUntil: 0,
    consecutiveHits: 0,
    reason: '',
    lastUrl: '',
    updatedAt: Date.now(),
  };
}

var platformHealth = {
  jd: defaultHealthItem('jd'),
  taobao: defaultHealthItem('taobao'),
  pdd: defaultHealthItem('pdd'),
};

var extCache = {
  search: {},
  detail: {},
  sku: {},
};

var passiveSyncEnabled = true;
var serverOriginCache = DEFAULT_SERVER_ORIGIN;
var authTokenCache = '';
var pairedOriginCache = '';

var COMMERCE_HOST_RE = /(^|\.)(jd\.com|jd\.hk|taobao\.com|tmall\.com|tmall\.hk|yangkeduo\.com|pinduoduo\.com)$/;

/** 回环地址判定：不猜端口范围，桌面版端口顺延到任意值都合法 */
function isAppOriginUrl(raw) {
  try {
    var u = new URL(String(raw || ''));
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

function originOf(raw) {
  try {
    return new URL(String(raw || '')).origin;
  } catch (_e) {
    return '';
  }
}

/** 已配对页面：用户点过「一键授权扩展连接」的那个页面 origin */
function isPairedOrigin(raw) {
  return Boolean(pairedOriginCache) && originOf(raw) === pairedOriginCache;
}

function isCommerceUrl(raw) {
  try {
    var u = new URL(String(raw || ''));
    return u.protocol === 'https:' && COMMERCE_HOST_RE.test(u.hostname.toLowerCase());
  } catch (_e) {
    return false;
  }
}

function senderUrl(sender) {
  return String((sender && (sender.url || (sender.tab && sender.tab.url))) || '');
}

function isTrustedSender(sender, msgType) {
  if (sender && sender.id && chrome.runtime.id && sender.id !== chrome.runtime.id) return false;
  var url = senderUrl(sender);
  if (!url || url.indexOf('chrome-extension://') === 0) {
    return !sender || !sender.id || sender.id === chrome.runtime.id;
  }
  // 电商 content script 上报采集数据
  if (isCommerceUrl(url)) return true;
  // 未配对前只允许回环页面做 PING 与一键授权；其余消息必须来自已配对页面
  if (msgType === 'PING' || msgType === 'SET_AUTH_TOKEN') return isAppOriginUrl(url);
  return isPairedOrigin(url);
}

function normalizeServerOrigin(raw) {
  var candidate = String(raw || '').trim().replace(/\/+$/, '');
  if (!candidate || !isAppOriginUrl(candidate)) return DEFAULT_SERVER_ORIGIN;
  return originOf(candidate) || DEFAULT_SERVER_ORIGIN;
}

function authedHeaders(extra) {
  var h = Object.assign({ 'Content-Type': 'application/json' }, extra || {});
  if (authTokenCache) h['X-PL-Token'] = authTokenCache;
  return h;
}

var platformQueueTail = {
  jd: Promise.resolve(),
  taobao: Promise.resolve(),
  pdd: Promise.resolve(),
  other: Promise.resolve(),
};

var platformLastRunAt = {
  jd: 0,
  taobao: 0,
  pdd: 0,
  other: 0,
};

var stateLoadPromise = null;
var cachePersistTimer = null;

function normalizePlatformKey(platformOrUrl) {
  var raw = String(platformOrUrl || '').toLowerCase().trim();
  if (!raw) return 'other';
  if (raw === 'jd' || raw.indexOf('jd.com') !== -1 || raw.indexOf('jd.hk') !== -1) {
    return 'jd';
  }
  if (
    raw === 'taobao' ||
    raw === 'tmall' ||
    raw.indexOf('taobao.com') !== -1 ||
    raw.indexOf('tmall.com') !== -1 ||
    raw.indexOf('tmall.hk') !== -1
  ) {
    return 'taobao';
  }
  if (
    raw === 'pdd' ||
    raw.indexOf('yangkeduo.com') !== -1 ||
    raw.indexOf('pinduoduo.com') !== -1
  ) {
    return 'pdd';
  }
  return 'other';
}

function canonicalUrlKey(url) {
  var clean = String(url || '').trim();
  if (!clean) return '';
  var plat = normalizePlatformKey(clean);
  if (plat === 'jd') {
    var jm = clean.match(/item\.jd\.(?:com|hk)\/(\d+)\.html/i) || clean.match(/[?&]sku=(\d+)/i);
    if (jm) return 'jd:' + jm[1];
  } else if (plat === 'taobao') {
    var tm = clean.match(/[?&]id=(\d+)/i);
    if (tm) return 'tb:' + tm[1];
  } else if (plat === 'pdd') {
    var pm = clean.match(/[?&]goods_id=(\d+)/i);
    if (pm) return 'pdd:' + pm[1];
  }
  try {
    var u = new URL(clean);
    return (u.origin + u.pathname).toLowerCase();
  } catch (_ignoreUrl) {
    return clean.split('#')[0].split('?')[0].toLowerCase();
  }
}

function sleep(ms) {
  return new Promise(function (resolve) {
    setTimeout(resolve, ms);
  });
}

function cloneHealthSnapshot() {
  return {
    jd: Object.assign({}, platformHealth.jd),
    taobao: Object.assign({}, platformHealth.taobao),
    pdd: Object.assign({}, platformHealth.pdd),
  };
}

function getEffectiveHealthSnapshot() {
  var now = Date.now();
  var snap = cloneHealthSnapshot();
  ['jd', 'taobao', 'pdd'].forEach(function (k) {
    var item = snap[k];
    if (item.status === 'cooldown' && item.cooldownUntil > 0 && item.cooldownUntil <= now) {
      item.status = 'ok';
      item.cooldownUntil = 0;
      item.reason = '';
    }
  });
  return snap;
}

function getCacheStats() {
  return {
    searchCount: Object.keys(extCache.search || {}).length,
    detailCount: Object.keys(extCache.detail || {}).length,
    skuCount: Object.keys(extCache.sku || {}).length,
  };
}

function pruneCacheBucket(bucket, ttlMs, maxEntries) {
  var now = Date.now();
  var keys = Object.keys(bucket);
  for (var i = 0; i < keys.length; i++) {
    var k = keys[i];
    var entryTtl = typeof ttlMs === 'function' ? ttlMs(k, bucket[k]) : ttlMs;
    if (!bucket[k] || !bucket[k].savedAt || now - bucket[k].savedAt > entryTtl) {
      delete bucket[k];
    }
  }
  var remaining = Object.keys(bucket);
  if (remaining.length > maxEntries) {
    remaining.sort(function (a, b) {
      return (bucket[a].savedAt || 0) - (bucket[b].savedAt || 0);
    });
    var dropCount = remaining.length - maxEntries;
    for (var j = 0; j < dropCount; j++) {
      delete bucket[remaining[j]];
    }
  }
}

async function ensureStateLoaded() {
  if (!stateLoadPromise) {
    stateLoadPromise = new Promise(function (resolve) {
      chrome.storage.local.get(
        [HEALTH_STORAGE_KEY, CACHE_STORAGE_KEY, PASSIVE_ENABLED_KEY, SERVER_ORIGIN_KEY, AUTH_TOKEN_KEY, PAIRED_ORIGIN_KEY],
        function (res) {
          if (res && res[HEALTH_STORAGE_KEY]) {
            ['jd', 'taobao', 'pdd'].forEach(function (k) {
              if (res[HEALTH_STORAGE_KEY][k]) {
                platformHealth[k] = Object.assign(defaultHealthItem(k), res[HEALTH_STORAGE_KEY][k]);
              }
            });
          }
          if (res && res[CACHE_STORAGE_KEY]) {
            extCache = {
              search: res[CACHE_STORAGE_KEY].search || {},
              detail: res[CACHE_STORAGE_KEY].detail || {},
              sku: res[CACHE_STORAGE_KEY].sku || {},
            };
            pruneCacheBucket(extCache.search, searchCacheBucketTtl, MAX_SEARCH_CACHE);
            pruneCacheBucket(extCache.detail, DETAIL_CACHE_TTL_MS, MAX_DETAIL_CACHE);
            pruneCacheBucket(extCache.sku, SKU_CACHE_TTL_MS, MAX_SKU_CACHE);
          }
          if (res && typeof res[PASSIVE_ENABLED_KEY] === 'boolean') {
            passiveSyncEnabled = res[PASSIVE_ENABLED_KEY];
          }
          if (res && typeof res[SERVER_ORIGIN_KEY] === 'string' && res[SERVER_ORIGIN_KEY].trim()) {
            serverOriginCache = normalizeServerOrigin(res[SERVER_ORIGIN_KEY]);
          }
          if (res && typeof res[AUTH_TOKEN_KEY] === 'string') {
            authTokenCache = res[AUTH_TOKEN_KEY].trim();
          }
          if (res && typeof res[PAIRED_ORIGIN_KEY] === 'string') {
            pairedOriginCache = res[PAIRED_ORIGIN_KEY].trim();
          }
          if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.session) {
            try {
              chrome.storage.session.get([FG_TABS_SESSION_KEY], function (sRes) {
                var arr = sRes && sRes[FG_TABS_SESSION_KEY];
                if (Array.isArray(arr)) {
                  arr.forEach(function (id) {
                    if (typeof id === 'number') openedForegroundSearchTabIds.add(id);
                  });
                }
                resolve();
              });
              return;
            } catch (_e) {}
          }
          resolve();
        }
      );
    });
  }
  return stateLoadPromise;
}

function persistHealth() {
  var obj = {};
  obj[HEALTH_STORAGE_KEY] = cloneHealthSnapshot();
  chrome.storage.local.set(obj);
}

function scheduleCachePersist() {
  if (cachePersistTimer) return;
  cachePersistTimer = setTimeout(function () {
    cachePersistTimer = null;
    pruneCacheBucket(extCache.search, searchCacheBucketTtl, MAX_SEARCH_CACHE);
    pruneCacheBucket(extCache.detail, DETAIL_CACHE_TTL_MS, MAX_DETAIL_CACHE);
    pruneCacheBucket(extCache.sku, SKU_CACHE_TTL_MS, MAX_SKU_CACHE);
    var obj = {};
    obj[CACHE_STORAGE_KEY] = extCache;
    chrome.storage.local.set(obj);
  }, 400);
}

function isTargetAppTabUrl(tabUrl) {
  var o = originOf(tabUrl);
  if (!o) return false;
  if (pairedOriginCache && o === pairedOriginCache) return true;
  if (serverOriginCache && o === originOf(serverOriginCache)) return true;
  return false;
}

function broadcastToAppTabs(type, payload) {
  if (!chrome.tabs || !chrome.tabs.query) return;
  if (!pairedOriginCache && !serverOriginCache) return;
  chrome.tabs.query({ url: ['http://localhost/*', 'http://127.0.0.1/*'] }, function (tabs) {
    if (!tabs) return;
    for (var i = 0; i < tabs.length; i++) {
      if (tabs[i] && tabs[i].id && isTargetAppTabUrl(tabs[i].url)) {
        chrome.tabs.sendMessage(tabs[i].id, { type: type, payload: payload }).catch(function () {});
      }
    }
  });
}

function broadcastPlatformStatus() {
  broadcastToAppTabs('PLATFORM_STATUS_CHANGED', {
    platforms: getEffectiveHealthSnapshot(),
    passiveSyncEnabled: passiveSyncEnabled,
    cacheStats: getCacheStats(),
  });
}

function formatRemainingMs(ms) {
  var totalSec = Math.max(1, Math.ceil(ms / 1000));
  var m = Math.floor(totalSec / 60);
  var s = totalSec % 60;
  if (m > 0) {
    return m + '分' + (s < 10 ? '0' : '') + s + '秒';
  }
  return s + '秒';
}

function checkPlatformGate(platKey) {
  if (platKey !== 'jd' && platKey !== 'taobao' && platKey !== 'pdd') {
    return { blocked: false };
  }
  var item = platformHealth[platKey];
  var now = Date.now();
  if (item.status === 'cooldown') {
    if (item.cooldownUntil > now) {
      var label = PLATFORM_LABELS_MAP[platKey] || platKey;
      return {
        blocked: true,
        status: 'cooldown',
        cooldownUntil: item.cooldownUntil,
        lastUrl: item.lastUrl,
        reason:
          label +
          '风控冷却中（剩余 ' +
          formatRemainingMs(item.cooldownUntil - now) +
          '），已自动暂停后台请求以保护账号。可先去平台页确认，或点击「已恢复」解除。',
      };
    }
    // Expired cooldown auto-recovers
    item.status = 'ok';
    item.cooldownUntil = 0;
    item.reason = '';
    item.updatedAt = now;
    persistHealth();
    broadcastPlatformStatus();
  }
  return { blocked: false, gateStatus: item.status };
}

function recordPlatformSuccess(platKey) {
  if (platKey !== 'jd' && platKey !== 'taobao' && platKey !== 'pdd') return;
  var item = platformHealth[platKey];
  if (item.status !== 'ok' || item.cooldownUntil !== 0 || item.consecutiveHits !== 0) {
    platformHealth[platKey] = defaultHealthItem(platKey);
    persistHealth();
    broadcastPlatformStatus();
  }
}

function recordPlatformCooldown(platKey, reason, lastUrl) {
  if (platKey !== 'jd' && platKey !== 'taobao' && platKey !== 'pdd') return;
  var prev = platformHealth[platKey];
  var hits = (prev.consecutiveHits || 0) + 1;
  var idx = Math.min(hits - 1, COOLDOWN_LADDER_MS.length - 1);
  var durationMs = COOLDOWN_LADDER_MS[idx];
  var now = Date.now();
  platformHealth[platKey] = {
    platform: platKey,
    status: 'cooldown',
    cooldownUntil: now + durationMs,
    consecutiveHits: hits,
    reason: reason || (PLATFORM_LABELS_MAP[platKey] + '触发临时访问频控'),
    lastUrl: lastUrl || prev.lastUrl || '',
    updatedAt: now,
  };
  persistHealth();
  broadcastPlatformStatus();
}

function recordPlatformNeedsLogin(platKey, reason, lastUrl) {
  if (platKey !== 'jd' && platKey !== 'taobao' && platKey !== 'pdd') return;
  var prev = platformHealth[platKey];
  var now = Date.now();
  platformHealth[platKey] = {
    platform: platKey,
    status: 'needs_login',
    cooldownUntil: 0,
    consecutiveHits: prev.consecutiveHits || 0,
    reason: reason || (PLATFORM_LABELS_MAP[platKey] + '需要登录或完成页面确认'),
    lastUrl: lastUrl || prev.lastUrl || '',
    updatedAt: now,
  };
  persistHealth();
  broadcastPlatformStatus();
}

function resetPlatformHealth(platOrAll) {
  if (platOrAll === 'all') {
    ['jd', 'taobao', 'pdd'].forEach(function (k) {
      platformHealth[k] = defaultHealthItem(k);
    });
  } else {
    var k = normalizePlatformKey(platOrAll);
    if (k === 'jd' || k === 'taobao' || k === 'pdd') {
      platformHealth[k] = defaultHealthItem(k);
    }
  }
  persistHealth();
  broadcastPlatformStatus();
}

function enqueuePlatformTask(platKey, taskFn) {
  var key = platKey === 'jd' || platKey === 'taobao' || platKey === 'pdd' ? platKey : 'other';
  var minInterval = PLATFORM_MIN_INTERVAL_MS[key] || 2000;

  var next = platformQueueTail[key].then(async function () {
    var elapsed = Date.now() - (platformLastRunAt[key] || 0);
    if (platformLastRunAt[key] > 0 && elapsed < minInterval) {
      var jitter = Math.floor(Math.random() * 1200);
      await sleep(minInterval - elapsed + jitter);
    }
    platformLastRunAt[key] = Date.now();
    try {
      return await taskFn();
    } finally {
      platformLastRunAt[key] = Date.now();
    }
  });

  platformQueueTail[key] = next.catch(function () {});
  return next;
}

function getSearchCacheTtlMs(platKey) {
  return platKey === 'pdd' ? PDD_SEARCH_CACHE_TTL_MS : SEARCH_CACHE_TTL_MS;
}

function searchCacheBucketTtl(cacheKey) {
  return String(cacheKey || '').indexOf('pdd::') === 0
    ? PDD_SEARCH_CACHE_TTL_MS
    : SEARCH_CACHE_TTL_MS;
}

function getCachedSearch(platKey, keyword) {
  var key = platKey + '::' + String(keyword || '').trim().toLowerCase();
  var entry = extCache.search[key];
  if (!entry) return null;
  if (Date.now() - entry.savedAt > getSearchCacheTtlMs(platKey)) {
    delete extCache.search[key];
    return null;
  }
  return entry;
}

function setCachedSearch(platKey, keyword, result) {
  if (!result || result.status !== 'ok' || !result.items || result.items.length === 0) return;
  var key = platKey + '::' + String(keyword || '').trim().toLowerCase();
  extCache.search[key] = {
    savedAt: Date.now(),
    updatedAt: new Date().toISOString(),
    result: result,
  };
  pruneCacheBucket(extCache.search, searchCacheBucketTtl, MAX_SEARCH_CACHE);
  scheduleCachePersist();
}

function getCachedDetail(url) {
  var key = canonicalUrlKey(url);
  if (!key) return null;
  var entry = extCache.detail[key];
  if (!entry) return null;
  if (Date.now() - entry.savedAt > DETAIL_CACHE_TTL_MS) {
    delete extCache.detail[key];
    return null;
  }
  return entry.detail;
}

function setCachedDetail(url, detail) {
  if (!detail || !detail.ok || !(detail.price > 0)) return;
  var key = canonicalUrlKey(url);
  if (!key) return;
  extCache.detail[key] = {
    savedAt: Date.now(),
    detail: Object.assign({}, detail),
  };
  pruneCacheBucket(extCache.detail, DETAIL_CACHE_TTL_MS, MAX_DETAIL_CACHE);
  scheduleCachePersist();
}

function getCachedSku(url) {
  var key = canonicalUrlKey(url);
  if (!key) return null;
  var entry = extCache.sku[key];
  if (!entry) return null;
  if (Date.now() - entry.savedAt > SKU_CACHE_TTL_MS) {
    delete extCache.sku[key];
    return null;
  }
  return entry.sku;
}

function setCachedSku(url, skuRes) {
  if (!skuRes || !skuRes.ok) return;
  var hasData =
    (Array.isArray(skuRes.groups) && skuRes.groups.length > 0) ||
    (Array.isArray(skuRes.options) && skuRes.options.length > 0);
  if (!hasData) return;
  var key = canonicalUrlKey(url);
  if (!key) return;
  extCache.sku[key] = {
    savedAt: Date.now(),
    sku: Object.assign({}, skuRes),
  };
  pruneCacheBucket(extCache.sku, SKU_CACHE_TTL_MS, MAX_SKU_CACHE);
  scheduleCachePersist();
}

function buildSearchUrl(platform, keyword) {
  var q = encodeURIComponent((keyword || '').trim());
  if (platform === 'jd') return 'https://search.jd.com/Search?keyword=' + q + '&enc=utf-8';
  if (platform === 'taobao' || platform === 'tmall') return 'https://s.taobao.com/search?q=' + q;
  if (platform === 'pdd') return 'https://mobile.yangkeduo.com/search_result.html?search_key=' + q;
  return '';
}

function waitForTabComplete(tabId, timeoutMs) {
  return new Promise(function (resolve) {
    var done = false;
    var timer = setTimeout(function () {
      if (done) return;
      done = true;
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    }, timeoutMs);

    function finish() {
      if (done) return;
      done = true;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(listener);
      setTimeout(resolve, 1600);
    }

    function listener(updatedId, info) {
      if (updatedId === tabId && info.status === 'complete') {
        finish();
      }
    }

    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs.get(tabId, function (tabInfo) {
      if (tabInfo && tabInfo.status === 'complete') {
        finish();
      }
    });
  });
}

async function searchSinglePlatform(platform, keyword, force) {
  await ensureStateLoaded();
  var searchUrl = buildSearchUrl(platform, keyword);
  if (!searchUrl) {
    return { platform: platform, status: 'error', searchUrl: '', message: '不支持的平台', items: [] };
  }

  var platKey = normalizePlatformKey(platform);

  if (!force) {
    var cached = getCachedSearch(platKey, keyword);
    if (cached && cached.result) {
      return Object.assign({}, cached.result, {
        platform: platform,
        cached: true,
        cachedAt: cached.updatedAt,
      });
    }
  }

  var gate = checkPlatformGate(platKey);
  if (gate.blocked) {
    return {
      platform: platform,
      status: 'captcha',
      searchUrl: searchUrl,
      message: gate.reason,
      items: [],
      fromCooldown: true,
      cooldownUntil: gate.cooldownUntil,
    };
  }

  return enqueuePlatformTask(platKey, async function () {
    // Re-check gate inside the queued slot in case an earlier queued task triggered cooldown
    var innerGate = checkPlatformGate(platKey);
    if (innerGate.blocked) {
      return {
        platform: platform,
        status: 'captcha',
        searchUrl: searchUrl,
        message: innerGate.reason,
        items: [],
        fromCooldown: true,
        cooldownUntil: innerGate.cooldownUntil,
      };
    }

    var tab = null;
    try {
      tab = await chrome.tabs.create({ url: searchUrl, active: false });
      if (tab && tab.id) internalBackgroundTabIds.add(tab.id);
      await waitForTabComplete(tab.id, 10000);

      var payload = null;
      var maxAttempts = platform === 'jd' ? 4 : 3;
      for (var attempt = 0; attempt < maxAttempts; attempt++) {
        var execOpts = {
          target: { tabId: tab.id },
          func: priceLedgerExtractSearch,
          args: [platform],
        };
        if (platform === 'pdd') {
          execOpts.world = 'MAIN';
        }
        var execRes = await chrome.scripting.executeScript(execOpts);
        payload = execRes && execRes[0] && execRes[0].result ? execRes[0].result : null;
        if (payload && payload.status === 'ok' && payload.items && payload.items.length > 0) {
          break;
        }
        if (payload && (payload.status === 'needs_login' || payload.status === 'captcha')) {
          break;
        }
        if (attempt < maxAttempts - 1) {
          await sleep(platform === 'pdd' ? 1800 : 1400);
        }
      }

      if (!payload) {
        return {
          platform: platform,
          status: 'error',
          searchUrl: searchUrl,
          message: '脚本未能从目标标签页返回数据（请确认扩展权限正常）',
          items: [],
        };
      }

      if (payload.status === 'captcha') {
        recordPlatformCooldown(platKey, payload.message, searchUrl);
      } else if (payload.status === 'needs_login') {
        recordPlatformNeedsLogin(platKey, payload.message, searchUrl);
      } else if (payload.status === 'ok' && payload.items && payload.items.length > 0) {
        recordPlatformSuccess(platKey);
      }

      var resultObj = {
        platform: platform,
        status: payload.status,
        searchUrl: searchUrl,
        message: payload.message,
        items: payload.items || [],
      };
      if (payload.status === 'captcha') {
        resultObj.cooldownUntil = platformHealth[platKey] ? platformHealth[platKey].cooldownUntil : 0;
      }
      if (payload.status === 'ok' && resultObj.items.length > 0) {
        setCachedSearch(platKey, keyword, resultObj);
      }
      return resultObj;
    } catch (err) {
      return {
        platform: platform,
        status: 'error',
        searchUrl: searchUrl,
        message: err && err.message ? err.message : String(err),
        items: [],
      };
    } finally {
      if (tab && tab.id) {
        internalBackgroundTabIds.delete(tab.id);
        chrome.tabs.remove(tab.id).catch(function () {});
      }
    }
  });
}

async function fetchDetailInBackground(url, force) {
  await ensureStateLoaded();
  var platKey = normalizePlatformKey(url);

  if (!force) {
    var cached = getCachedDetail(url);
    if (cached) {
      return Object.assign({}, cached, { cached: true });
    }
  }

  var gate = checkPlatformGate(platKey);
  if (gate.blocked) {
    return {
      ok: false,
      blocked: true,
      fromCooldown: true,
      cooldownUntil: gate.cooldownUntil,
      platform: platKey,
      url: url,
      error: gate.reason,
    };
  }

  return enqueuePlatformTask(platKey, async function () {
    var innerGate = checkPlatformGate(platKey);
    if (innerGate.blocked) {
      return {
        ok: false,
        blocked: true,
        fromCooldown: true,
        cooldownUntil: innerGate.cooldownUntil,
        platform: platKey,
        url: url,
        error: innerGate.reason,
      };
    }

    var tab = null;
    try {
      tab = await chrome.tabs.create({ url: url, active: false });
      if (tab && tab.id) internalBackgroundTabIds.add(tab.id);
      await waitForTabComplete(tab.id, 10000);
      var execRes = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        world: 'MAIN',
        func: priceLedgerExtractDetail,
      });
      var detail = (execRes && execRes[0] && execRes[0].result) || { ok: false, error: '未提取到详情' };
      if (detail && detail.ok) {
        try {
          var skuExec = await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            world: 'MAIN',
            func: priceLedgerExtractSkus,
          });
          var skuRes = skuExec && skuExec[0] && skuExec[0].result;
          detail.skuGroups = skuRes && skuRes.ok && Array.isArray(skuRes.groups) ? skuRes.groups : [];
          detail.skuOptions = skuRes && skuRes.ok && Array.isArray(skuRes.options) ? skuRes.options : [];
          if (!detail.skuLabel && skuRes && skuRes.selectedLabel) {
            detail.skuLabel = skuRes.selectedLabel;
          }
          if (skuRes && skuRes.ok) {
            setCachedSku(url, skuRes);
          }
        } catch (_ignoreSkuErr) {
          detail.skuGroups = detail.skuGroups || [];
          detail.skuOptions = detail.skuOptions || [];
        }
        recordPlatformSuccess(platKey);
        setCachedDetail(url, detail);
      } else if (detail && detail.rateLimited) {
        detail.blocked = true;
        recordPlatformCooldown(platKey, detail.error, url);
        if (platformHealth[platKey]) detail.cooldownUntil = platformHealth[platKey].cooldownUntil;
      } else if (detail && detail.needsLogin) {
        detail.blocked = true;
        recordPlatformNeedsLogin(platKey, detail.error, url);
      }
      return detail;
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    } finally {
      if (tab && tab.id) {
        internalBackgroundTabIds.delete(tab.id);
        chrome.tabs.remove(tab.id).catch(function () {});
      }
    }
  });
}

async function fetchSkusInBackground(url, force, source) {
  await ensureStateLoaded();
  var platKey = normalizePlatformKey(url);

  if (!force) {
    var cached = getCachedSku(url);
    if (cached) {
      return Object.assign({}, cached, { cached: true });
    }
  }

  var gate = checkPlatformGate(platKey);
  if (gate.blocked) {
    return {
      ok: false,
      blocked: true,
      fromCooldown: true,
      cooldownUntil: gate.cooldownUntil,
      error: gate.reason,
      groups: [],
      options: [],
    };
  }
  if (source === 'prefetch' && platformHealth[platKey] && platformHealth[platKey].status === 'needs_login') {
    return {
      ok: false,
      blocked: true,
      needsLogin: true,
      error: platformHealth[platKey].reason,
      groups: [],
      options: [],
    };
  }

  return enqueuePlatformTask(platKey, async function () {
    var innerGate = checkPlatformGate(platKey);
    if (innerGate.blocked) {
      return {
        ok: false,
        blocked: true,
        fromCooldown: true,
        cooldownUntil: innerGate.cooldownUntil,
        error: innerGate.reason,
        groups: [],
        options: [],
      };
    }

    var tab = null;
    try {
      tab = await chrome.tabs.create({ url: url, active: false });
      if (tab && tab.id) internalBackgroundTabIds.add(tab.id);
      await waitForTabComplete(tab.id, 10000);
      var execRes = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        world: 'MAIN',
        func: priceLedgerExtractSkus,
      });
      var skuRes = (execRes && execRes[0] && execRes[0].result) || {
        ok: false,
        error: '未能读取商品页型号列表',
        groups: [],
        options: [],
      };

      if (skuRes.ok) {
        recordPlatformSuccess(platKey);
        setCachedSku(url, skuRes);
      } else if (skuRes.rateLimited) {
        skuRes.blocked = true;
        recordPlatformCooldown(platKey, skuRes.error, url);
        if (platformHealth[platKey]) skuRes.cooldownUntil = platformHealth[platKey].cooldownUntil;
      } else if (skuRes.needsLogin) {
        skuRes.blocked = true;
        recordPlatformNeedsLogin(platKey, skuRes.error, url);
      }
      return skuRes;
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err), groups: [], options: [] };
    } finally {
      if (tab && tab.id) {
        internalBackgroundTabIds.delete(tab.id);
        chrome.tabs.remove(tab.id).catch(function () {});
      }
    }
  });
}

async function selectSkuInBackground(url, platform, targetLabel, targetSkuId, selections) {
  await ensureStateLoaded();
  var platKey = normalizePlatformKey(platform || url);

  var gate = checkPlatformGate(platKey);
  if (gate.blocked) {
    return {
      ok: false,
      blocked: true,
      fromCooldown: true,
      cooldownUntil: gate.cooldownUntil,
      error: gate.reason,
    };
  }

  if (
    platform === 'jd' &&
    (!Array.isArray(selections) || selections.length <= 1) &&
    targetSkuId &&
    /^\d{6,}$/.test(String(targetSkuId))
  ) {
    var skuUrl = 'https://item.jd.com/' + String(targetSkuId) + '.html';
    var detailRes = await fetchDetailInBackground(skuUrl, true);
    if (detailRes && detailRes.ok) {
      return {
        ok: true,
        label: targetLabel,
        price: detailRes.price,
        title: detailRes.title,
        url: skuUrl,
      };
    }
    return detailRes;
  }

  return enqueuePlatformTask(platKey, async function () {
    var innerGate = checkPlatformGate(platKey);
    if (innerGate.blocked) {
      return {
        ok: false,
        blocked: true,
        fromCooldown: true,
        cooldownUntil: innerGate.cooldownUntil,
        error: innerGate.reason,
      };
    }

    var tab = null;
    try {
      tab = await chrome.tabs.create({ url: url, active: false });
      if (tab && tab.id) internalBackgroundTabIds.add(tab.id);
      await waitForTabComplete(tab.id, 10000);
      var execRes = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: priceLedgerSelectSku,
        args: [Array.isArray(selections) ? selections : null, targetLabel || ''],
      });
      var selRes = (execRes && execRes[0] && execRes[0].result) || {
        ok: false,
        error: '未能切换到目标型号',
      };
      if (selRes.ok) {
        recordPlatformSuccess(platKey);
        if (selRes.price > 0) {
          var prevCached = getCachedDetail(url);
          if (prevCached) {
            setCachedDetail(selRes.url || url, Object.assign({}, prevCached, {
              price: selRes.price,
              skuLabel: selRes.label || prevCached.skuLabel,
            }));
          }
        }
      } else if (selRes.rateLimited) {
        selRes.blocked = true;
        recordPlatformCooldown(platKey, selRes.error, url);
        if (platformHealth[platKey]) selRes.cooldownUntil = platformHealth[platKey].cooldownUntil;
      } else if (selRes.needsLogin) {
        selRes.blocked = true;
        recordPlatformNeedsLogin(platKey, selRes.error, url);
      }
      return selRes;
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    } finally {
      if (tab && tab.id) {
        internalBackgroundTabIds.delete(tab.id);
        chrome.tabs.remove(tab.id).catch(function () {});
      }
    }
  });
}

async function handlePassivePageReady(senderTab) {
  await ensureStateLoaded();
  if (!passiveSyncEnabled) {
    return { ok: true, ignored: true, reason: 'disabled' };
  }
  if (!senderTab || !senderTab.id || internalBackgroundTabIds.has(senderTab.id)) {
    return { ok: true, ignored: true, reason: 'internal_tab' };
  }

  try {
    var execRes = await chrome.scripting.executeScript({
      target: { tabId: senderTab.id },
      world: 'MAIN',
      func: priceLedgerExtractDetail,
    });
    var detail = execRes && execRes[0] && execRes[0].result;
    if (!detail || !detail.ok || !(detail.price > 0)) {
      return { ok: false, detail: detail || { ok: false } };
    }

    try {
      var skuExec = await chrome.scripting.executeScript({
        target: { tabId: senderTab.id },
        world: 'MAIN',
        func: priceLedgerExtractSkus,
      });
      var skuRes = skuExec && skuExec[0] && skuExec[0].result;
      detail.skuGroups = skuRes && skuRes.ok && Array.isArray(skuRes.groups) ? skuRes.groups : [];
      detail.skuOptions = skuRes && skuRes.ok && Array.isArray(skuRes.options) ? skuRes.options : [];
      if (skuRes && skuRes.selectedLabel) {
        detail.skuLabel = skuRes.selectedLabel;
      }
      if (skuRes && skuRes.ok) {
        setCachedSku(detail.url || senderTab.url, skuRes);
      }
    } catch (_ignoreSkuErr) {
      detail.skuGroups = detail.skuGroups || [];
      detail.skuOptions = detail.skuOptions || [];
    }

    var platKey = normalizePlatformKey(detail.platform || detail.url || senderTab.url);
    recordPlatformSuccess(platKey);
    setCachedDetail(detail.url || senderTab.url, detail);

    var origin = serverOriginCache || DEFAULT_SERVER_ORIGIN;
    var resp;
    try {
      resp = await fetch(origin + '/api/passive-sync', {
        method: 'POST',
        headers: authedHeaders(),
        body: JSON.stringify({
          platform: detail.platform,
          url: detail.url || senderTab.url,
          title: detail.title,
          price: detail.price,
          shopName: detail.shopName,
          skuLabel: detail.skuLabel,
          skuGroups: detail.skuGroups,
          skuOptions: detail.skuOptions,
          imageUrl: detail.imageUrl,
          isOfficial: detail.isOfficial,
        }),
      });
    } catch (_fetchErr) {
      return { ok: false, serverOffline: true, detail: detail };
    }

    if (!resp.ok) {
      return { ok: false, serverOffline: resp.status >= 500, status: resp.status, detail: detail };
    }

    var sync = await resp.json().catch(function () { return null; });
    if (sync && sync.matched) {
      broadcastToAppTabs('PASSIVE_SYNC_EVENT', {
        type: 'updated',
        platform: detail.platform,
        title: detail.title,
        price: detail.price,
        groupId: sync.groupId,
        groupName: sync.groupName,
        offerId: sync.offerId,
        oldNetPrice: sync.oldNetPrice,
        newNetPrice: sync.newNetPrice,
        priceDiff: sync.priceDiff,
      });
    }

    return {
      ok: true,
      serverOrigin: origin,
      detail: detail,
      sync: sync,
    };
  } catch (err) {
    return {
      ok: false,
      error: err && err.message ? err.message : String(err),
    };
  }
}

function withTimeout(promise, ms, fallbackValue) {
  return new Promise(function (resolve) {
    var settled = false;
    var timer = setTimeout(function () {
      if (settled) return;
      settled = true;
      resolve(fallbackValue);
    }, ms);
    Promise.resolve(promise)
      .then(function (val) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(val);
      })
      .catch(function () {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(fallbackValue);
      });
  });
}

function isOrderOrLogisticsUrl(urlStr) {
  try {
    var u = new URL(String(urlStr || ''));
    var host = (u.hostname || '').toLowerCase();
    var pathName = (u.pathname || '').toLowerCase();
    if (host === 'order.jd.com' || host === 'details.jd.com') return true;
    if (
      host === 'buyertrade.taobao.com' ||
      host === 'trade.taobao.com' ||
      host === 'trade.tmall.com' ||
      host === 'wuliu.taobao.com' ||
      host === 'logistics.taobao.com'
    ) {
      return true;
    }
    if (
      (host === 'mobile.yangkeduo.com' || host === 'yangkeduo.com') &&
      (/^\/(?:orders|order|transac_wuliu|express)/.test(pathName) ||
        pathName.indexOf('order') !== -1 ||
        pathName.indexOf('wuliu') !== -1)
    ) {
      return true;
    }
    return false;
  } catch (_ignore) {
    return false;
  }
}

async function postPassiveLogisticsPayload(payload) {
  var orders = payload && Array.isArray(payload.orders) ? payload.orders : [];
  if (orders.length === 0) {
    return { ok: true, matchedCount: 0, updatedGroups: [] };
  }
  var origin = serverOriginCache || DEFAULT_SERVER_ORIGIN;
  var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  var timer = controller
    ? setTimeout(function () {
        try {
          controller.abort();
        } catch (_ignore) {}
      }, 4500)
    : null;
  try {
    var resp = await fetch(origin + '/api/passive-logistics-sync', {
      method: 'POST',
      headers: authedHeaders(),
      body: JSON.stringify({
        platform: (payload && payload.platform) || 'other',
        orders: orders,
      }),
      signal: controller ? controller.signal : undefined,
    });
    if (!resp.ok) {
      return { ok: false, status: resp.status, matchedCount: 0, updatedGroups: [] };
    }
    var json = await resp.json().catch(function () { return {}; });
    return Object.assign({ ok: true, matchedCount: 0, updatedGroups: [] }, json);
  } catch (err) {
    return {
      ok: false,
      matchedCount: 0,
      updatedGroups: [],
      error: err && err.message ? err.message : String(err),
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function handlePassiveLogisticsReady(payload, senderTab) {
  await ensureStateLoaded();
  if (!passiveSyncEnabled) {
    return { ok: true, ignored: true, reason: 'disabled', matchedCount: 0 };
  }
  if (!senderTab || !senderTab.id || internalBackgroundTabIds.has(senderTab.id)) {
    return { ok: true, ignored: true, reason: 'internal_tab', matchedCount: 0 };
  }
  try {
    var result = await postPassiveLogisticsPayload(payload);
    if (result.ok && result.matchedCount > 0) {
      broadcastToAppTabs('PASSIVE_SYNC_EVENT', {
        type: 'logistics_updated',
        platform: (payload && payload.platform) || 'other',
        matchedCount: result.matchedCount,
        updatedGroups: result.updatedGroups || [],
      });
    }
    return result;
  } catch (err) {
    return {
      ok: false,
      matchedCount: 0,
      error: err && err.message ? err.message : String(err),
    };
  }
}

function sendExtractOrdersMessageToTab(tabId, timeoutMs) {
  var limit = typeof timeoutMs === 'number' ? timeoutMs : 1800;
  return new Promise(function (resolve) {
    var settled = false;
    var timer = setTimeout(function () {
      if (settled) return;
      settled = true;
      resolve({ ok: false, timedOut: true, error: 'tab sendMessage timeout' });
    }, limit);
    try {
      chrome.tabs.sendMessage(tabId, { type: 'EXTRACT_ORDERS_NOW' }, function (res) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (chrome.runtime.lastError) {
          resolve({ ok: false, noReceiver: true, error: chrome.runtime.lastError.message });
          return;
        }
        resolve(res || { ok: false });
      });
    } catch (err) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ok: false, noReceiver: true, error: err && err.message ? err.message : String(err) });
    }
  });
}

async function extractOrdersFromSingleTab(tab) {
  var res = await sendExtractOrdersMessageToTab(tab.id, 1800);
  if (res && res.ok && res.payload && Array.isArray(res.payload.orders)) {
    return { ok: true, payload: res.payload };
  }

  if (chrome.scripting && chrome.scripting.executeScript) {
    await withTimeout(
      chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['orderSync.js'],
      }),
      2500,
      null
    );
    var execRes = await withTimeout(
      chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: function () {
          return globalThis.__priceLedgerOrderSyncTestHooks
            ? globalThis.__priceLedgerOrderSyncTestHooks.collectOrders()
            : null;
        },
      }),
      2000,
      null
    );
    var directPayload =
      Array.isArray(execRes) && execRes[0] && execRes[0].result ? execRes[0].result : null;
    if (directPayload && Array.isArray(directPayload.orders)) {
      return { ok: true, payload: directPayload };
    }
  }

  return { ok: false, payload: null };
}

async function handleSyncOpenOrderTabs() {
  await ensureStateLoaded();
  if (!chrome.tabs || !chrome.tabs.query) {
    return {
      ok: false,
      openOrderTabCount: 0,
      sleepingTabCount: 0,
      scannedTabs: 0,
      matchedCount: 0,
      updatedGroups: [],
      error: '缺少 tabs 权限',
    };
  }

  var allTabs = await withTimeout(chrome.tabs.query({}), 2000, []);
  var matchedTabs = (allTabs || []).filter(function (t) {
    return (
      t &&
      t.id &&
      !internalBackgroundTabIds.has(t.id) &&
      isOrderOrLogisticsUrl(t.url || '')
    );
  });

  var activeTabs = matchedTabs.filter(function (t) {
    return !t.discarded;
  });
  var sleepingTabs = matchedTabs.filter(function (t) {
    return Boolean(t.discarded);
  });

  var extractedList = await Promise.all(
    activeTabs.map(function (tab) {
      return extractOrdersFromSingleTab(tab);
    })
  );

  var scannedTabs = 0;
  var payloadsToSync = [];
  for (var i = 0; i < extractedList.length; i++) {
    var item = extractedList[i];
    if (!item || !item.ok || !item.payload) continue;
    scannedTabs++;
    if (item.payload.orders && item.payload.orders.length > 0) {
      payloadsToSync.push(item.payload);
    }
  }

  var syncResults = await Promise.all(
    payloadsToSync.map(function (p) {
      return withTimeout(postPassiveLogisticsPayload(p), 4500, {
        ok: false,
        matchedCount: 0,
        updatedGroups: [],
      });
    })
  );

  var mergedByGroup = {};
  for (var r = 0; r < syncResults.length; r++) {
    var syncRes = syncResults[r];
    if (syncRes && syncRes.ok && Array.isArray(syncRes.updatedGroups)) {
      for (var j = 0; j < syncRes.updatedGroups.length; j++) {
        var g = syncRes.updatedGroups[j];
        if (g && g.groupId) {
          mergedByGroup[g.groupId] = g;
        }
      }
    }
  }

  var updatedGroups = Object.keys(mergedByGroup).map(function (gid) {
    return mergedByGroup[gid];
  });
  var totalMatched = updatedGroups.length;

  if (totalMatched > 0) {
    broadcastToAppTabs('PASSIVE_SYNC_EVENT', {
      type: 'logistics_updated',
      platform: 'other',
      matchedCount: totalMatched,
      updatedGroups: updatedGroups,
    });
  }

  return {
    ok: true,
    openOrderTabCount: matchedTabs.length,
    sleepingTabCount: sleepingTabs.length,
    scannedTabs: scannedTabs,
    matchedCount: totalMatched,
    updatedGroups: updatedGroups,
  };
}

function parseSearchUrlInfo(urlStr) {
  try {
    var u = new URL(String(urlStr || ''));
    var host = (u.hostname || '').toLowerCase();
    var pathName = (u.pathname || '').toLowerCase();
    if (
      (host.indexOf('yangkeduo.com') !== -1 || host.indexOf('pinduoduo.com') !== -1) &&
      pathName.indexOf('search_result') !== -1
    ) {
      return {
        platform: 'pdd',
        keyword: (
          u.searchParams.get('search_key') ||
          u.searchParams.get('keyword') ||
          u.searchParams.get('q') ||
          u.searchParams.get('key') ||
          ''
        ).trim(),
      };
    }
    if (host.indexOf('search.jd.com') !== -1) {
      return {
        platform: 'jd',
        keyword: (u.searchParams.get('keyword') || u.searchParams.get('q') || '').trim(),
      };
    }
    if (host.indexOf('s.taobao.com') !== -1) {
      return {
        platform: 'taobao',
        keyword: (u.searchParams.get('q') || u.searchParams.get('keyword') || '').trim(),
      };
    }
    return null;
  } catch (_ignoreParseErr) {
    return null;
  }
}

async function handlePassiveSearchReady(payload, senderTab) {
  await ensureStateLoaded();
  if (!senderTab || !senderTab.id || internalBackgroundTabIds.has(senderTab.id)) {
    return { ok: true, ignored: true, reason: 'internal_tab' };
  }
  var fromApp = openedForegroundSearchTabIds.has(senderTab.id);
  if (!passiveSyncEnabled && !fromApp) {
    return { ok: true, ignored: true, reason: 'disabled' };
  }

  var origin = serverOriginCache || DEFAULT_SERVER_ORIGIN;
  var info = parseSearchUrlInfo(senderTab.url || (payload && payload.url) || '');
  var platform = (info && info.platform) || (payload && payload.platform) || '';
  var keyword = ((payload && payload.keyword) || (info && info.keyword) || '').trim();

  if ((platform !== 'jd' && platform !== 'taobao' && platform !== 'pdd') || !keyword) {
    return { ok: false, ignored: true, fromApp: fromApp, serverOrigin: origin };
  }

  try {
    var execOpts = {
      target: { tabId: senderTab.id },
      func: priceLedgerExtractSearch,
      args: [platform, { noScroll: true }],
    };
    if (platform === 'pdd') {
      execOpts.world = 'MAIN';
    }
    var execRes = await chrome.scripting.executeScript(execOpts);
    var res = execRes && execRes[0] && execRes[0].result ? execRes[0].result : null;

    if (res && res.status === 'ok' && Array.isArray(res.items) && res.items.length > 0) {
      recordPlatformSuccess(platform);
      var resultObj = {
        platform: platform,
        status: 'ok',
        searchUrl: senderTab.url || (payload && payload.url) || buildSearchUrl(platform, keyword),
        items: res.items,
        fromForegroundSync: true,
      };
      setCachedSearch(platform, keyword, resultObj);
      broadcastToAppTabs('SEARCH_RESULT_SYNCED', {
        keyword: keyword,
        platform: platform,
        result: resultObj,
      });
      return {
        ok: true,
        synced: true,
        count: res.items.length,
        keyword: keyword,
        platform: platform,
        fromApp: fromApp,
        serverOrigin: origin,
      };
    }

    return {
      ok: false,
      synced: false,
      count: 0,
      status: res ? res.status : 'empty',
      fromApp: fromApp,
      keyword: keyword,
      platform: platform,
      serverOrigin: origin,
    };
  } catch (err) {
    return {
      ok: false,
      synced: false,
      count: 0,
      fromApp: fromApp,
      keyword: keyword,
      platform: platform,
      serverOrigin: origin,
      error: err && err.message ? err.message : String(err),
    };
  }
}

async function handlePassiveSyncAction(payload) {
  await ensureStateLoaded();
  var origin = serverOriginCache || DEFAULT_SERVER_ORIGIN;
  try {
    var body = Object.assign({}, payload || {});
    var resp = await fetch(origin + '/api/passive-sync', {
      method: 'POST',
      headers: authedHeaders(),
      body: JSON.stringify(body),
    });
    var json = await resp.json().catch(function () { return {}; });
    if (!resp.ok || !json || !json.matched) {
      return { ok: false, error: (json && json.error) || '同步操作失败' };
    }

    var platKey = normalizePlatformKey(body.platform || body.url);
    recordPlatformSuccess(platKey);
    broadcastToAppTabs('PASSIVE_SYNC_EVENT', {
      type: json.action || 'updated',
      platform: body.platform,
      title: body.title,
      price: json.newNetPrice != null ? json.newNetPrice : (body.listPrice || body.price),
      skuLabel: json.skuLabel || body.skuLabel || '',
      groupId: json.groupId || '',
      groupName: json.groupName || '',
      offerId: json.offerId || '',
      oldNetPrice: json.oldNetPrice,
      newNetPrice: json.newNetPrice,
      priceDiff: json.priceDiff || 0,
    });

    return {
      ok: true,
      serverOrigin: origin,
      sync: json,
    };
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err) };
  }
}

async function handlePassiveIngest(payload) {
  await ensureStateLoaded();
  var origin = serverOriginCache || DEFAULT_SERVER_ORIGIN;
  try {
    var body = Object.assign({}, payload || {}, { source: 'passive' });
    var resp = await fetch(origin + '/api/ingest', {
      method: 'POST',
      headers: authedHeaders(),
      body: JSON.stringify(body),
    });
    var json = await resp.json().catch(function () { return {}; });
    if (!resp.ok) {
      return { ok: false, error: json.error || '加入今日买失败' };
    }

    var platKey = normalizePlatformKey(body.platform || body.url);
    recordPlatformSuccess(platKey);
    broadcastToAppTabs('PASSIVE_SYNC_EVENT', {
      type: json.action || 'created',
      platform: body.platform,
      title: body.title,
      price: body.listPrice || body.price,
      groupId: json.group ? json.group.id : '',
      groupName: json.group ? json.group.name : '',
      offerId: json.offer ? json.offer.id : '',
      priceDiff: 0,
    });

    return {
      ok: true,
      serverOrigin: origin,
      action: json.action,
      group: json.group,
      offer: json.offer,
    };
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err) };
  }
}

chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
  if (!msg || !msg.type) return false;

  if (msg.type === 'PING') {
    if (!isTrustedSender(sender, 'PING')) {
      sendResponse({ ok: false, error: '拒绝来自非授信页面的请求' });
      return false;
    }
    sendResponse({ ok: true, version: EXT_VERSION });
    return false;
  }

  // MV3 Service Worker 休眠冷启动后 pairedOriginCache 等尚未加载，必须先 ensureStateLoaded() 再校验发送方
  ensureStateLoaded()
    .then(async function () {
      if (!isTrustedSender(sender, msg.type)) {
        sendResponse({ ok: false, error: '拒绝来自非授信页面的请求' });
        return;
      }

      if (msg.type === 'SET_AUTH_TOKEN') {
        var rawUrl = senderUrl(sender);
        var isExtPopup = !rawUrl || rawUrl.indexOf('chrome-extension://') === 0;
        var pageOrigin = originOf(rawUrl);
        if (!isExtPopup && !isAppOriginUrl(pageOrigin)) {
          sendResponse({ ok: false, error: '仅允许本地回环主界面完成扩展授权' });
          return;
        }
        var incomingToken = String((msg.payload && msg.payload.token) || '').trim();
        if (!incomingToken || incomingToken.length < 32) {
          sendResponse({ ok: false, error: '授权凭证无效' });
          return;
        }
        var incomingOrigin = String((msg.payload && msg.payload.origin) || '')
          .trim()
          .replace(/\/+$/, '');
        if (!isAppOriginUrl(incomingOrigin)) {
          sendResponse({ ok: false, error: '服务地址必须是本地回环地址' });
          return;
        }
        var normalizedIncomingOrigin = normalizeServerOrigin(incomingOrigin);

        if (
          !isExtPopup &&
          pairedOriginCache &&
          pageOrigin !== pairedOriginCache &&
          authTokenCache &&
          incomingToken !== authTokenCache
        ) {
          var oldStillAlive = false;
          try {
            var probeCtl = new AbortController();
            var probeTimer = setTimeout(function () {
              probeCtl.abort();
            }, 2000);
            var oldRes = await fetch(serverOriginCache + '/api/settings', {
              method: 'GET',
              headers: { 'X-PL-Token': authTokenCache },
              signal: probeCtl.signal,
            }).finally(function () {
              clearTimeout(probeTimer);
            });
            if (oldRes && oldRes.ok) oldStillAlive = true;
          } catch (_e) {}
          if (oldStillAlive) {
            sendResponse({
              ok: false,
              error: '扩展已绑定其他本地页面，如需切换请在扩展弹窗中重置授权',
            });
            return;
          }
        }

        try {
          var verifyCtl = new AbortController();
          var verifyTimer = setTimeout(function () {
            verifyCtl.abort();
          }, 3000);
          var verifyRes = await fetch(normalizedIncomingOrigin + '/api/settings', {
            method: 'GET',
            headers: { 'X-PL-Token': incomingToken },
            signal: verifyCtl.signal,
          }).finally(function () {
            clearTimeout(verifyTimer);
          });
          if (!verifyRes || !verifyRes.ok) {
            sendResponse({ ok: false, error: '授权凭证校验失败' });
            return;
          }
        } catch (_err) {
          sendResponse({ ok: false, error: '无法连接本地服务校验授权凭证' });
          return;
        }

        authTokenCache = incomingToken;
        serverOriginCache = normalizedIncomingOrigin;
        if (pageOrigin && isAppOriginUrl(pageOrigin)) {
          pairedOriginCache = pageOrigin;
        }
        var pairObj = {};
        pairObj[AUTH_TOKEN_KEY] = incomingToken;
        pairObj[SERVER_ORIGIN_KEY] = serverOriginCache;
        pairObj[PAIRED_ORIGIN_KEY] = pairedOriginCache;
        chrome.storage.local.set(pairObj);
        sendResponse({
          ok: true,
          origin: serverOriginCache,
          pairedOrigin: pairedOriginCache,
        });
        return;
      }

      if (msg.type === 'GET_PLATFORM_STATUS') {
        sendResponse({
          ok: true,
          platforms: getEffectiveHealthSnapshot(),
          passiveSyncEnabled: passiveSyncEnabled,
          cacheStats: getCacheStats(),
        });
        return;
      }

      if (msg.type === 'RESET_PLATFORM_STATUS') {
        var targetPlat = (msg.payload && msg.payload.platform) || 'all';
        resetPlatformHealth(targetPlat);
        sendResponse({
          ok: true,
          platforms: getEffectiveHealthSnapshot(),
          passiveSyncEnabled: passiveSyncEnabled,
          cacheStats: getCacheStats(),
        });
        return;
      }

      if (msg.type === 'SET_PASSIVE_SYNC') {
        var nextEnabled = Boolean(msg.payload && msg.payload.enabled);
        passiveSyncEnabled = nextEnabled;
        var passiveObj = {};
        passiveObj[PASSIVE_ENABLED_KEY] = nextEnabled;
        chrome.storage.local.set(passiveObj);
        broadcastPlatformStatus();
        sendResponse({
          ok: true,
          platforms: getEffectiveHealthSnapshot(),
          passiveSyncEnabled: passiveSyncEnabled,
          cacheStats: getCacheStats(),
        });
        return;
      }

      if (msg.type === 'CLEAR_EXT_CACHE') {
        extCache = { search: {}, detail: {}, sku: {} };
        var cacheObj = {};
        cacheObj[CACHE_STORAGE_KEY] = extCache;
        chrome.storage.local.set(cacheObj);
        broadcastPlatformStatus();
        sendResponse({
          ok: true,
          platforms: getEffectiveHealthSnapshot(),
          passiveSyncEnabled: passiveSyncEnabled,
          cacheStats: getCacheStats(),
        });
        return;
      }

      if (msg.type === 'OPEN_FOREGROUND_TAB') {
        var openUrl = msg.payload && msg.payload.url ? String(msg.payload.url) : '';
        if (!openUrl) {
          sendResponse({ ok: false, error: '缺少目标网址' });
          return;
        }
        if (
          !isCommerceUrl(openUrl) &&
          !isPairedOrigin(openUrl) &&
          originOf(openUrl) !== originOf(serverOriginCache)
        ) {
          sendResponse({ ok: false, error: '目标网址不在允许范围内' });
          return;
        }
        var tab = await chrome.tabs.create({ url: openUrl, active: true });
        if (tab && tab.id) {
          openedForegroundSearchTabIds.add(tab.id);
          persistOpenedForegroundTabs();
        }
        sendResponse({ ok: true, tabId: tab && tab.id ? tab.id : null });
        return;
      }

      if (msg.type === 'FOCUS_APP_TAB') {
        var appOrigin = pairedOriginCache || serverOriginCache || DEFAULT_SERVER_ORIGIN;
        var tabs = await chrome.tabs.query({ url: ['http://localhost/*', 'http://127.0.0.1/*'] });
        var targetTab = null;
        if (tabs && tabs.length > 0) {
          for (var ti = 0; ti < tabs.length; ti++) {
            if (tabs[ti] && tabs[ti].id && isTargetAppTabUrl(tabs[ti].url)) {
              targetTab = tabs[ti];
              break;
            }
          }
        }
        if (targetTab && targetTab.id) {
          await chrome.tabs.update(targetTab.id, { active: true });
          if (targetTab.windowId && chrome.windows && chrome.windows.update) {
            await chrome.windows.update(targetTab.windowId, { focused: true }).catch(function () {});
          }
        } else {
          await chrome.tabs.create({ url: appOrigin, active: true });
        }
        sendResponse({ ok: true });
        return;
      }

      if (msg.type === 'PASSIVE_SEARCH_READY') {
        sendResponse(
          await handlePassiveSearchReady(msg.payload || {}, sender && sender.tab ? sender.tab : null)
        );
        return;
      }

      if (msg.type === 'PASSIVE_PAGE_READY') {
        sendResponse(
          await handlePassivePageReady(sender && sender.tab ? sender.tab : null)
        );
        return;
      }

      if (msg.type === 'PASSIVE_INGEST') {
        sendResponse(await handlePassiveIngest(msg.payload || {}));
        return;
      }

      if (msg.type === 'PASSIVE_SYNC_ACTION') {
        sendResponse(await handlePassiveSyncAction(msg.payload || {}));
        return;
      }

      if (msg.type === 'PASSIVE_LOGISTICS_READY') {
        sendResponse(
          await handlePassiveLogisticsReady(msg.payload || {}, sender && sender.tab ? sender.tab : null)
        );
        return;
      }

      if (msg.type === 'SYNC_OPEN_ORDER_TABS') {
        sendResponse(await handleSyncOpenOrderTabs());
        return;
      }

      if (msg.type === 'SEARCH_PLATFORMS') {
        var keyword = (msg.payload && msg.payload.keyword) || '';
        var platforms = (msg.payload && msg.payload.platforms) || ['jd', 'taobao', 'pdd'];
        var forceSearch = Boolean(msg.payload && msg.payload.force);
        var results = await Promise.all(
          platforms.map(function (p) {
            return searchSinglePlatform(p, keyword, forceSearch);
          })
        );
        sendResponse({ ok: true, results: results });
        return;
      }

      if (msg.type === 'FETCH_DETAIL') {
        var targetUrl = (msg.payload && msg.payload.url) || '';
        var forceDetail = Boolean(msg.payload && msg.payload.force);
        sendResponse(await fetchDetailInBackground(targetUrl, forceDetail));
        return;
      }

      if (msg.type === 'FETCH_SKUS') {
        var skuTargetUrl = (msg.payload && msg.payload.url) || '';
        var forceSkus = Boolean(msg.payload && msg.payload.force);
        var skuSource = (msg.payload && msg.payload.source) || 'manual';
        sendResponse(await fetchSkusInBackground(skuTargetUrl, forceSkus, skuSource));
        return;
      }

      if (msg.type === 'SELECT_SKU') {
        var p = msg.payload || {};
        sendResponse(
          await selectSkuInBackground(p.url || '', p.platform || '', p.label || '', p.skuId || '', p.selections)
        );
        return;
      }

      sendResponse({ ok: false, error: '未知消息类型' });
    })
    .catch(function (err) {
      if (msg.type === 'SYNC_OPEN_ORDER_TABS') {
        sendResponse({
          ok: false,
          openOrderTabCount: 0,
          sleepingTabCount: 0,
          scannedTabs: 0,
          matchedCount: 0,
          updatedGroups: [],
          error: err && err.message ? err.message : String(err),
        });
      } else if (msg.type === 'FETCH_SKUS') {
        sendResponse({
          ok: false,
          error: err && err.message ? err.message : String(err),
          groups: [],
          options: [],
        });
      } else {
        sendResponse({ ok: false, error: err && err.message ? err.message : String(err) });
      }
    });

  return true;
});

chrome.storage.onChanged.addListener(function (changes, areaName) {
  if (areaName !== 'local') return;
  if (changes[SERVER_ORIGIN_KEY] && changes[SERVER_ORIGIN_KEY].newValue) {
    serverOriginCache = normalizeServerOrigin(changes[SERVER_ORIGIN_KEY].newValue);
  }
  if (changes[AUTH_TOKEN_KEY]) {
    authTokenCache = String(changes[AUTH_TOKEN_KEY].newValue || '').trim();
  }
  if (changes[PAIRED_ORIGIN_KEY]) {
    pairedOriginCache = String(changes[PAIRED_ORIGIN_KEY].newValue || '').trim();
  }
});

chrome.runtime.onInstalled.addListener(function () {
  if (!chrome.tabs || !chrome.scripting) return;
  chrome.tabs.query(
    { url: ['http://localhost/*', 'http://127.0.0.1/*'] },
    function (tabs) {
      if (!tabs) return;
      for (var i = 0; i < tabs.length; i++) {
        if (tabs[i] && tabs[i].id) {
          chrome.scripting
            .executeScript({
              target: { tabId: tabs[i].id },
              files: ['bridge.js'],
            })
            .catch(function () {});
        }
      }
    }
  );
});
