/* global chrome */
// Content script injected into JD / Taobao / Tmall / PDD order and logistics pages.
// Passively extracts visible order & logistics status without extra requests.

(function () {
  if (typeof window !== 'undefined') {
    if (window.__priceLedgerOrderSyncLoaded) return;
    window.__priceLedgerOrderSyncLoaded = true;
  }

  var TOAST_ID = 'price-ledger-logistics-toast';
  var lastSignature = '';
  var toastTimer = null;
  var mutationTimer = null;
  var lastTriggerAt = 0;

  function showSyncToast(res) {
    var count = res && res.matchedCount ? res.matchedCount : 0;
    if (!count || count <= 0) return;
    if (typeof document === 'undefined') return;
    var el = document.getElementById(TOAST_ID);
    if (!el) {
      el = document.createElement('div');
      el.id = TOAST_ID;
      el.style.cssText =
        'position:fixed;right:18px;bottom:20px;z-index:2147483641;background:#14221C;color:#fff;padding:8px 13px;border-radius:8px;font-size:12.5px;font-family:"PingFang SC","Microsoft YaHei",system-ui,sans-serif;box-shadow:0 6px 18px rgba(0,0,0,0.2);';
      (document.body || document.documentElement).appendChild(el);
    }

    var text = '今日买：已同步 ' + count + ' 条订单物流进度';
    var updated = res && Array.isArray(res.updatedGroups) ? res.updatedGroups : [];
    for (var i = 0; i < updated.length; i++) {
      var u = updated[i];
      if (u && u.trackingNo) {
        var carrierPart = u.carrierName ? u.carrierName + ' ' : '';
        text =
          '今日买：已自动同步「' +
          (u.groupName || '已购商品') +
          '」快递单号（' +
          carrierPart +
          u.trackingNo +
          '）';
        break;
      }
    }
    el.textContent = text;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      if (el && el.parentNode) el.parentNode.removeChild(el);
    }, 3800);
  }

  function detectPlatform(hostOverride) {
    var host = String(
      hostOverride || (typeof location !== 'undefined' && location.hostname) || ''
    ).toLowerCase();
    if (host.indexOf('jd.com') !== -1 || host.indexOf('jd.hk') !== -1) return 'jd';
    if (host.indexOf('tmall') !== -1) return 'tmall';
    if (host.indexOf('taobao') !== -1) return 'taobao';
    if (host.indexOf('yangkeduo') !== -1 || host.indexOf('pinduoduo') !== -1) return 'pdd';
    return 'other';
  }

  function isDetailPageUrl(href) {
    var s = String(href || '').toLowerCase();
    return /wuliu\.taobao\.com|logistics\.taobao\.com|trade_item_detail|trade_snap|details\.jd\.com|transac_wuliu|order_detail|order\.html|express/.test(
      s
    );
  }

  function extractTrackingNo(text, orderId) {
    var s = String(text || '');
    var cleanOrderId = String(orderId || '').trim();
    var prefixed = s.match(
      /\b(?:SF\d{12,15}|JD[A-Z0-9]{10,16}|YT\d{12,15}|JT\d{12,15}|DPK\d{10,15}|CN[A-Z0-9]{8,14}|E[A-Z]\d{9}[A-Z]{2})\b/i
    );
    if (prefixed) {
      var cand1 = prefixed[0].toUpperCase();
      if (!cleanOrderId || cand1 !== cleanOrderId) {
        return cand1;
      }
    }
    var labeledRe = /(?:运单号码|运单号|快递单号|物流单号|快递编号|单号)[：:\s]*([A-Za-z0-9]{10,22})/g;
    var match;
    while ((match = labeledRe.exec(s)) !== null) {
      var cand2 = match[1].toUpperCase();
      if (cleanOrderId && cand2 === cleanOrderId) continue;
      if (/^20\d{14,}$/.test(cand2)) continue;
      return cand2;
    }
    return '';
  }

  function extractCarrierName(text) {
    var s = String(text || '');
    var m = s.match(
      /(顺丰速运|顺丰|京东物流|京东快递|中通快递|中通|圆通速递|圆通|韵达快递|韵达|申通快递|申通|极兔速递|极兔|EMS邮政|中国邮政|邮政快递包裹|EMS|德邦快递|德邦|菜鸟速递|丹鸟|安能物流|跨越速运)/
    );
    if (m) return m[1];
    var labeled = s.match(/(?:物流公司|快递公司|承运商)[：:\s]*([\u4e00-\u9fa5A-Za-z]{2,12})/);
    return labeled ? labeled[1].trim() : '';
  }

  function extractStatusSnippet(text) {
    var s = String(text || '').replace(/\s+/g, ' ').trim();
    var m = s.match(
      /(已签收|签收成功|代收点已取件|已存入快递柜|本人已签收|交易成功|交易完成|已完成|派送中|正在派件|即将送达|准备派送|运输中|正在运往|已发货|已揽收|等待商家发货|待发货|买家已付款|异常|滞留)/
    );
    return m ? m[1] : '';
  }

  function extractTracesFromText(text) {
    var lines = String(text || '')
      .split(/[\r\n]+/)
      .map(function (line) {
        return line.replace(/\s+/g, ' ').trim();
      })
      .filter(function (line) {
        return line.length > 0;
      });

    var traces = [];
    var seen = {};
    var fullTimeRe = /^((?:20\d{2}[-\/.])?\d{1,2}[-\/.]\d{1,2}\s+\d{1,2}:\d{2}(?::\d{2})?)(?:\s+(.*))?$/;
    var metaTimeOnlyRe = /^(?:下单|付款|成交|创建|发货|确认收货|支付)时间/;

    function pushTrace(timeStr, ctxStr) {
      var t = String(timeStr || '').trim();
      var c = String(ctxStr || '').replace(/\s+/g, ' ').trim();
      if (!t || !c || c.length < 4) return;
      if (metaTimeOnlyRe.test(c) && !/(揽收|派送|签收|发出|到达|离开|转运|分拨|驿站|快递柜)/.test(c)) {
        return;
      }
      var key = t + '|' + c.slice(0, 60);
      if (seen[key]) return;
      seen[key] = true;
      traces.push({
        time: t,
        context: c.slice(0, 300),
      });
    }

    for (var i = 0; i < lines.length && traces.length < 30; i++) {
      var line = lines[i];
      var m = line.match(fullTimeRe);
      if (!m) continue;
      var timePart = m[1];
      var rest = (m[2] || '').trim();
      if (rest && rest.length >= 4) {
        pushTrace(timePart, rest);
        continue;
      }
      // Timestamp on its own line: inspect next 1-2 lines for description
      var combined = '';
      for (var step = 1; step <= 2 && i + step < lines.length; step++) {
        var nextLine = lines[i + step];
        if (fullTimeRe.test(nextLine)) break;
        if (/^(复制|展开|收起|物流详情|运单号|投诉|联系客服)$/.test(nextLine)) continue;
        combined = combined ? combined + ' ' + nextLine : nextLine;
        if (combined.length >= 16) break;
      }
      if (combined) {
        pushTrace(timePart, combined);
      }
    }

    return traces;
  }

  function extractOrderIdFromLocationAndText(text) {
    var m = String(text || '').match(/(?:订单编号|订单号)[：:\s]*(\d{8,}|[0-9]{6}-[0-9]{12,})/);
    if (m) return m[1];
    try {
      var href = (typeof location !== 'undefined' && location.href) || '';
      if (href) {
        var u = new URL(href);
        var keys = ['tradeId', 'bizOrderId', 'orderId', 'orderid', 'order_sn', 'id'];
        for (var i = 0; i < keys.length; i++) {
          var v = (u.searchParams.get(keys[i]) || '').trim();
          if (/^(?:\d{8,}|\d{6}-\d{12,})$/.test(v)) return v;
        }
      }
    } catch (_ignore) {}
    return '';
  }

  function collectProductItemUrls(rootEl) {
    var urls = [];
    var seen = {};
    if (!rootEl || !rootEl.querySelectorAll) return urls;
    var anchors = rootEl.querySelectorAll(
      'a[href*="item.taobao.com"], a[href*="detail.tmall.com"], a[href*="item.jd."], a[href*="goods.html"]'
    );
    for (var i = 0; i < anchors.length && urls.length < 8; i++) {
      var href = anchors[i].href || (anchors[i].getAttribute && anchors[i].getAttribute('href')) || '';
      if (!href) continue;
      if (href.indexOf('//') === 0) href = 'https:' + href;
      if (href.indexOf('http') !== 0) continue;
      if (!seen[href]) {
        seen[href] = true;
        urls.push(href);
      }
    }
    return urls;
  }

  function findTaobaoOrderContainers() {
    // 淘宝新版订单页用 trade-container 作为每笔订单的卡片容器；
    // 同时保留旧版类名与通用订单卡片兜底。
    var nodes = Array.from(
      document.querySelectorAll(
        '[class*="trade-container"], [class*="trade-bought-list-order-container"], [class*="trade-order-main"], [class*="order-item"], [class*="OrderCard"], [class*="logistics"]'
      )
    );
    // 过滤出真正含订单号或物流状态的卡片，避免命中无关布局容器
    var filtered = nodes.filter(function (el) {
      var txt = el.innerText || '';
      return /(?:订单号|订单编号)[：:\s]*\d{8,}/.test(txt) || /查看物流|已发货|已签收|交易成功|等待卖家发货|待收货/.test(txt);
    });
    if (filtered.length > 0) return filtered;
    if (nodes.length > 0) return nodes;

    // Fallback for newer Taobao bought-items SPA without legacy class names:
    // Locate product anchors and walk up 2..7 ancestors to find the enclosing order card.
    var productAnchors = Array.from(
      document.querySelectorAll('a[href*="item.taobao.com"], a[href*="detail.tmall.com"]')
    );
    var result = [];
    var seenEl = [];
    for (var i = 0; i < productAnchors.length && result.length < 30; i++) {
      var cur = productAnchors[i].parentElement;
      for (var depth = 0; depth < 7 && cur && cur !== document.body; depth++) {
        var text = (cur.innerText || '').trim();
        if (
          text.length >= 25 &&
          text.length <= 2400 &&
          (/(?:订单号|订单编号)[：:\s]*\d{8,}/.test(text) ||
            /查看物流|已发货|已签收|交易成功|等待卖家发货/.test(text))
        ) {
          if (seenEl.indexOf(cur) === -1) {
            seenEl.push(cur);
            result.push(cur);
          }
          break;
        }
        cur = cur.parentElement;
      }
    }
    return result;
  }

  function findActiveLogisticsPopoverInfo() {
    if (typeof document === 'undefined' || !document.querySelectorAll) return null;
    var popovers = document.querySelectorAll(
      '.rc-tooltip, [class*="logistics-popup"], [class*="express-popup"], [class*="wuliu-popup"], [class*="LogisticModal"], [role="tooltip"]'
    );
    for (var i = 0; i < popovers.length; i++) {
      var pop = popovers[i];
      var txt = (pop.innerText || '').trim();
      if (!txt || txt.length < 10) continue;
      if (
        typeof pop.offsetParent === 'undefined' ||
        pop.offsetParent !== null ||
        (pop.getBoundingClientRect && pop.getBoundingClientRect().height > 0)
      ) {
        var trackingNo = extractTrackingNo(txt);
        var traces = extractTracesFromText(txt);
        if (trackingNo || traces.length > 0) {
          return {
            trackingNo: trackingNo,
            carrierName: extractCarrierName(txt),
            statusText: extractStatusSnippet(txt),
            traces: traces,
            latestTrace: traces[0] ? traces[0].context : txt.replace(/\s+/g, ' ').slice(0, 240),
            latestTraceAt: traces[0] ? traces[0].time : '',
          };
        }
      }
    }
    return null;
  }

  function extractDetailPageOrder(platform) {
    if (typeof document === 'undefined') return null;
    var bodyEl = document.body || document.documentElement;
    if (!bodyEl) return null;
    var rawText = String(bodyEl.innerText || '');
    var compactText = rawText.replace(/\s+/g, ' ').trim();
    if (compactText.length < 8) return null;

    var orderId = extractOrderIdFromLocationAndText(rawText);
    var trackingNo = extractTrackingNo(rawText, orderId);
    var carrierName = extractCarrierName(rawText);
    var traces = extractTracesFromText(rawText);
    var statusText = extractStatusSnippet(
      (traces[0] ? traces[0].context + ' ' : '') + compactText
    );
    var itemUrls = collectProductItemUrls(document);

    var titleEl = document.querySelector(
      'a[href*="item.taobao"], a[href*="detail.tmall"], a[href*="item.jd."], a[href*="goods.html"], [class*="goods-name"], [class*="goodsName"], [class*="item-title"], [class*="product-name"]'
    );
    var productTitle = titleEl
      ? String(titleEl.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 180)
      : '';

    if (!trackingNo && traces.length === 0 && !orderId && itemUrls.length === 0) {
      return null;
    }

    var latestTrace =
      traces.length > 0
        ? traces[0].context
        : compactText.slice(0, 240);

    return {
      productTitle: productTitle,
      orderId: orderId,
      trackingNo: trackingNo,
      carrierName: carrierName,
      statusText: statusText,
      latestTrace: latestTrace,
      latestTraceAt: traces[0] ? traces[0].time : '',
      traces: traces,
      itemUrls: itemUrls,
      orderUrl: (typeof location !== 'undefined' && location.href) || '',
      isDetailPage: true,
    };
  }

  function collectOrders() {
    var platform = detectPlatform();
    var orders = [];
    var seen = {};
    var href = (typeof location !== 'undefined' && location.href) || '';

    var pushOrder = function (item) {
      if (!item) return;
      var hasTitle = Boolean(item.productTitle && item.productTitle.length >= 2);
      var hasTracking = Boolean(item.trackingNo && item.trackingNo.length >= 8);
      var hasOrderId = Boolean(item.orderId && item.orderId.length >= 6);
      var hasUrls = Boolean(item.itemUrls && item.itemUrls.length > 0);
      if (!hasTitle && !hasTracking && !hasOrderId && !hasUrls) return;
      var key =
        (item.productTitle || '').slice(0, 24) +
        '|' +
        (item.orderId || item.trackingNo || (item.itemUrls && item.itemUrls[0]) || '');
      if (seen[key]) return;
      seen[key] = true;
      orders.push(item);
    };

    if (isDetailPageUrl(href)) {
      var detailOrder = extractDetailPageOrder(platform);
      if (detailOrder) {
        pushOrder(detailOrder);
        return { platform: platform, orders: orders };
      }
    }

    if (platform === 'jd') {
      var jdNodes = Array.from(
        document.querySelectorAll(
          'tbody[id^="tb-"], .order-tb tbody, [class*="order-item"], [class*="OrderCard"]'
        )
      );
      for (var i = 0; i < jdNodes.length && orders.length < 30; i++) {
        var box = jdNodes[i];
        var rawTxt = box.innerText || '';
        var txt = rawTxt.replace(/\s+/g, ' ').trim();
        if (!txt || txt.length < 10) continue;
        var titleEl = box.querySelector(
          '.p-name a, a[href*="item.jd."], [class*="goods-name"], [class*="title"]'
        );
        var pTitle = titleEl ? (titleEl.textContent || '').replace(/\s+/g, ' ').trim() : '';
        if (!pTitle) continue;
        var oidM = txt.match(/(?:订单编号|订单号)[：:\s]*(\d{8,})/) || (box.id || '').match(/(\d{8,})/);
        var orderId = oidM ? oidM[1] : '';
        var linkEl = box.querySelector('a[href*="details.jd.com"], a[href*="order"]');
        var traces = extractTracesFromText(rawTxt);
        pushOrder({
          productTitle: pTitle.slice(0, 180),
          orderId: orderId,
          trackingNo: extractTrackingNo(rawTxt, orderId),
          carrierName: extractCarrierName(rawTxt),
          statusText: extractStatusSnippet(txt),
          latestTrace: traces[0] ? traces[0].context : txt.slice(0, 240),
          latestTraceAt: traces[0] ? traces[0].time : '',
          traces: traces,
          itemUrls: collectProductItemUrls(box),
          orderUrl: (linkEl && linkEl.href) || href,
          isDetailPage: false,
        });
      }
    } else if (platform === 'taobao' || platform === 'tmall') {
      var tbNodes = findTaobaoOrderContainers();
      for (var j = 0; j < tbNodes.length && orders.length < 30; j++) {
        var tBox = tbNodes[j];
        var tRawTxt = tBox.innerText || '';
        var tTxt = tRawTxt.replace(/\s+/g, ' ').trim();
        if (!tTxt || tTxt.length < 10) continue;
        var tTitleEl = tBox.querySelector(
          'a[href*="item.taobao"], a[href*="detail.tmall"], [class*="title"], [class*="item-name"], [class*="Item--title"], [class*="product"]'
        );
        var tTitle = tTitleEl ? (tTitleEl.textContent || '').replace(/\s+/g, ' ').trim() : '';
        // 新版订单页商品名常是纯文本节点，取订单号之后、店铺/状态之前的一段
        if (!tTitle) {
          var tAfterOid = tTxt.replace(/^.*?(?:订单号|订单编号)[：:\s]*\d{8,}\s*/s, '');
          var tCandidate = tAfterOid
            .replace(/^(?:订单详情|交易成功|等待卖家发货|待收货|已签收|已发货)\s*/, '')
            .split(/\s+(?:1件|1瓶|\d+件|￥|¥|x\d+)/)[0]
            .trim();
          if (tCandidate.length >= 4 && tCandidate.length <= 180) tTitle = tCandidate;
        }
        // 清掉标题里混入的店铺名/「订单详情」/状态文字等前缀噪音
        if (tTitle) {
          tTitle = tTitle
            .replace(/^.*?(?:订单详情|交易快照)\s*/, '')
            .replace(/^(?:卖家已发货|等待卖家发货|待收货|已签收|已发货|交易成功|已完成)\s*/, '')
            .trim();
        }
        var tItemUrls = collectProductItemUrls(tBox);
        if (!tTitle && tItemUrls.length === 0) continue;
        var tOidM = tTxt.match(/(?:订单编号|订单号)[：:\s]*(\d{8,})/);
        var tOrderId = tOidM ? tOidM[1] : '';
        var tDetailLinkEl =
          tBox.querySelector('a[href*="wuliu.taobao"], a[href*="trade_item_detail"]') ||
          tBox.querySelector('a[href*="trade"], a[href*="wuliu"]');
        var tTraces = extractTracesFromText(tRawTxt);
        pushOrder({
          productTitle: tTitle.slice(0, 180),
          orderId: tOrderId,
          trackingNo: extractTrackingNo(tRawTxt, tOrderId),
          carrierName: extractCarrierName(tRawTxt),
          statusText: extractStatusSnippet(tTxt),
          latestTrace: tTraces[0] ? tTraces[0].context : tTxt.slice(0, 240),
          latestTraceAt: tTraces[0] ? tTraces[0].time : '',
          traces: tTraces,
          itemUrls: tItemUrls,
          orderUrl: (tDetailLinkEl && tDetailLinkEl.href) || href,
          isDetailPage: false,
        });
      }
    } else if (platform === 'pdd') {
      var pddNodes = Array.from(
        document.querySelectorAll(
          '[class*="order-item"], [class*="order-card"], [class*="OrderItem"], [class*="logistics"]'
        )
      );
      for (var k = 0; k < pddNodes.length && orders.length < 30; k++) {
        var pBox = pddNodes[k];
        var pRawTxt = pBox.innerText || '';
        var pTxt = pRawTxt.replace(/\s+/g, ' ').trim();
        if (!pTxt || pTxt.length < 10) continue;
        var pTitleEl = pBox.querySelector(
          '[class*="goods-name"], [class*="goodsName"], [class*="title"]'
        );
        var pTitle2 = pTitleEl
          ? (pTitleEl.textContent || '').replace(/\s+/g, ' ').trim()
          : pTxt.split(/[¥￥]/)[0].trim().slice(0, 80);
        if (!pTitle2 || pTitle2.length < 4) continue;
        var pOidM = pTxt.match(/(\d{6}-\d{12,})/);
        var pOrderId = pOidM ? pOidM[1] : '';
        var pTraces = extractTracesFromText(pRawTxt);
        pushOrder({
          productTitle: pTitle2.slice(0, 180),
          orderId: pOrderId,
          trackingNo: extractTrackingNo(pRawTxt, pOrderId),
          carrierName: extractCarrierName(pRawTxt),
          statusText: extractStatusSnippet(pTxt),
          latestTrace: pTraces[0] ? pTraces[0].context : pTxt.slice(0, 240),
          latestTraceAt: pTraces[0] ? pTraces[0].time : '',
          traces: pTraces,
          itemUrls: collectProductItemUrls(pBox),
          orderUrl: href,
          isDetailPage: false,
        });
      }
    }

    // Merge visible floating logistics popover info if any
    var popInfo = findActiveLogisticsPopoverInfo();
    if (popInfo) {
      if (orders.length === 1) {
        if (!orders[0].trackingNo && popInfo.trackingNo) {
          orders[0].trackingNo = popInfo.trackingNo;
        }
        if (!orders[0].carrierName && popInfo.carrierName) {
          orders[0].carrierName = popInfo.carrierName;
        }
        if (popInfo.traces.length > 0 && (!orders[0].traces || orders[0].traces.length === 0)) {
          orders[0].traces = popInfo.traces;
          orders[0].latestTrace = popInfo.latestTrace;
          orders[0].latestTraceAt = popInfo.latestTraceAt;
        }
        if (popInfo.statusText) {
          orders[0].statusText = popInfo.statusText;
        }
      } else if (popInfo.trackingNo) {
        pushOrder({
          productTitle: '',
          orderId: '',
          trackingNo: popInfo.trackingNo,
          carrierName: popInfo.carrierName,
          statusText: popInfo.statusText,
          latestTrace: popInfo.latestTrace,
          latestTraceAt: popInfo.latestTraceAt,
          traces: popInfo.traces,
          itemUrls: [],
          orderUrl: href,
          isDetailPage: true,
        });
      }
    }

    return { platform: platform, orders: orders };
  }

  function triggerSync(forceSend) {
    if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.id) return;
    var payload = collectOrders();
    if (!payload.orders || payload.orders.length === 0) return;

    var sig = JSON.stringify(
      payload.orders.slice(0, 8).map(function (o) {
        return [
          (o.productTitle || '').slice(0, 16),
          o.orderId || '',
          o.trackingNo || '',
          o.statusText || '',
          o.traces ? o.traces.length : 0,
        ];
      })
    );
    if (!forceSend && sig === lastSignature) return;
    lastSignature = sig;
    lastTriggerAt = Date.now();

    try {
      chrome.runtime.sendMessage(
        {
          type: 'PASSIVE_LOGISTICS_READY',
          payload: payload,
        },
        function (res) {
          if (chrome.runtime.lastError) return;
          if (res && res.ok && res.matchedCount > 0) {
            showSyncToast(res);
          }
        }
      );
    } catch (_ignore) {}
  }

  // Expose helper for automated tests in VM / non-extension contexts
  if (typeof globalThis !== 'undefined') {
    globalThis.__priceLedgerOrderSyncTestHooks = {
      detectPlatform: detectPlatform,
      isDetailPageUrl: isDetailPageUrl,
      extractTrackingNo: extractTrackingNo,
      extractCarrierName: extractCarrierName,
      extractTracesFromText: extractTracesFromText,
      extractDetailPageOrder: extractDetailPageOrder,
      collectOrders: collectOrders,
    };
  }

  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener(function (msg, _sender, sendResponse) {
      if (msg && msg.type === 'EXTRACT_ORDERS_NOW') {
        try {
          var payload = collectOrders();
          sendResponse({ ok: true, payload: payload });
        } catch (err) {
          sendResponse({
            ok: false,
            error: err && err.message ? err.message : String(err),
          });
        }
        return false;
      }
      return false;
    });
  }

  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id && typeof document !== 'undefined') {
    setTimeout(triggerSync, 1500);
    setTimeout(triggerSync, 3800);

    if (typeof MutationObserver !== 'undefined') {
      try {
        var obs = new MutationObserver(function () {
          if (mutationTimer) clearTimeout(mutationTimer);
          var sinceLast = Date.now() - lastTriggerAt;
          var delay = sinceLast < 2500 ? 2500 - sinceLast + 200 : 1200;
          mutationTimer = setTimeout(function () {
            triggerSync(false);
          }, delay);
        });
        var observeTarget = document.body || document.documentElement;
        if (observeTarget) {
          obs.observe(observeTarget, {
            childList: true,
            subtree: true,
            characterData: false,
          });
        }
      } catch (_ignore) {}
    }
  }
})();
