// Pure, self-contained DOM extractors injected into JD / Taobao / Tmall / PDD tabs via chrome.scripting.executeScript.
// IMPORTANT: Each exported function MUST be completely self-contained (no calls to outer helpers) because
// chrome.scripting.executeScript({ func }) serializes only the target function itself.

async function priceLedgerExtractSearch(platform, options) {
  try {
    var href = (location.href || '').toLowerCase();
    var items = [];

    function pickBestProductImg(container) {
      if (!container) return '';
      var imgs = Array.from(container.querySelectorAll('img'));
      var bestSrc = '';
      var bestScore = -1;
      for (var idx = 0; idx < imgs.length; idx++) {
        var im = imgs[idx];
        var src = im.getAttribute('data-lazy-img') || im.getAttribute('data-src') || im.getAttribute('src') || '';
        if (!src || src.indexOf('data:image') === 0) continue;
        var lower = src.toLowerCase();
        // Skip small promotional badges / icons / placeholders
        if (/icon|badge|tag|logo|blank|loading|avatar|sprite|\.svg/.test(lower)) continue;
        var w = im.naturalWidth || im.clientWidth || parseInt(im.getAttribute('width') || '0', 10) || 0;
        var h = im.naturalHeight || im.clientHeight || parseInt(im.getAttribute('height') || '0', 10) || 0;
        if ((w > 0 && w < 55) || (h > 0 && h < 55)) continue;
        var score = (w * h) || (lower.indexOf('360buyimg.com') !== -1 || lower.indexOf('alicdn.com') !== -1 || lower.indexOf('pddpic.com') !== -1 ? 10000 : 100);
        if (score > bestScore) {
          bestScore = score;
          bestSrc = src;
        }
      }
      if (bestSrc.indexOf('//') === 0) bestSrc = 'https:' + bestSrc;
      return bestSrc;
    }

    if (platform === 'jd') {
      function resolveJdProductUrl(container, fallbackSku, titleHint) {
        var skuId = fallbackSku && /^\d{6,}$/.test(fallbackSku) ? fallbackSku : '';
        var resolvedUrl = '';
        if (container) {
          var itemA = container.querySelector(
            'a[href*="item.jd.com/"], a[href*="item.jd.hk/"], a[href*="npcitem.jd.hk/"]'
          );
          if (itemA && itemA.href) {
            resolvedUrl = itemA.href;
            var im = resolvedUrl.match(/\/(\d{6,})\.html/);
            if (im) skuId = skuId || im[1];
          }
          if (!skuId) {
            var skuNode = container.querySelector('[data-sku], [data-skuid], [data-pid]');
            if (skuNode) {
              var cand =
                skuNode.getAttribute('data-sku') ||
                skuNode.getAttribute('data-skuid') ||
                skuNode.getAttribute('data-pid') ||
                '';
              if (/^\d{6,}$/.test(cand)) skuId = cand;
            }
          }
          if (!skuId) {
            var allLinks = Array.from(container.querySelectorAll('a[href]'));
            for (var li = 0; li < allLinks.length; li++) {
              var lh = allLinks[li].href || '';
              var pmSku = lh.match(/[?&](?:pid|sku|skuid)=(\d{6,})/i);
              if (pmSku) {
                skuId = pmSku[1];
                break;
              }
            }
          }
        }
        if (resolvedUrl && !/jdcs\.jd\.com|im\.jd\.com|chat\.jd\.com|mall\.jd\.com|cart\.jd\.com/i.test(resolvedUrl)) {
          if (resolvedUrl.indexOf('//') === 0) resolvedUrl = 'https:' + resolvedUrl;
          return { sku: skuId, url: resolvedUrl };
        }
        if (skuId) {
          return { sku: skuId, url: 'https://item.jd.com/' + skuId + '.html' };
        }
        var kwFallback = (titleHint || '').replace(/\s+/g, ' ').trim().slice(0, 36);
        return {
          sku: '',
          url: kwFallback
            ? 'https://search.jd.com/Search?keyword=' + encodeURIComponent(kwFallback) + '&enc=utf-8'
            : location.href,
        };
      }

      var jdCards = Array.from(
        document.querySelectorAll(
          '#J_goodsList .gl-item, .gl-warp .gl-item, [data-sku], [data-skuid], [class*="plugin_goodsCardWrapper"], [class*="_wrapper_"][class*="goods"], [class*="goods_item"]'
        )
      );
      var seenJd = {};
      var seenTitlePrice = {};
      for (var i = 0; i < jdCards.length && items.length < 24; i++) {
        var card = jdCards[i];
        var rawSku = card.getAttribute('data-sku') || card.getAttribute('data-skuid') || '';

        var titleEl = card.querySelector(
          '.p-name em, .p-name a, [class*="goods-name"], [class*="goods_title"], [class*="_text_"], [class*="_title_"], [class*="title"]'
        );
        var title = (titleEl && titleEl.textContent ? titleEl.textContent : '').replace(/\s+/g, ' ').trim();
        var priceTxt = (
          (card.querySelector('.p-price strong i, .p-price i, [class*="price"]') || {}).textContent || ''
        ).trim();
        var cardTxt = (card.innerText || '').replace(/\s+/g, ' ').trim();
        var pm = priceTxt.replace(/,/g, '').match(/(\d+(?:\.\d{1,2})?)/);
        if (!pm) {
          pm = cardTxt.replace(/,/g, '').match(/[¥￥]\s*(\d+(?:\.\d{1,2})?)/);
        }
        var price = pm ? parseFloat(pm[1]) : 0;
        if (!title && cardTxt) {
          title = cardTxt.split(/[¥￥]/)[0].trim().slice(0, 75);
        }
        if (!title || title.length < 3 || price <= 0) continue;

        var jdInfo = resolveJdProductUrl(card, rawSku, title);
        var sku = jdInfo.sku || rawSku || 'jd_' + i;
        var link = jdInfo.url;
        if (seenJd[sku]) continue;

        var dedupTp = title.slice(0, 36) + '|' + price;
        if (seenTitlePrice[dedupTp]) continue;
        seenTitlePrice[dedupTp] = true;
        seenJd[sku] = true;

        var isSelf =
          Boolean(card.querySelector('.p-icons .goods-icons, .u-jd')) ||
          cardTxt.indexOf('自营') !== -1;
        var shopRaw = (
          (card.querySelector('.p-shop a, .J_im_icon a, [class*="shop_name"], [class*="shopName"], [class*="_shop_"], [class*="store"]') || {}).textContent || ''
        ).trim();
        var shopName = shopRaw || (isSelf ? '京东自营' : '京东店铺');
        if (link.indexOf('//') === 0) link = 'https:' + link;

        var img = pickBestProductImg(card.querySelector('.p-img') || card);
        var tags = Array.from(card.querySelectorAll('.p-icons i'))
          .map(function (el) {
            return (el.textContent || '').trim();
          })
          .filter(Boolean);
        if (isSelf && tags.indexOf('自营') === -1) tags.unshift('自营');
        var salesText = ((card.querySelector('.p-commit strong a') || {}).textContent || '').trim();

        items.push({
          id: 'jd_' + sku,
          platform: 'jd',
          title: title,
          price: price,
          shopName: shopName,
          url: link,
          imageUrl: img,
          salesText: salesText,
          tags: tags,
          isOfficial: isSelf || shopName.indexOf('官方旗舰') !== -1,
        });
      }

      if (items.length === 0) {
        var jdLinks = Array.from(
          document.querySelectorAll('a[href*="item.jd.com/"], a[href*="item.jd.hk/"], a[href*="npcitem.jd.hk/"]')
        );
        for (var j = 0; j < jdLinks.length && items.length < 24; j++) {
          var la = jdLinks[j];
          var lHref = la.href || '';
          var lm = lHref.match(/\/(\d+)\.html/);
          if (!lm) continue;
          var lSku = lm[1];
          if (seenJd[lSku]) continue;
          var box = la.closest('li, [class*="item"], [class*="card"], [class*="Card"], div');
          if (!box) continue;
          var boxTxt = (box.innerText || '').replace(/\s+/g, ' ').trim();
          var bpm = boxTxt.replace(/,/g, '').match(/[¥￥]\s*(\d+(?:\.\d{1,2})?)/);
          var bPrice = bpm ? parseFloat(bpm[1]) : 0;
          if (bPrice <= 0) continue;
          var bTitle = (la.getAttribute('title') || la.innerText || boxTxt.split(/[¥￥]/)[0] || '').trim().slice(0, 80);
          if (!bTitle || bTitle.length < 4) continue;
          var bTp = bTitle.slice(0, 36) + '|' + bPrice;
          if (seenTitlePrice[bTp]) continue;
          seenTitlePrice[bTp] = true;
          seenJd[lSku] = true;
          items.push({
            id: 'jd_' + lSku,
            platform: 'jd',
            title: bTitle,
            price: bPrice,
            shopName: boxTxt.indexOf('自营') !== -1 ? '京东自营' : '京东店铺',
            url: 'https://item.jd.com/' + lSku + '.html',
            imageUrl: pickBestProductImg(box),
            salesText: '',
            tags: boxTxt.indexOf('自营') !== -1 ? ['自营'] : [],
            isOfficial: boxTxt.indexOf('自营') !== -1 || boxTxt.indexOf('旗舰') !== -1,
          });
        }
      }

      // Layer 3: Visual card fallback for modern React JD search pages without classic data-sku / href attributes
      if (items.length === 0) {
        var jdImgs = Array.from(document.querySelectorAll('img'));
        for (var ji = 0; ji < jdImgs.length && items.length < 24; ji++) {
          var jim = jdImgs[ji];
          var jSrc = jim.getAttribute('data-lazy-img') || jim.getAttribute('data-src') || jim.getAttribute('src') || '';
          var jLower = jSrc.toLowerCase();
          if (/icon|badge|tag|logo|blank|loading|avatar|sprite|\.svg/.test(jLower)) continue;
          var jRect = jim.getBoundingClientRect ? jim.getBoundingClientRect() : { width: 0, height: 0 };
          var isJdProductPic = jLower.indexOf('360buyimg.com') !== -1;
          if ((jRect.width < 75 || jRect.height < 75) && !isJdProductPic) continue;

          var jCur = jim.parentElement;
          var jCard = null;
          for (var jup = 0; jup < 6 && jCur && jCur !== document.body; jup++) {
            var jTxt = (jCur.innerText || '').replace(/\s+/g, ' ').trim();
            if (jTxt.length >= 10 && jTxt.length <= 360 && /[¥￥]\s*\d+/.test(jTxt)) {
              jCard = jCur;
              break;
            }
            jCur = jCur.parentElement;
          }
          if (!jCard) continue;

          var jcText = (jCard.innerText || '').replace(/\s+/g, ' ').trim();
          var jpm = jcText.replace(/,/g, '').match(/[¥￥]\s*(\d+(?:\.\d{1,2})?)/);
          var jPrice = jpm ? parseFloat(jpm[1]) : 0;
          if (jPrice <= 0) continue;

          var jTitle = jcText.split(/[¥￥]/)[0].replace(/^(?:自营|京东超市|京东国际|新品)\s*/, '').trim().slice(0, 80);
          if (!jTitle || jTitle.length < 4) continue;
          var jTp = jTitle.slice(0, 36) + '|' + jPrice;
          if (seenTitlePrice[jTp]) continue;

          var jSkuAttr = jCard.getAttribute('data-sku') || jCard.getAttribute('data-skuid') || '';
          var jResolved = resolveJdProductUrl(jCard, jSkuAttr, jTitle);
          var jUrl = jResolved.url;
          var jId = jResolved.sku || 'v_' + ji + '_' + jPrice;
          if (seenJd[jId]) continue;

          seenJd[jId] = true;
          seenTitlePrice[jTp] = true;
          if (jSrc.indexOf('//') === 0) jSrc = 'https:' + jSrc;
          var jIsSelf = jcText.indexOf('自营') !== -1;

          items.push({
            id: 'jd_' + jId,
            platform: 'jd',
            title: jTitle,
            price: jPrice,
            shopName: jIsSelf ? '京东自营' : '京东店铺',
            url: jUrl,
            imageUrl: jSrc.indexOf('data:image') === 0 ? '' : jSrc,
            salesText: '',
            tags: jIsSelf ? ['自营'] : [],
            isOfficial: jIsSelf || jcText.indexOf('官方') !== -1 || jcText.indexOf('旗舰') !== -1,
          });
        }
      }
    } else if (platform === 'taobao' || platform === 'tmall') {
      var tbCards = Array.from(
        document.querySelectorAll(
          '[class*="doubleCardWrapper"], [class*="Card--doubleCardWrapper"], [class*="Content--content"] > div > a, .m-itemlist .item, [class*="boneClass_cardWrapper"], [class*="itemWrapper"]'
        )
      );
      var seenTb = {};
      for (var tIdx = 0; tIdx < tbCards.length && items.length < 24; tIdx++) {
        var el = tbCards[tIdx];
        var linkEl = el.tagName === 'A' ? el : el.querySelector('a[href*="item.htm"], a[href*="detail.tmall"]');
        var url = linkEl && linkEl.href ? linkEl.href : '';
        if (!url) continue;
        var idM = url.match(/[?&]id=(\d+)/);
        var key = idM ? idM[1] : url;
        if (seenTb[key]) continue;

        var tEl = el.querySelector('[class*="title--"], [class*="Title--"], .title');
        var t = (tEl && tEl.textContent ? tEl.textContent : '').replace(/\s+/g, ' ').trim();
        var pInt = (el.querySelector('[class*="priceInt--"], .price strong') || {}).textContent || '';
        var pDec = (el.querySelector('[class*="priceFloat--"]') || {}).textContent || '';
        var pVal = parseFloat((pInt + pDec).replace(/[^\d.]/g, '')) || 0;
        if (pVal <= 0) {
          var tTxt = (el.innerText || '').replace(/,/g, '');
          var tpm = tTxt.match(/[¥￥]\s*(\d+(?:\.\d{1,2})?)/);
          if (tpm) pVal = parseFloat(tpm[1]) || 0;
        }
        if (!t || pVal <= 0) continue;

        seenTb[key] = true;
        var sNameRaw = (
          (el.querySelector('[class*="shopNameText--"], [class*="shopName--"], .shopname') || {}).textContent || ''
        ).trim();
        var sName =
          sNameRaw
            .split(/[\r\n]+/)[0]
            .replace(
              /(?:\d\.\d\s*)?(?:88VIP|好评率|回头率|描述(?:相符|不符|高于|低于)?|服务(?:态度)?|物流(?:服务)?|宝贝描述|卖家服务|高于同行|低于同行|持平同行|平均\d+小时|回头客|粉丝数|店铺评分).*$/i,
              ''
            )
            .replace(/\s*\d\.\d\s*分?$/, '')
            .trim()
            .slice(0, 32) || '淘宝/天猫店铺';
        var isTmall = url.indexOf('tmall.com') !== -1 || sName.indexOf('旗舰') !== -1;
        if (url.indexOf('//') === 0) url = 'https:' + url;
        var tbImgSrc = pickBestProductImg(el);
        var tbSales = ((el.querySelector('[class*="realSales--"], .deal-cnt') || {}).textContent || '').trim();

        items.push({
          id: 'tb_' + key,
          platform: isTmall ? 'tmall' : 'taobao',
          title: t,
          price: pVal,
          shopName: sName,
          url: url,
          imageUrl: tbImgSrc,
          salesText: tbSales,
          tags: [isTmall ? '天猫' : '淘宝'],
          isOfficial: /官方|旗舰/.test(sName),
        });
      }

      if (items.length === 0) {
        var tbLinks = Array.from(
          document.querySelectorAll('a[href*="item.taobao.com/item.htm"], a[href*="detail.tmall.com/item.htm"]')
        );
        for (var tl = 0; tl < tbLinks.length && items.length < 24; tl++) {
          var ta = tbLinks[tl];
          var tHref = ta.href || '';
          var tid = tHref.match(/[?&]id=(\d+)/);
          var tKey = tid ? tid[1] : tHref;
          if (seenTb[tKey]) continue;
          var tBox = ta.closest('[class*="Card"], [class*="item"], div') || ta;
          var tBoxTxt = (tBox.innerText || '').replace(/\s+/g, ' ').trim();
          var tbPm = tBoxTxt.replace(/,/g, '').match(/[¥￥]\s*(\d+(?:\.\d{1,2})?)/);
          var tbP = tbPm ? parseFloat(tbPm[1]) : 0;
          if (tbP <= 0) continue;
          var tbT = (ta.innerText || tBoxTxt.split(/[¥￥]/)[0] || '').trim().slice(0, 80);
          if (!tbT || tbT.length < 4) continue;
          seenTb[tKey] = true;
          var isTm = tHref.indexOf('tmall.com') !== -1;
          items.push({
            id: 'tb_' + tKey,
            platform: isTm ? 'tmall' : 'taobao',
            title: tbT,
            price: tbP,
            shopName: isTm ? '天猫店铺' : '淘宝店铺',
            url: tHref.indexOf('//') === 0 ? 'https:' + tHref : tHref,
            imageUrl: pickBestProductImg(tBox),
            salesText: '',
            tags: [isTm ? '天猫' : '淘宝'],
            isOfficial: tBoxTxt.indexOf('旗舰') !== -1,
          });
        }
      }
    } else if (platform === 'pdd') {
      var seenPddKeys = {};

      var normalizePddImgUrl = function (raw) {
        if (typeof raw !== 'string') return '';
        var s = raw.trim();
        if (!s || s.indexOf('data:image') === 0) return '';
        if (s.indexOf('//') === 0) s = 'https:' + s;
        if (s.indexOf('http://') !== 0 && s.indexOf('https://') !== 0) return '';
        var lower = s.toLowerCase();
        if (/icon|badge|tag|logo|blank|loading|avatar|sprite|\.svg/.test(lower)) return '';
        return s;
      };

      var pickPddStateImage = function (val) {
        if (!val || typeof val !== 'object') return '';
        var directKeys = [
          'hd_thumb_url',
          'hdThumbUrl',
          'thumb_url',
          'thumbUrl',
          'hd_url',
          'hdUrl',
          'image_url',
          'imageUrl',
          'img_url',
          'imgUrl',
          'pic_url',
          'picUrl',
          'goods_img',
          'goodsImg',
          'hd_thumb_wm',
          'thumb_wm',
          'hdThumbWm',
          'thumbWm',
          'img',
          'thumb',
          'image',
          'picture',
        ];
        for (var di = 0; di < directKeys.length; di++) {
          var dk = directKeys[di];
          if (typeof val[dk] === 'string') {
            var normDirect = normalizePddImgUrl(val[dk]);
            if (normDirect) return normDirect;
          }
        }

        var nestedObjKeys = ['image', 'thumb', 'hd_thumb', 'hdThumb'];
        var subImgKeys = ['url', 'src', 'hd_url', 'hdUrl', 'thumb_url', 'thumbUrl'];
        for (var ni = 0; ni < nestedObjKeys.length; ni++) {
          var objVal = val[nestedObjKeys[ni]];
          if (objVal && typeof objVal === 'object' && !Array.isArray(objVal)) {
            for (var si = 0; si < subImgKeys.length; si++) {
              var normNested = normalizePddImgUrl(objVal[subImgKeys[si]]);
              if (normNested) return normNested;
            }
          }
        }

        var galleryKeys = ['top_gallery', 'topGallery', 'gallery', 'images'];
        for (var gi = 0; gi < galleryKeys.length; gi++) {
          var arr = val[galleryKeys[gi]];
          if (Array.isArray(arr) && arr.length > 0) {
            var first = arr[0];
            if (typeof first === 'string') {
              var normArrStr = normalizePddImgUrl(first);
              if (normArrStr) return normArrStr;
            } else if (first && typeof first === 'object') {
              for (var gsi = 0; gsi < subImgKeys.length; gsi++) {
                var normArrObj = normalizePddImgUrl(first[subImgKeys[gsi]]);
                if (normArrObj) return normArrObj;
              }
            }
          }
        }

        var allObjKeys = Object.keys(val);
        for (var ki = 0; ki < allObjKeys.length; ki++) {
          var kName = allObjKeys[ki];
          if (/icon|tag|badge|avatar|logo|mall|shop/i.test(kName)) continue;
          var kVal = val[kName];
          if (typeof kVal !== 'string') continue;
          var normScan = normalizePddImgUrl(kVal);
          if (!normScan) continue;
          var beforeQuery = normScan.split(/[?#]/)[0].toLowerCase();
          if (
            normScan.toLowerCase().indexOf('pddpic.com') !== -1 ||
            /\.(?:jpg|jpeg|png|webp)$/.test(beforeQuery)
          ) {
            return normScan;
          }
        }
        return '';
      };

      var cleanPddDomTitle = function (rawTitle) {
        return String(rawTitle || '')
          .replace(/\d+(?:\.\d+)?万?\+?人(?:收藏|拼过|评价|看过|好评|复购)/g, ' ')
          .replace(/立享\s*\d+(?:\.\d+)?\s*折/g, ' ')
          .replace(
            /即将售罄|券后价?|全网热销|退货包运费|假一赔十|先用后付|百亿补贴|品牌官方|官方旗舰|已拼[\d.万+]+件?/g,
            ' '
          )
          .replace(/\s+/g, ' ')
          .trim();
      };

      var isGarbagePddDomTitle = function (rawTitle) {
        var raw = String(rawTitle || '').replace(/\s+/g, ' ').trim();
        var cleaned = cleanPddDomTitle(raw);
        var compactLen = cleaned.replace(/\s+/g, '').length;
        if (compactLen < 5) return true;
        var rawCompactLen = raw.replace(/\s+/g, '').length;
        var hadPromoNoise =
          /\d+(?:\.\d+)?万?\+?人(?:收藏|拼过|评价|看过|好评|复购)|立享\s*\d+(?:\.\d+)?\s*折|即将售罄|券后/.test(
            raw
          );
        if (hadPromoNoise && compactLen < rawCompactLen * 0.5 && compactLen < 8) {
          return true;
        }
        return false;
      };

      var addPddItem = function (item) {
        if (items.length >= 24) return false;
        var tp = (item.title || '').slice(0, 28) + '|' + item.price;
        var cleanTp =
          cleanPddDomTitle(item.title || '')
            .replace(/\s+/g, '')
            .slice(0, 14) +
          '|' +
          item.price;
        if (seenPddKeys[item.id] || seenPddKeys[tp] || seenPddKeys[cleanTp]) return false;
        seenPddKeys[item.id] = true;
        seenPddKeys[tp] = true;
        seenPddKeys[cleanTp] = true;
        items.push(item);
        return true;
      };

      var normalizePddGoodsUrl = function (rawUrl, gidRaw) {
        if (!rawUrl || typeof rawUrl !== 'string') return '';
        var s = rawUrl.trim();
        if (!s || /\.(?:jpg|jpeg|png|webp|gif)(?:\?|$)/i.test(s)) return '';
        if (s.indexOf('//') === 0) s = 'https:' + s;
        else if (s.indexOf('/goods') === 0) s = 'https://mobile.yangkeduo.com' + s;
        else if (/^goods\d*\.html/i.test(s)) s = 'https://mobile.yangkeduo.com/' + s;
        if (!/^https?:\/\/[^/]*(?:yangkeduo\.com|pinduoduo\.com)\/goods/i.test(s)) {
          return '';
        }
        if (gidRaw && s.indexOf('goods_id=') === -1) {
          s += (s.indexOf('?') !== -1 ? '&' : '?') + 'goods_id=' + encodeURIComponent(String(gidRaw));
        }
        return s;
      };

      var resolvePddStateItemUrl = function (val, gidRaw) {
        var urlKeys = [
          'link_url',
          'linkUrl',
          'goods_url',
          'goodsUrl',
          'detail_url',
          'detailUrl',
          'jump_url',
          'jumpUrl',
          'h5_url',
          'h5Url',
          'url',
        ];
        var containers = [
          val,
          val && val.goods_info,
          val && val.goodsInfo,
          val && val.item,
          val && val.extra,
        ];
        var firstValid = '';
        for (var ci = 0; ci < containers.length; ci++) {
          var box = containers[ci];
          if (!box || typeof box !== 'object') continue;
          for (var ui = 0; ui < urlKeys.length; ui++) {
            var candidate = normalizePddGoodsUrl(box[urlKeys[ui]], gidRaw);
            if (!candidate) continue;
            if (!firstValid) firstValid = candidate;
            if (candidate.indexOf('_oak_rcto=') !== -1) {
              return candidate;
            }
          }
        }
        var oakToken =
          (val && (val._oak_rcto || val.oak_rcto || val.oakRcto)) ||
          (val && val.extra && (val.extra._oak_rcto || val.extra.oak_rcto)) ||
          '';
        var resolved =
          firstValid || 'https://mobile.yangkeduo.com/goods.html?goods_id=' + String(gidRaw);
        if (
          oakToken &&
          typeof oakToken === 'string' &&
          resolved.indexOf('_oak_rcto=') === -1
        ) {
          resolved +=
            (resolved.indexOf('?') !== -1 ? '&' : '?') +
            '_oak_rcto=' +
            encodeURIComponent(oakToken.trim());
        }
        return resolved;
      };

      var collectFromStateObject = function (rootObj) {
        var addedState = 0;
        if (!rootObj || typeof rootObj !== 'object') return 0;
        var visited = typeof WeakSet !== 'undefined' ? new WeakSet() : null;
        var queue = [{ node: rootObj, depth: 0 }];
        var steps = 0;

        while (queue.length > 0 && steps < 8000 && items.length < 24) {
          steps++;
          var curItem = queue.shift();
          var val = curItem.node;
          if (!val || typeof val !== 'object') continue;
          if (visited) {
            if (visited.has(val)) continue;
            visited.add(val);
          }

          var gidRaw = val.goods_id || val.goodsID || val.goodsId;
          var gNameRaw = val.goods_name || val.goodsName || val.short_name || val.shortName;
          if (gidRaw && gNameRaw && typeof gNameRaw === 'string') {
            var pInfo = val.price_info || val.priceInfo;
            var rawP =
              pInfo ||
              val.min_group_price ||
              val.minGroupPrice ||
              val.normal_price ||
              val.normalPrice ||
              val.price ||
              val.group_price ||
              val.groupPrice ||
              0;
            var pNum = typeof rawP === 'string' ? parseFloat(rawP.replace(/[^\d.]/g, '')) : Number(rawP);
            if (!pInfo && pNum >= 100 && Number.isInteger(pNum)) {
              // PDD raw state stores prices in cents (e.g. 59900 -> 599.00)
              pNum = pNum / 100;
            }
            if (pNum > 0 && pNum < 500000) {
              var gImg = pickPddStateImage(val);
              var salesTip = val.sales_tip || val.salesTip || '';
              var mallName = val.mall_name || val.mallName || '';
              var gTitle = gNameRaw.trim();
              var tagList = val.tag_list || val.tagList || '';
              var isSubState =
                gTitle.indexOf('百亿补贴') !== -1 ||
                String(val.tag || '').indexOf('百亿补贴') !== -1 ||
                JSON.stringify(tagList).indexOf('百亿补贴') !== -1;

              if (
                addPddItem({
                  id: 'pdd_' + String(gidRaw),
                  platform: 'pdd',
                  title: gTitle,
                  price: Math.round(pNum * 100) / 100,
                  shopName: mallName ? String(mallName) : isSubState ? '拼多多百亿补贴' : '拼多多商家',
                  url: resolvePddStateItemUrl(val, gidRaw),
                  imageUrl: gImg,
                  salesText: salesTip ? String(salesTip) : '',
                  tags: isSubState ? ['百亿补贴'] : [],
                  isOfficial: gTitle.indexOf('官方') !== -1 || gTitle.indexOf('旗舰') !== -1,
                })
              ) {
                addedState++;
              }
            }
          }

          if (curItem.depth >= 9) continue;
          if (Array.isArray(val)) {
            for (var ai = 0; ai < val.length && queue.length < 4000; ai++) {
              if (val[ai] && typeof val[ai] === 'object') {
                queue.push({ node: val[ai], depth: curItem.depth + 1 });
              }
            }
          } else {
            var keys = Object.keys(val);
            for (var ki = 0; ki < keys.length && queue.length < 4000; ki++) {
              var child = val[keys[ki]];
              if (child && typeof child === 'object') {
                queue.push({ node: child, depth: curItem.depth + 1 });
              }
            }
          }
        }
        return addedState;
      };

      var backfillPddImagesFromDom = function () {
        var needsImage = false;
        for (var bi = 0; bi < items.length; bi++) {
          if (!items[bi].imageUrl) {
            needsImage = true;
            break;
          }
        }
        if (!needsImage) return;

        var domVisuals = [];
        var imgs = Array.from(document.querySelectorAll('img'));
        for (var ii = 0; ii < imgs.length; ii++) {
          var imNode = imgs[ii];
          var rect = imNode.getBoundingClientRect ? imNode.getBoundingClientRect() : { width: 0, height: 0 };
          if (rect.width < 70 || rect.height < 70) continue;
          var rawSrc =
            imNode.getAttribute('data-src') ||
            imNode.getAttribute('data-original') ||
            imNode.getAttribute('src') ||
            '';
          var imgSrc = normalizePddImgUrl(rawSrc);
          if (!imgSrc) continue;

          var cur = imNode.parentElement;
          var matchedCard = null;
          for (var up = 0; up < 5 && cur && cur !== document.body; up++) {
            var curTxt = (cur.innerText || '').replace(/\s+/g, ' ').trim();
            if (curTxt.length >= 10 && curTxt.length <= 320 && /[¥￥]\s*\d+/.test(curTxt)) {
              matchedCard = cur;
              break;
            }
            cur = cur.parentElement;
          }
          if (!matchedCard) continue;

          var cText = (matchedCard.innerText || '').replace(/\s+/g, ' ').trim();
          var vpm = cText.replace(/,/g, '').match(/[¥￥]\s*(\d+(?:\.\d{1,2})?)/);
          var vPrice = vpm ? Math.round(parseFloat(vpm[1]) * 100) / 100 : 0;
          if (vPrice <= 0) continue;

          domVisuals.push({
            imgSrc: imgSrc,
            price: vPrice,
            text: cText,
            used: false,
          });
        }

        if (domVisuals.length === 0) return;

        var titleMatchesDomText = function (title, domText) {
          var cleanDom = cleanPddDomTitle(domText).replace(/\s+/g, '').toLowerCase();
          var cleanItem = (title || '').replace(/\s+/g, '').toLowerCase();
          if (!cleanDom || !cleanItem) return false;
          var domPrefix = cleanDom.slice(0, 4);
          if (domPrefix.length >= 3 && cleanItem.indexOf(domPrefix) !== -1) return true;
          var itemPrefix = cleanItem.slice(0, 4);
          if (itemPrefix.length >= 3 && cleanDom.indexOf(itemPrefix) !== -1) return true;
          for (var ci = 0; ci <= cleanItem.length - 3; ci++) {
            var sub = cleanItem.slice(ci, ci + 3);
            if (/^[\u4e00-\u9fa5a-z0-9]{3}$/.test(sub) && cleanDom.indexOf(sub) !== -1) {
              return true;
            }
          }
          return false;
        };

        // Pass 1: same price + title prefix/substring match
        for (var p1 = 0; p1 < items.length; p1++) {
          if (items[p1].imageUrl) continue;
          for (var v1 = 0; v1 < domVisuals.length; v1++) {
            if (domVisuals[v1].used) continue;
            if (domVisuals[v1].price !== items[p1].price) continue;
            if (titleMatchesDomText(items[p1].title, domVisuals[v1].text)) {
              items[p1].imageUrl = domVisuals[v1].imgSrc;
              domVisuals[v1].used = true;
              break;
            }
          }
        }

        // Pass 2: unambiguous single remaining visual & single remaining item at the same price
        for (var p2 = 0; p2 < items.length; p2++) {
          if (items[p2].imageUrl) continue;
          var targetPrice = items[p2].price;
          var remainingItemsSamePrice = 0;
          for (var pi2 = 0; pi2 < items.length; pi2++) {
            if (!items[pi2].imageUrl && items[pi2].price === targetPrice) {
              remainingItemsSamePrice++;
            }
          }
          if (remainingItemsSamePrice !== 1) continue;
          var matchingVisuals = [];
          for (var v2 = 0; v2 < domVisuals.length; v2++) {
            if (!domVisuals[v2].used && domVisuals[v2].price === targetPrice) {
              matchingVisuals.push(domVisuals[v2]);
            }
          }
          if (matchingVisuals.length === 1) {
            items[p2].imageUrl = matchingVisuals[0].imgSrc;
            matchingVisuals[0].used = true;
          }
        }
      };

      var backfillPddUrlsFromDom = function () {
        if (items.length === 0) return;
        var anchors = Array.from(document.querySelectorAll('a[href*="goods_id="]'));
        if (anchors.length === 0) return;

        var bestHrefByGid = {};
        for (var ai = 0; ai < anchors.length; ai++) {
          var aNode = anchors[ai];
          var rawHref =
            aNode.href || (aNode.getAttribute && aNode.getAttribute('href')) || '';
          var normHref = normalizePddGoodsUrl(rawHref, '');
          if (!normHref) continue;
          var gidMatch = normHref.match(/[?&]goods_id=(\d+)/i);
          if (!gidMatch) continue;
          var gidKey = gidMatch[1];
          var prevHref = bestHrefByGid[gidKey] || '';
          var hasOak = normHref.indexOf('_oak_rcto=') !== -1;
          var prevHasOak = prevHref.indexOf('_oak_rcto=') !== -1;
          if (
            !prevHref ||
            (hasOak && !prevHasOak) ||
            (hasOak === prevHasOak && normHref.length > prevHref.length)
          ) {
            bestHrefByGid[gidKey] = normHref;
          }
        }

        for (var ii = 0; ii < items.length; ii++) {
          var curItem = items[ii];
          var curUrl = curItem.url || '';
          var gm = curUrl.match(/[?&]goods_id=(\d+)/i);
          var gid = gm ? gm[1] : String(curItem.id || '').replace(/^pdd_/, '');
          if (!gid) continue;
          var richer = bestHrefByGid[gid];
          if (!richer) continue;
          if (
            curUrl.indexOf('_oak_rcto=') === -1 &&
            (richer.indexOf('_oak_rcto=') !== -1 || richer.length > curUrl.length)
          ) {
            curItem.url = richer;
          }
        }
      };

      var collectPddOnce = function () {
        var stateAdded = 0;

        // Layer 1: Deep read of window.rawData / __INITIAL_STATE__ / __NEXT_DATA__ (accessible in MAIN world)
        try {
          if (window.rawData) stateAdded += collectFromStateObject(window.rawData);
          if (items.length < 24 && window.__INITIAL_STATE__) {
            stateAdded += collectFromStateObject(window.__INITIAL_STATE__);
          }
          if (items.length < 24 && window.__NEXT_DATA__) {
            stateAdded += collectFromStateObject(window.__NEXT_DATA__);
          }
        } catch (_ignoreState) {}

        if (stateAdded > 0) {
          backfillPddImagesFromDom();
          backfillPddUrlsFromDom();
        }

        // Layer 2: Explicit card selectors (when stateAdded > 0, only allow real numeric goods_id cards)
        var pddCards = Array.from(
          document.querySelectorAll(
            '[data-testid="search-goods-card"], [class*="goods-item"], [class*="GoodsCard"], a[href*="goods_id="]'
          )
        );
        for (var k = 0; k < pddCards.length && items.length < 24; k++) {
          var pCard = pddCards[k];
          var txt = (pCard.innerText || '').replace(/\s+/g, ' ').trim();
          if (!txt) continue;
          var pm2 = txt.replace(/,/g, '').match(/[¥￥]\s*(\d+(?:\.\d{1,2})?)/);
          var pPrice = pm2 ? Math.round(parseFloat(pm2[1]) * 100) / 100 : 0;
          if (pPrice <= 0) continue;

          var pLinkEl = pCard.tagName === 'A' ? pCard : pCard.querySelector('a[href*="goods"]');
          var rawCardHref =
            pLinkEl && (pLinkEl.href || (pLinkEl.getAttribute && pLinkEl.getAttribute('href')))
              ? pLinkEl.href || pLinkEl.getAttribute('href')
              : location.href;
          var gm = String(rawCardHref).match(/goods_id=(\d+)/);
          var gid = gm ? gm[1] : 'dom_' + k + '_' + pPrice;
          var pUrl = normalizePddGoodsUrl(rawCardHref, gm ? gm[1] : '') || rawCardHref;
          if (stateAdded > 0 && !gm) continue;

          var rawPTitle = txt.split(/[¥￥]/)[0].trim().slice(0, 75);
          if (isGarbagePddDomTitle(rawPTitle)) continue;
          var pTitle = cleanPddDomTitle(rawPTitle);
          var isSub = txt.indexOf('百亿补贴') !== -1 || txt.indexOf('品牌') !== -1;

          addPddItem({
            id: 'pdd_' + gid,
            platform: 'pdd',
            title: pTitle,
            price: pPrice,
            shopName: isSub ? '拼多多百亿补贴' : '拼多多商家',
            url: pUrl,
            imageUrl: pickBestProductImg(pCard),
            salesText: '',
            tags: isSub ? ['百亿补贴'] : [],
            isOfficial: txt.indexOf('品牌官方') !== -1 || txt.indexOf('官方旗舰') !== -1,
          });
        }

        // Layer 3: Pure-DOM visual fallback ONLY when Layer 1 state yielded 0 items
        if (stateAdded === 0) {
          var allImgs = Array.from(document.querySelectorAll('img'));
          for (var m = 0; m < allImgs.length && items.length < 24; m++) {
            var imNode = allImgs[m];
            var rect = imNode.getBoundingClientRect ? imNode.getBoundingClientRect() : { width: 0, height: 0 };
            if (rect.width < 70 || rect.height < 70) continue;

            var imSrc =
              imNode.getAttribute('data-src') ||
              imNode.getAttribute('data-original') ||
              imNode.getAttribute('src') ||
              '';
            var normImSrc = normalizePddImgUrl(imSrc);

            var cur = imNode.parentElement;
            var matchedCard = null;
            for (var up = 0; up < 5 && cur && cur !== document.body; up++) {
              var curTxt = (cur.innerText || '').replace(/\s+/g, ' ').trim();
              if (curTxt.length >= 10 && curTxt.length <= 320 && /[¥￥]\s*\d+/.test(curTxt)) {
                matchedCard = cur;
                break;
              }
              cur = cur.parentElement;
            }
            if (!matchedCard) continue;

            var cText = (matchedCard.innerText || '').replace(/\s+/g, ' ').trim();
            var vpm = cText.replace(/,/g, '').match(/[¥￥]\s*(\d+(?:\.\d{1,2})?)/);
            var vPrice = vpm ? Math.round(parseFloat(vpm[1]) * 100) / 100 : 0;
            if (vPrice <= 0) continue;

            var rawVTitle = cText.split(/[¥￥]/)[0].trim().slice(0, 75);
            if (isGarbagePddDomTitle(rawVTitle)) continue;
            var vTitle = cleanPddDomTitle(rawVTitle);

            var vLink = matchedCard.tagName === 'A' ? matchedCard : matchedCard.querySelector('a[href]');
            var vUrl = (vLink && vLink.href) || location.href;
            var vGm = vUrl.match(/goods_id=(\d+)/);
            var vId = vGm ? 'pdd_' + vGm[1] : 'pdd_v_' + vTitle.slice(0, 12) + '_' + vPrice;
            var vIsSub = cText.indexOf('百亿补贴') !== -1 || cText.indexOf('品牌') !== -1;
            var vSalesM = cText.match(/(?:已拼|拼单)[^\s]{1,12}/);

            addPddItem({
              id: vId,
              platform: 'pdd',
              title: vTitle,
              price: vPrice,
              shopName: vIsSub ? '拼多多百亿补贴' : '拼多多商家',
              url: vUrl,
              imageUrl: normImSrc,
              salesText: vSalesM ? vSalesM[0] : '',
              tags: vIsSub ? ['百亿补贴'] : [],
              isOfficial: cText.indexOf('官方') !== -1 || cText.indexOf('旗舰') !== -1,
            });
          }
        }
      };

      // First-screen extraction only (no auto-scroll pagination to avoid triggering PDD rate limits)
      collectPddOnce();
    }

    if (items.length > 0) {
      return { status: 'ok', items: items };
    }

    var bodyText = (document.body && document.body.innerText ? document.body.innerText : '').slice(0, 1500);
    if (
      /passport\.jd\.com|plogin\.m\.jd\.com|login\.taobao\.com|login\.tmall\.com|login\.html|\/login\b/.test(href) ||
      /请先登录|扫码登录|账号密码登录|手机验证码登录|点击登录|登录京东|京东登录|账户登录|亲，请登录|免费注册/.test(bodyText)
    ) {
      return {
        status: 'needs_login',
        message: '当前平台需要登录后才能搜索（' + location.hostname + '），登录一次即可长期复用。',
        items: [],
      };
    }

    // 淘宝/天猫未登录时会一直停留在骨架屏（"加载中..."），商品列表不返回数据
    if (
      (platform === 'taobao' || platform === 'tmall') &&
      /加载中/.test(bodyText) &&
      document.querySelectorAll('[class*="boneClass_cardWrapper"]').length > 0
    ) {
      return {
        status: 'needs_login',
        message: '淘宝需要登录后才能加载商品（当前停留在加载骨架屏），登录一次即可长期复用。',
        items: [],
      };
    }

    var jdTitleStr = document.title || '';
    if (
      platform === 'jd' &&
      (/频控/.test(jdTitleStr) ||
        /访问频繁|访问过于频繁|导致无法搜索|当前访问人数过多|操作过于频繁|暂时无法展示该商品的信息/.test(bodyText))
    ) {
      return {
        status: 'captcha',
        message:
          '京东触发了临时访问频控（PC频控页 / 访问频繁），已自动停止重试避免加重限流。请等待 5 分钟后再点「重试京东」；已开启的 15 分钟本地缓存可减少后续重复请求。',
        items: [],
      };
    }

    if (platform === 'pdd' && /系统繁忙|请稍后再试|服务器开小差|当前访问人数过多|访问过于频繁|操作太频繁|网络异常/.test(bodyText)) {
      return {
        status: 'captcha',
        message:
          '拼多多网页端触发了临时限流（“系统繁忙，请稍后再试”），已自动停止重试避免加重风控。请确认拼多多网页版已登录并等待 1~3 分钟后点「重试拼多多」，或用手机 App 截图识价录入。',
        items: [],
      };
    }

    if (
      (platform === 'taobao' || platform === 'tmall') &&
      (/哎哟喂|被挤爆啦|前方拥挤|亲，请稍后再试|系统繁忙|访问受限|操作太频繁|您的访问异常|请求过于频繁|请稍后重试/.test(bodyText) ||
        /sec\.taobao\.com|_____tmd_____|x5sec|punish|baxia|deny/i.test(href))
    ) {
      return {
        status: 'captcha',
        message:
          '淘宝/天猫触发了临时访问频控或安全验证（如“被挤爆啦/访问受限/滑块验证”），已自动停止重试避免加重限流。请点右上角「去平台页」完成验证或等待 1~3 分钟后再点「重试淘宝 / 天猫」。',
        items: [],
      };
    }

    if (
      /拖动滑块|安全验证|人机验证|verify|captcha|baxia|punish|risk_handler|cfe\.m\.jd\.com|安全检测|向右滑动|点击按钮进行验证|网络开小差|系统繁忙|请稍后再试|被挤爆啦/i.test(
        href + ' ' + bodyText
      )
    ) {
      return {
        status: 'captcha',
        message: '当前平台触发了安全验证或临时限流（' + location.hostname + '），请点击前往验证或稍后重试。',
        items: [],
      };
    }

    // Nudge scroll for background tabs (JD / Taobao lazy hydration) only when not blocked by login/rate-limit/captcha.
    // Never dispatch synthetic scroll on PDD or during passive foreground sync (triggers PDD anti-bot).
    if (platform !== 'pdd' && !(options && options.noScroll)) {
      try {
        window.scrollBy(0, 480);
        window.dispatchEvent(new Event('scroll'));
      } catch (_ignoreNudge) {}
    }

    var imgCount = document.querySelectorAll('img').length;
    var docTitleHint = (document.title || '').replace(/\s+/g, ' ').trim().slice(0, 24);
    var emptyMsg =
      platform === 'jd'
        ? '已打开 ' +
          location.hostname +
          '（img:' +
          imgCount +
          (docTitleHint ? '，页标:' + docTitleHint : '') +
          '），暂未识别到京东商品卡片（可能因后台标签页异步加载较慢或触发频控），可点下方「重试京东」或右上角「去平台页」确认。'
        : platform === 'taobao' || platform === 'tmall'
          ? '已打开 ' +
            location.hostname +
            '（img:' +
            imgCount +
            '），暂未识别到淘宝/天猫商品卡片，可点下方「重试淘宝 / 天猫」或右上角「去平台页」确认。'
          : '已打开 ' +
            location.hostname +
            '（img:' +
            imgCount +
            '），暂未识别到商品卡片。若拼多多网页在桌面端仅展示二维码或空白，请点右上角「去平台页」确认页面形态。';
    return {
      status: 'empty',
      message: emptyMsg,
      items: [],
    };
  } catch (err) {
    return {
      status: 'error',
      message: '页面提取异常：' + (err && err.message ? err.message : String(err)),
      items: [],
    };
  }
}

function priceLedgerExtractDetail() {
  try {
    var h = location.hostname.toLowerCase();
    var platform = 'other';
    if (h.indexOf('jd.com') !== -1 || h.indexOf('jd.hk') !== -1) platform = 'jd';
    else if (h.indexOf('tmall') !== -1) platform = 'tmall';
    else if (h.indexOf('taobao') !== -1) platform = 'taobao';
    else if (h.indexOf('yangkeduo') !== -1 || h.indexOf('pinduoduo') !== -1) platform = 'pdd';

    var href = location.href.toLowerCase();
    var bodyTxt = (document.body && document.body.innerText ? document.body.innerText : '').slice(0, 2000);
    if (/passport\.jd\.com|plogin\.m\.jd\.com|login\.taobao\.com|login\.html/.test(href) || /请先登录|扫码登录/.test(bodyTxt)) {
      return { ok: false, needsLogin: true, error: '目标商品页要求登录，请登录后重试。' };
    }
    var jdPageTitle = document.title || '';
    if (
      platform === 'jd' &&
      (/频控/.test(jdPageTitle) ||
        /访问频繁|访问过于频繁|当前访问人数过多|操作过于频繁|暂时无法展示该商品的信息/.test(bodyTxt))
    ) {
      return { ok: false, rateLimited: true, error: '京东触发了临时访问频控（PC频控页），已自动进入冷却保护，请 5 分钟后再试。' };
    }
    if (platform === 'pdd' && /系统繁忙|请稍后再试|服务器开小差|操作太频繁/.test(bodyTxt)) {
      return { ok: false, rateLimited: true, error: '拼多多网页端提示“系统繁忙，请稍后再试”，请确认登录态或稍后再试。' };
    }
    if (
      (platform === 'taobao' || platform === 'tmall') &&
      (/哎哟喂|被挤爆啦|前方拥挤|亲，请稍后再试|系统繁忙|访问受限|操作太频繁|您的访问异常|请稍后重试/.test(bodyTxt) ||
        /sec\.taobao\.com|_____tmd_____|x5sec|punish|baxia|deny/i.test(href))
    ) {
      return { ok: false, rateLimited: true, error: '淘宝/天猫触发了临时访问频控或滑块验证，请打开原商品页完成验证后重试。' };
    }

    function isBadTitle(t) {
      var compact = (t || '').replace(/\s+/g, '').trim();
      if (!compact || compact.length < 4) return true;
      if (compact.indexOf('最小单价计算器') !== -1) return true;
      return /^(?:最小单价计算器|单价计算器|价格计算器|价格说明|商品详情|未知商品|京东|京东商城|淘宝|淘宝网|天猫|拼多多|拼多多商城|拼多多网页版|拼多多官网|购物车|立即购买|请先登录|扫码登录|安全验证|优惠券|活动规则|店铺首页|比价台|今日买)$/.test(
        compact
      );
    }

    function cleanTitleStr(t) {
      var s = (t || '')
        .replace(/\s+/g, ' ')
        .replace(/【[^】]*(?:图片|价格|品牌|报价|行情|评测)[^】]*】/g, '')
        .replace(/[-_—|]\s*(?:京东|淘宝网?|天猫|tmall\.com天猫|拼多多|JD\.COM|什么值得买).*$/i, '')
        .replace(/\s+/g, ' ')
        .trim();
      return isBadTitle(s) ? '' : s;
    }

    function isVisibleEl(el) {
      if (!el) return false;
      try {
        var st = window.getComputedStyle ? window.getComputedStyle(el) : null;
        if (st && (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0')) {
          return false;
        }
        var rect = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
        if (rect && (rect.width <= 0 || rect.height <= 0)) return false;
      } catch (_ignoreVis) {}
      return true;
    }

    function firstTxt(sels) {
      for (var i = 0; i < sels.length; i++) {
        var el = document.querySelector(sels[i]);
        var t = el && el.textContent ? el.textContent.replace(/\s+/g, ' ').trim() : '';
        if (t) return t;
      }
      return '';
    }

    function firstValidTxt(sels, validator) {
      for (var i = 0; i < sels.length; i++) {
        var nodes = document.querySelectorAll(sels[i]);
        for (var j = 0; j < nodes.length; j++) {
          var node = nodes[j];
          if (!isVisibleEl(node)) continue;
          var raw = node && node.textContent ? node.textContent.replace(/\s+/g, ' ').trim() : '';
          var cleaned = cleanTitleStr(raw);
          if (cleaned && (!validator || validator(cleaned))) return cleaned;
        }
      }
      return '';
    }

    function cleanShopNameStr(raw) {
      var firstLine = (raw || '').split(/[\r\n]+/)[0] || '';
      return firstLine
        .replace(
          /(?:\d\.\d\s*)?(?:88VIP|好评率|回头率|描述(?:相符|不符|高于|低于)?|服务(?:态度)?|物流(?:服务)?|宝贝描述|卖家服务|高于同行|低于同行|持平同行|平均\d+小时|回头客|粉丝数|店铺评分).*$/i,
          ''
        )
        .replace(/\s*\d\.\d\s*分?$/, '')
        .trim()
        .slice(0, 32);
    }

    var ogTitleMeta = document.querySelector('meta[property="og:title"], meta[name="twitter:title"]');
    var metaTitleClean = cleanTitleStr(ogTitleMeta ? ogTitleMeta.getAttribute('content') || '' : '');
    var docTitleClean = cleanTitleStr(document.title || '');

    var title = '';
    if (platform === 'jd') {
      title =
        firstValidTxt([
          '.sku-name',
          '#detail .itemInfo-wrap .sku-name',
          '#itemName',
          '.itemName',
          '[class*="sku-name"]',
          '[class*="item-name"]',
          '[class*="goods-name"]',
          '[class*="product-title"]',
          '[class*="title-text"]',
        ]) ||
        metaTitleClean ||
        docTitleClean ||
        firstValidTxt(['[class*="mainTitle"]', 'h1']);
    } else if (platform === 'taobao' || platform === 'tmall') {
      title =
        firstValidTxt([
          '[class*="ItemTitle--mainTitle"]',
          '[class*="mainTitle"]',
          '.tb-main-title',
        ]) ||
        metaTitleClean ||
        docTitleClean ||
        firstValidTxt(['h1']);
    } else {
      title =
        firstValidTxt(['[class*="goods-title"]', '[class*="GoodsName"]']) ||
        metaTitleClean ||
        docTitleClean ||
        firstValidTxt(['[class*="mainTitle"]', 'h1']);
    }

    var isPriceMasked =
      /[¥￥]\s*\d*[?？*]+/.test(bodyTxt) ||
      /前往\s*APP\s*查看价格|去\s*APP\s*查看价格|打开\s*APP\s*查看价格|下载\s*APP\s*查看价格/i.test(bodyTxt);

    var priceStr = firstTxt([
      '.p-price .price',
      '.summary-price .p-price',
      '[class*="Price--priceText"]',
      '[class*="priceText"]',
      '[class*="originPrice"]',
    ]);
    var price = null;
    if (priceStr && !/[?？*]/.test(priceStr)) {
      var pm = priceStr.replace(/,/g, '').match(/(\d+(?:\.\d{1,2})?)(?![\d.?？*])/);
      if (pm) price = parseFloat(pm[1]);
    }
    if (!price && !isPriceMasked) {
      var bm = (document.body && document.body.innerText ? document.body.innerText : '')
        .slice(0, 4000)
        .replace(/,/g, '')
        .match(/(?:到手价|券后价|补贴价|¥|￥)\s*(\d{1,6}(?:\.\d{1,2})?)(?![\d.?？*])/);
      if (bm) price = parseFloat(bm[1]);
    }

    if (isPriceMasked && (!price || platform === 'pdd')) {
      return {
        ok: false,
        priceMasked: true,
        platform: platform,
        title: title || '',
        error:
          '拼多多网页端隐藏了该商品价格（显示“¥? / 前往APP查看价格”），已自动拦截避免录入错价。请以搜索页实价为准，或用手机 App 截图识价/手动录入。',
      };
    }

    var shopNameRaw = firstTxt([
      '.J-hove-wrap .name a',
      '#crumb-wrap .name a',
      '#popbox .name a',
      '.contact .name a',
      '[class*="shop-name"]',
      '[class*="shopName"]',
      '[class*="store-name"]',
      '[class*="ShopHeader--title"]',
      'a[href*="mall.jd.com"]',
    ]);
    var cleanedShop = cleanShopNameStr(shopNameRaw);
    var isJdSelf =
      platform === 'jd' &&
      (Boolean(document.querySelector('.u-jd, [class*="zy-tag"]')) ||
        (title + ' ' + bodyTxt.slice(0, 1500)).indexOf('京东自营') !== -1);
    var shopName =
      cleanedShop ||
      (platform === 'jd'
        ? isJdSelf
          ? '京东自营'
          : '京东店铺'
        : platform === 'tmall'
          ? '天猫旗舰店'
          : platform === 'taobao'
            ? '淘宝店铺'
            : platform === 'pdd'
              ? '拼多多渠道'
              : '线上渠道');

    var skuLabel = firstTxt([
      '.dd .item.selected a',
      '[class*="skuItem--selected"]',
      '[class*="isSelected"]',
    ]);

    var imgSelectors = [
      '#spec-img',
      '[class*="PicGallery--mainPic"] img',
      '[class*="mainPic"] img',
      '.tb-booth img',
      '.preview img',
      '[class*="goods-gallery"] img',
      '[class*="carousel"] img'
    ];
    var imageUrl = '';
    for (var isi = 0; isi < imgSelectors.length; isi++) {
      var imNode = document.querySelector(imgSelectors[isi]);
      var imCand = imNode ? (imNode.getAttribute('src') || imNode.getAttribute('data-src') || '') : '';
      if (imCand && imCand.indexOf('data:image') !== 0 && !/icon|badge|tag|logo|blank|loading|avatar|sprite|\.svg/i.test(imCand)) {
        imageUrl = imCand;
        break;
      }
    }
    if (!imageUrl) {
      var pageImgs = Array.from(document.querySelectorAll('img'));
      var bestImgScore = 0;
      for (var pii = 0; pii < pageImgs.length; pii++) {
        var pim = pageImgs[pii];
        var psrc = pim.getAttribute('src') || pim.getAttribute('data-src') || '';
        if (!psrc || psrc.indexOf('data:image') === 0) continue;
        var pLower = psrc.toLowerCase();
        if (pLower.indexOf('360buyimg.com') === -1 && pLower.indexOf('alicdn.com') === -1 && pLower.indexOf('pddpic.com') === -1) continue;
        if (/icon|badge|tag|logo|blank|loading|avatar|sprite|\.svg/i.test(pLower)) continue;
        var pw = pim.naturalWidth || pim.clientWidth || 0;
        var ph = pim.naturalHeight || pim.clientHeight || 0;
        if (pw < 150 || ph < 150) continue;
        var pScore = pw * ph;
        if (pScore > bestImgScore) {
          bestImgScore = pScore;
          imageUrl = psrc;
        }
      }
    }
    if (!imageUrl) {
      var ogImg = document.querySelector('meta[property="og:image"], meta[name="twitter:image"]');
      var ogCand = ogImg ? (ogImg.getAttribute('content') || '') : '';
      if (
        ogCand &&
        !/icon|badge|tag|logo|blank|loading|avatar|sprite|favicon|pdd_logo|share|\.svg/i.test(ogCand) &&
        !/pinduoduo\.com\/.*(?:logo|icon|share)/i.test(ogCand)
      ) {
        imageUrl = ogCand;
      }
    }
    if (imageUrl.indexOf('//') === 0) imageUrl = 'https:' + imageUrl;

    return {
      ok: true,
      platform: platform,
      title: title || '未知商品',
      price: price,
      url: location.href,
      shopName: shopName,
      skuLabel: skuLabel,
      imageUrl: imageUrl,
      source: 'extension',
    };
  } catch (err) {
    return {
      ok: false,
      error: '详情页提取异常：' + (err && err.message ? err.message : String(err)),
    };
  }
}

async function priceLedgerExtractSkus() {
  try {
    var h = location.hostname.toLowerCase();
    var platform = 'other';
    if (h.indexOf('jd.com') !== -1 || h.indexOf('jd.hk') !== -1) platform = 'jd';
    else if (h.indexOf('tmall') !== -1) platform = 'tmall';
    else if (h.indexOf('taobao') !== -1) platform = 'taobao';
    else if (h.indexOf('yangkeduo') !== -1 || h.indexOf('pinduoduo') !== -1) platform = 'pdd';

    var href = location.href.toLowerCase();
    var bodyTxt = (document.body && document.body.innerText ? document.body.innerText : '').slice(0, 2000);
    if (/passport\.jd\.com|plogin\.m\.jd\.com|login\.taobao\.com|login\.html/.test(href) || /请先登录|扫码登录/.test(bodyTxt)) {
      return { ok: false, needsLogin: true, error: '目标商品页要求登录，请先在平台页面登录后重试。', groups: [], options: [] };
    }
    var jdSkuTitle = document.title || '';
    if (
      platform === 'jd' &&
      (/频控/.test(jdSkuTitle) ||
        /访问频繁|访问过于频繁|当前访问人数过多|操作过于频繁|暂时无法展示该商品的信息/.test(bodyTxt))
    ) {
      return { ok: false, rateLimited: true, error: '京东触发了临时访问频控（PC频控页），已自动进入冷却保护，请 5 分钟后再试。', groups: [], options: [] };
    }
    if (platform === 'pdd' && /系统繁忙|请稍后再试|服务器开小差|操作太频繁/.test(bodyTxt)) {
      return { ok: false, rateLimited: true, error: '拼多多网页端提示“系统繁忙，请稍后再试”，请确认登录态或稍后再试。', groups: [], options: [] };
    }
    if (
      (platform === 'taobao' || platform === 'tmall') &&
      (/哎哟喂|被挤爆啦|前方拥挤|亲，请稍后再试|系统繁忙|访问受限|操作太频繁|您的访问异常|请稍后重试/.test(bodyTxt) ||
        /sec\.taobao\.com|_____tmd_____|x5sec|punish|baxia|deny/i.test(href))
    ) {
      return { ok: false, rateLimited: true, error: '淘宝/天猫触发了临时访问频控或滑块验证，请打开原商品页完成验证后重试。', groups: [], options: [] };
    }

    function sleep(ms) {
      return new Promise(function (r) {
        setTimeout(r, ms);
      });
    }

    // Wait briefly for React/SPA SKU controls to hydrate on Taobao/Tmall/JD
    for (var w = 0; w < 6; w++) {
      if (
        document.querySelector(
          '[class*="skuItem--"], [class*="valueItem--"], dl.tm-sale-prop, .tb-prop, #choose-attrs .li.p-choose, [class*="sku-item"], [class*="spec-item"]'
        )
      ) {
        break;
      }
      await sleep(250);
    }

    function stripBadgeText(raw) {
      var lines = String(raw || '')
        .split(/\r?\n/)
        .map(function (s) {
          return s.replace(/\s+/g, ' ').trim();
        })
        .filter(function (s) {
          return (
            s &&
            !/^(?:千人加购|万人加购|百人加购|热销爆款|热销|推荐|爆款|新品|超值|主推|缺货|售罄|无货|已选|默认|官方推荐|官方标配角标)$/.test(
              s
            )
          );
        });
      var joined = lines.join(' ').replace(/\s+/g, ' ').trim();
      joined = joined.replace(/^(?:千人加购|万人加购|百人加购|热销爆款|热销|推荐|爆款)\s+/, '');
      joined = joined.replace(/\s+(?:千人加购|万人加购|百人加购|缺货|售罄|无货)$/, '');
      return joined.trim().slice(0, 100);
    }

    function cleanOptText(el) {
      if (!el) return '';
      var textChild = el.querySelector(
        '[class*="valueItemText--"], [class*="skuValueText--"], span[title], a[title]'
      );
      if (textChild) {
        var ct = (textChild.getAttribute('title') || textChild.textContent || '').replace(/\s+/g, ' ').trim();
        if (ct) return stripBadgeText(ct);
      }
      var titleAttr = el.getAttribute('title');
      if (titleAttr && titleAttr.trim()) {
        return stripBadgeText(titleAttr);
      }
      return stripBadgeText(el.innerText || el.textContent || '');
    }

    function isOptSelected(el) {
      var nodes = [el, el && el.parentElement];
      for (var i = 0; i < nodes.length; i++) {
        var n = nodes[i];
        if (!n) continue;
        if (n.getAttribute && (n.getAttribute('aria-selected') === 'true' || n.getAttribute('aria-checked') === 'true' || n.getAttribute('data-selected') === 'true')) {
          return true;
        }
        var cls = String(n.className || '');
        if (cls && !/unselect|deselect/i.test(cls)) {
          if (/(?:^|[\s_-])(?:isSelected|tb-selected|selected|Selected|active|Active|cur)(?:$|[\s_-]|--)/.test(cls)) {
            return true;
          }
        }
      }
      return false;
    }

    function isOptDisabled(el) {
      var nodes = [el, el && el.parentElement];
      for (var i = 0; i < nodes.length; i++) {
        var n = nodes[i];
        if (!n) continue;
        if (n.getAttribute && (n.getAttribute('aria-disabled') === 'true' || n.hasAttribute('disabled'))) {
          return true;
        }
        var cls = String(n.className || '');
        if (/disabled|Disabled|out-of-stock|no-stock|soldout|SoldOut/.test(cls)) {
          return true;
        }
      }
      return false;
    }

    function readCurPrice() {
      var sels = ['.p-price .price', '.summary-price .p-price', '[class*="Price--priceText"]', '[class*="priceText"]'];
      for (var i = 0; i < sels.length; i++) {
        var el = document.querySelector(sels[i]);
        var t = el && el.textContent ? el.textContent.replace(/,/g, '') : '';
        var m = t.match(/(\d+(?:\.\d{1,2})?)/);
        if (m) return parseFloat(m[1]);
      }
      return null;
    }

    var groups = [];
    var options = [];
    var seenLabels = {};
    function addOpt(opt) {
      if (options.length >= 45) return;
      var label = (opt && opt.label ? String(opt.label) : '').replace(/\s+/g, ' ').trim().slice(0, 100);
      if (!label || label.length < 1 || seenLabels[label]) return;
      if (/^(?:选择|颜色|尺码|版本|规格|数量|购买数量|配送|服务)$/.test(label)) return;
      seenLabels[label] = true;
      options.push({
        label: label,
        price: opt.price && opt.price > 0 ? Math.round(opt.price * 100) / 100 : null,
        inStock: opt.inStock !== false,
        skuId: opt.skuId ? String(opt.skuId) : undefined,
      });
    }

    if (platform === 'taobao' || platform === 'tmall') {
      var rawContainers = Array.from(
        document.querySelectorAll(
          '[class*="skuItem--"], dl.tm-sale-prop, dl.tb-prop, .J_TSaleProp, [class*="sku-line"], [class*="propRow"]'
        )
      );
      if (rawContainers.length === 0) {
        rawContainers = Array.from(document.querySelectorAll('[class*="SkuContent--"] > div'));
      }
      // Keep tightest group containers (exclude parent wrappers that contain another group container)
      var containers = rawContainers.filter(function (c, idx) {
        for (var j = 0; j < rawContainers.length; j++) {
          if (j !== idx && c.contains(rawContainers[j])) return false;
        }
        return true;
      });

      for (var gi = 0; gi < containers.length; gi++) {
        var box = containers[gi];
        var labelEl = box.querySelector(
          '[class*="labelText--"], [class*="ItemLabel--"], [class*="skuTitle--"], [class*="label--"], .tb-metatit, dt, [class*="propName"], [class*="attrKey"]'
        );
        if (labelEl && labelEl.closest && labelEl.closest('[class*="valueItem--"], li[data-value], li a')) {
          labelEl = null;
        }
        var gName = labelEl ? (labelEl.textContent || '').replace(/[：:*\s]+/g, ' ').trim().slice(0, 24) : '';
        if (!gName || /^\d+$/.test(gName) || /^(?:已选|数量|购买数量)$/.test(gName)) {
          if (gi === 0) gName = '颜色分类/型号';
          else gName = '规格' + (gi + 1);
        }
        if (/^(?:数量|购买数量|配送|服务|花呗|保障)$/.test(gName)) continue;

        var optNodes = Array.from(box.querySelectorAll('[class*="valueItem--"], [class*="skuValue--"]'));
        if (optNodes.length === 0) {
          optNodes = Array.from(box.querySelectorAll('li[data-value], li a, li'));
        }
        var gOpts = [];
        var seenVals = {};
        for (var oi = 0; oi < optNodes.length && gOpts.length < 45; oi++) {
          var oNode = optNodes[oi];
          var oVal = cleanOptText(oNode);
          if (!oVal || seenVals[oVal]) continue;
          if (/^(?:选择|颜色|尺码|版本|规格|数量|购买数量|配送|服务)$/.test(oVal)) continue;
          seenVals[oVal] = true;
          var skuValId = oNode.getAttribute('data-value') || oNode.getAttribute('data-sku') || '';
          gOpts.push({
            value: oVal,
            selected: isOptSelected(oNode),
            inStock: !isOptDisabled(oNode),
            skuId: skuValId || undefined,
          });
        }
        if (gOpts.length > 0) {
          groups.push({ name: gName, options: gOpts });
        }
      }

      if (groups.length === 0) {
        var tbFallback = Array.from(
          document.querySelectorAll('[class*="valueItem--"], .tb-prop li a, [class*="SkuContent--"] [class*="item--"]')
        );
        var fbOpts = [];
        var fbSeen = {};
        for (var ti = 0; ti < tbFallback.length && fbOpts.length < 45; ti++) {
          var tVal = cleanOptText(tbFallback[ti]);
          if (!tVal || fbSeen[tVal]) continue;
          fbSeen[tVal] = true;
          fbOpts.push({ value: tVal, selected: isOptSelected(tbFallback[ti]), inStock: !isOptDisabled(tbFallback[ti]) });
          addOpt({ label: tVal, inStock: !isOptDisabled(tbFallback[ti]) });
        }
        if (fbOpts.length > 0) {
          groups.push({ name: '型号规格', options: fbOpts });
        }
      }
    } else if (platform === 'jd') {
      var jdContainers = Array.from(
        document.querySelectorAll('#choose-attrs .li.p-choose, [class*="choose-attr"] [class*="li"], [class*="sku-line"]')
      );
      for (var jgi = 0; jgi < jdContainers.length; jgi++) {
        var jBox = jdContainers[jgi];
        var jLabelEl = jBox.querySelector('.dt, [class*="dt"], [class*="attr-name"], [class*="label"]');
        var jGName = jLabelEl ? (jLabelEl.textContent || '').replace(/[：:*\s]+/g, ' ').trim().replace(/^选择/, '').slice(0, 24) : '';
        if (!jGName) jGName = '规格' + (jgi + 1);
        var jOptNodes = Array.from(jBox.querySelectorAll('.dd .item, [class*="item"]'));
        var jOpts = [];
        var jSeen = {};
        for (var joi = 0; joi < jOptNodes.length && jOpts.length < 45; joi++) {
          var jNode = jOptNodes[joi];
          var jVal = cleanOptText(jNode);
          if (!jVal || jSeen[jVal]) continue;
          jSeen[jVal] = true;
          var jSku = jNode.getAttribute('data-sku') || jNode.getAttribute('data-value') || '';
          jOpts.push({
            value: jVal,
            selected: isOptSelected(jNode),
            inStock: !isOptDisabled(jNode),
            skuId: jSku || undefined,
          });
        }
        if (jOpts.length > 0) {
          groups.push({ name: jGName, options: jOpts });
        }
      }

      try {
        var cs = window.pageConfig && window.pageConfig.product && window.pageConfig.product.colorSize;
        if (Array.isArray(cs) && cs.length > 0) {
          var curSkuMatch = location.href.match(/\/(\d{6,})\.html/);
          var curSkuId = curSkuMatch ? curSkuMatch[1] : '';
          var dimMap = {};
          var dimOrder = [];
          for (var ci = 0; ci < cs.length; ci++) {
            var row = cs[ci];
            if (!row || typeof row !== 'object') continue;
            var sid = String(row.skuId || row.SkuId || row.skuid || '');
            var isCurRow = Boolean(curSkuId && sid === curSkuId);
            var parts = [];
            var keys = Object.keys(row);
            for (var ki = 0; ki < keys.length; ki++) {
              var k = keys[ki];
              if (/^sku/i.test(k) || k === 'type') continue;
              var v = row[k];
              if (typeof v !== 'string' || !v.trim()) continue;
              var vTrim = v.trim();
              parts.push(vTrim);
              if (!dimMap[k]) {
                dimMap[k] = { seen: {}, opts: [] };
                dimOrder.push(k);
              }
              if (!dimMap[k].seen[vTrim] && dimMap[k].opts.length < 45) {
                dimMap[k].seen[vTrim] = true;
                dimMap[k].opts.push({
                  value: vTrim,
                  selected: isCurRow,
                  inStock: true,
                  skuId: dimOrder.length === 1 ? sid || undefined : undefined,
                });
              } else if (isCurRow) {
                for (var exi = 0; exi < dimMap[k].opts.length; exi++) {
                  if (dimMap[k].opts[exi].value === vTrim) {
                    dimMap[k].opts[exi].selected = true;
                  }
                }
              }
            }
            if (parts.length > 0 && options.length < 45) {
              addOpt({ label: parts.join(' · '), skuId: sid, inStock: true });
            }
          }
          if (groups.length === 0 && dimOrder.length > 0) {
            for (var dmi = 0; dmi < dimOrder.length; dmi++) {
              var dk = dimOrder[dmi];
              if (dimMap[dk].opts.length > 0) {
                groups.push({ name: dk, options: dimMap[dk].opts });
              }
            }
          }
        }
      } catch (_ignoreJdState) {}
    } else if (platform === 'pdd') {
      try {
        var rootState = window.rawData || window.__INITIAL_STATE__;
        if (rootState && typeof rootState === 'object') {
          var visited = typeof WeakSet !== 'undefined' ? new WeakSet() : null;
          var q = [{ node: rootState, depth: 0 }];
          var steps = 0;
          var pddDims = {};
          var pddDimOrder = [];
          while (q.length > 0 && steps < 4000) {
            steps++;
            var cur = q.shift();
            var val = cur.node;
            if (!val || typeof val !== 'object') continue;
            if (visited) {
              if (visited.has(val)) continue;
              visited.add(val);
            }
            if (Array.isArray(val.skus)) {
              for (var si = 0; si < val.skus.length; si++) {
                var skuObj = val.skus[si];
                if (!skuObj || typeof skuObj !== 'object') continue;
                var spParts = [];
                var skuInStock = skuObj.quantity === undefined ? true : Number(skuObj.quantity) > 0;
                if (Array.isArray(skuObj.specs)) {
                  for (var spi = 0; spi < skuObj.specs.length; spi++) {
                    var sp = skuObj.specs[spi];
                    var sk = sp && (sp.spec_key || sp.specKey || sp.spec_key_name) || ('规格' + (spi + 1));
                    var sv = sp && (sp.spec_value || sp.specValue || sp.spec_value_name);
                    if (sv && typeof sv === 'string') {
                      var svTrim = sv.trim();
                      spParts.push(svTrim);
                      if (!pddDims[sk]) {
                        pddDims[sk] = { seen: {}, opts: [] };
                        pddDimOrder.push(sk);
                      }
                      if (!pddDims[sk].seen[svTrim] && pddDims[sk].opts.length < 45) {
                        pddDims[sk].seen[svTrim] = true;
                        pddDims[sk].opts.push({ value: svTrim, selected: false, inStock: skuInStock });
                      }
                    }
                  }
                }
                if (spParts.length > 0 && options.length < 45) {
                  var rawP = skuObj.groupPrice || skuObj.group_price || skuObj.normalPrice || skuObj.normal_price || 0;
                  var pNum = Number(rawP);
                  if (pNum >= 100 && Number.isInteger(pNum)) pNum = pNum / 100;
                  addOpt({
                    label: spParts.join(' · '),
                    price: pNum > 0 ? pNum : null,
                    inStock: skuInStock,
                    skuId: skuObj.skuID || skuObj.skuId || skuObj.sku_id || '',
                  });
                }
              }
            }
            if (cur.depth >= 6) continue;
            var childKeys = Array.isArray(val) ? null : Object.keys(val);
            var len = childKeys ? childKeys.length : val.length;
            for (var ci2 = 0; ci2 < len && q.length < 2500; ci2++) {
              var ch = childKeys ? val[childKeys[ci2]] : val[ci2];
              if (ch && typeof ch === 'object') q.push({ node: ch, depth: cur.depth + 1 });
            }
          }
          for (var pdi = 0; pdi < pddDimOrder.length; pdi++) {
            var pdk = pddDimOrder[pdi];
            if (pddDims[pdk].opts.length > 0) {
              groups.push({ name: pdk, options: pddDims[pdk].opts });
            }
          }
        }
      } catch (_ignorePddSku) {}

      if (groups.length === 0) {
        var pddNodes = Array.from(document.querySelectorAll('[class*="sku-item"], [class*="spec-item"], [class*="sku_item"]'));
        var pddOpts = [];
        var pddSeen = {};
        for (var pi = 0; pi < pddNodes.length && pddOpts.length < 45; pi++) {
          var pv = cleanOptText(pddNodes[pi]);
          if (!pv || pddSeen[pv]) continue;
          pddSeen[pv] = true;
          pddOpts.push({ value: pv, selected: isOptSelected(pddNodes[pi]), inStock: !isOptDisabled(pddNodes[pi]) });
          addOpt({ label: pv, inStock: !isOptDisabled(pddNodes[pi]) });
        }
        if (pddOpts.length > 0) {
          groups.push({ name: '规格型号', options: pddOpts });
        }
      }
    }

    // Derive selectedLabel from active options across groups
    var selectedParts = [];
    for (var sgi = 0; sgi < groups.length; sgi++) {
      var gOptsList = groups[sgi].options;
      for (var soi = 0; soi < gOptsList.length; soi++) {
        if (gOptsList[soi].selected) {
          selectedParts.push(gOptsList[soi].value);
          break;
        }
      }
    }
    var selectedLabel = selectedParts.join(' · ');
    if (!selectedLabel) {
      var selEl = document.querySelector('.dd .item.selected a, [class*="skuItem--selected"], [class*="isSelected"]');
      selectedLabel = selEl ? cleanOptText(selEl) : '';
    }

    // Ensure flat options array also has fallback values if groups exist
    if (options.length === 0 && groups.length > 0) {
      if (selectedLabel) {
        addOpt({ label: selectedLabel, price: readCurPrice(), inStock: true });
      }
      if (groups.length === 1) {
        for (var fi = 0; fi < groups[0].options.length; fi++) {
          addOpt({
            label: groups[0].options[fi].value,
            inStock: groups[0].options[fi].inStock,
            skuId: groups[0].options[fi].skuId,
          });
        }
      } else {
        for (var gi2 = 0; gi2 < groups[0].options.length && options.length < 45; gi2++) {
          addOpt({ label: groups[0].options[gi2].value, inStock: groups[0].options[gi2].inStock });
        }
      }
    }

    return {
      ok: true,
      platform: platform,
      groups: groups,
      options: options,
      selectedLabel: selectedLabel,
      price: readCurPrice(),
    };
  } catch (err) {
    return {
      ok: false,
      error: 'SKU 提取异常：' + (err && err.message ? err.message : String(err)),
      groups: [],
      options: [],
    };
  }
}

async function priceLedgerSelectSku(selectionsInput, targetLabelInput) {
  try {
    var gateHref = location.href.toLowerCase();
    var gateHost = location.hostname.toLowerCase();
    var gatePlat = gateHost.indexOf('jd') !== -1 ? 'jd' : (gateHost.indexOf('taobao') !== -1 || gateHost.indexOf('tmall') !== -1) ? 'taobao' : (gateHost.indexOf('yangkeduo') !== -1 || gateHost.indexOf('pinduoduo') !== -1) ? 'pdd' : 'other';
    var gateBody = (document.body && document.body.innerText ? document.body.innerText : '').slice(0, 1200);
    if (/passport\.jd\.com|plogin\.m\.jd\.com|login\.taobao\.com|login\.html/.test(gateHref) || /请先登录|扫码登录/.test(gateBody)) {
      return { ok: false, needsLogin: true, error: '目标商品页要求登录，请先在平台页面登录后重试。' };
    }
    var jdSelTitle = document.title || '';
    if (
      gatePlat === 'jd' &&
      (/频控/.test(jdSelTitle) ||
        /访问频繁|访问过于频繁|当前访问人数过多|操作过于频繁|暂时无法展示该商品的信息/.test(gateBody))
    ) {
      return { ok: false, rateLimited: true, error: '京东触发了临时访问频控（PC频控页），已自动进入冷却保护，请 5 分钟后再试。' };
    }
    if (gatePlat === 'pdd' && /系统繁忙|请稍后再试|服务器开小差|操作太频繁/.test(gateBody)) {
      return { ok: false, rateLimited: true, error: '拼多多网页端提示“系统繁忙，请稍后再试”，请稍后再试。' };
    }
    if (
      gatePlat === 'taobao' &&
      (/哎哟喂|被挤爆啦|前方拥挤|亲，请稍后再试|系统繁忙|访问受限|操作太频繁|您的访问异常|请稍后重试/.test(gateBody) ||
        /sec\.taobao\.com|_____tmd_____|x5sec|punish|baxia|deny/i.test(gateHref))
    ) {
      return { ok: false, rateLimited: true, error: '淘宝/天猫触发了临时访问频控或滑块验证，请先打开页面完成验证。' };
    }

    function sleep(ms) {
      return new Promise(function (r) {
        setTimeout(r, ms);
      });
    }

    function stripBadgeText(raw) {
      var lines = String(raw || '')
        .split(/\r?\n/)
        .map(function (s) {
          return s.replace(/\s+/g, ' ').trim();
        })
        .filter(function (s) {
          return (
            s &&
            !/^(?:千人加购|万人加购|百人加购|热销爆款|热销|推荐|爆款|新品|超值|主推|缺货|售罄|无货|已选|默认|官方推荐|官方标配角标)$/.test(
              s
            )
          );
        });
      var joined = lines.join(' ').replace(/\s+/g, ' ').trim();
      joined = joined.replace(/^(?:千人加购|万人加购|百人加购|热销爆款|热销|推荐|爆款)\s+/, '');
      joined = joined.replace(/\s+(?:千人加购|万人加购|百人加购|缺货|售罄|无货)$/, '');
      return joined.trim().slice(0, 100);
    }

    function cleanOptText(el) {
      if (!el) return '';
      var textChild = el.querySelector(
        '[class*="valueItemText--"], [class*="skuValueText--"], span[title], a[title]'
      );
      if (textChild) {
        var ct = (textChild.getAttribute('title') || textChild.textContent || '').replace(/\s+/g, ' ').trim();
        if (ct) return stripBadgeText(ct);
      }
      var titleAttr = el.getAttribute('title');
      if (titleAttr && titleAttr.trim()) {
        return stripBadgeText(titleAttr);
      }
      return stripBadgeText(el.innerText || el.textContent || '');
    }

    function isOptSelected(el) {
      var nodes = [el, el && el.parentElement];
      for (var i = 0; i < nodes.length; i++) {
        var n = nodes[i];
        if (!n) continue;
        if (n.getAttribute && (n.getAttribute('aria-selected') === 'true' || n.getAttribute('aria-checked') === 'true' || n.getAttribute('data-selected') === 'true')) {
          return true;
        }
        var cls = String(n.className || '');
        if (cls && !/unselect|deselect/i.test(cls)) {
          if (/(?:^|[\s_-])(?:isSelected|tb-selected|selected|Selected|active|Active|cur)(?:$|[\s_-]|--)/.test(cls)) {
            return true;
          }
        }
      }
      return false;
    }

    // Wait briefly if SPA controls are still hydrating
    for (var w = 0; w < 6; w++) {
      if (
        document.querySelector(
          '[class*="skuItem--"], [class*="valueItem--"], dl.tm-sale-prop, .tb-prop, #choose-attrs .li.p-choose, [class*="sku-item"], [class*="spec-item"]'
        )
      ) {
        break;
      }
      await sleep(250);
    }

    var selections = [];
    if (Array.isArray(selectionsInput) && selectionsInput.length > 0) {
      selections = selectionsInput
        .map(function (item) {
          return {
            groupName: item && item.groupName ? String(item.groupName).trim() : '',
            value: item && item.value ? String(item.value).replace(/\s+/g, ' ').trim() : '',
          };
        })
        .filter(function (item) {
          return Boolean(item.value);
        });
    } else {
      var target = String(targetLabelInput || selectionsInput || '').replace(/\s+/g, ' ').trim();
      if (!target) return { ok: false, error: '未指定要切换的型号' };
      selections = target
        .split(/\s*·\s*/)
        .map(function (s) {
          return { groupName: '', value: s.trim() };
        })
        .filter(function (item) {
          return Boolean(item.value);
        });
    }

    if (selections.length === 0) {
      return { ok: false, error: '未指定有效的配置选项' };
    }

    var rawContainers = Array.from(
      document.querySelectorAll(
        '[class*="skuItem--"], dl.tm-sale-prop, dl.tb-prop, .J_TSaleProp, [class*="sku-line"], [class*="propRow"], #choose-attrs .li.p-choose, [class*="choose-attr"] [class*="li"]'
      )
    );
    if (rawContainers.length === 0) {
      rawContainers = Array.from(document.querySelectorAll('[class*="SkuContent--"] > div'));
    }
    var containers = rawContainers.filter(function (c, idx) {
      for (var j = 0; j < rawContainers.length; j++) {
        if (j !== idx && c.contains(rawContainers[j])) return false;
      }
      return true;
    });

    function getContainerName(box, idx) {
      var labelEl = box.querySelector(
        '[class*="labelText--"], [class*="ItemLabel--"], [class*="skuTitle--"], [class*="label--"], .tb-metatit, dt, .dt, [class*="dt"], [class*="propName"], [class*="attrKey"], [class*="attr-name"]'
      );
      if (labelEl && labelEl.closest && labelEl.closest('[class*="valueItem--"], li[data-value], li a')) {
        labelEl = null;
      }
      var n = labelEl ? (labelEl.textContent || '').replace(/[：:*\s]+/g, ' ').trim().replace(/^选择/, '') : '';
      return n || (idx === 0 ? '颜色分类/型号' : '规格' + (idx + 1));
    }

    function getContainerOpts(box) {
      var nodes = Array.from(box.querySelectorAll('[class*="valueItem--"], [class*="skuValue--"], .dd .item'));
      if (nodes.length === 0) {
        nodes = Array.from(box.querySelectorAll('li[data-value], li a, li, [class*="item"]'));
      }
      return nodes;
    }

    var allFallbackCandidates = Array.from(
      document.querySelectorAll(
        '#choose-attrs .dd .item a, #choose-attrs .dd .item, [class*="valueItem--"], [class*="skuItem--"], .tb-prop li a, [class*="SkuContent--"] [class*="item--"], [class*="sku-item"], [class*="prop-item"], [class*="spec-item"]'
      )
    );

    var matchedCount = 0;
    var clicked = 0;
    for (var si = 0; si < selections.length; si++) {
      var selReq = selections[si];
      var tok = selReq.value;
      var wantGroup = selReq.groupName.replace(/[：:*\s]+/g, '');
      var searchPool = null;

      if (wantGroup && containers.length > 0) {
        for (var ci = 0; ci < containers.length; ci++) {
          var cName = getContainerName(containers[ci], ci).replace(/[：:*\s]+/g, '');
          if (cName === wantGroup || cName.indexOf(wantGroup) !== -1 || wantGroup.indexOf(cName) !== -1) {
            searchPool = getContainerOpts(containers[ci]);
            break;
          }
        }
      }
      if (!searchPool || searchPool.length === 0) {
        searchPool = allFallbackCandidates;
      }

      var match = null;
      for (var i = 0; i < searchPool.length; i++) {
        if (cleanOptText(searchPool[i]) === tok) {
          match = searchPool[i];
          break;
        }
      }
      if (!match) {
        for (var j = 0; j < searchPool.length; j++) {
          var txt2 = cleanOptText(searchPool[j]);
          if (txt2 && (txt2.indexOf(tok) !== -1 || tok.indexOf(txt2) !== -1)) {
            match = searchPool[j];
            break;
          }
        }
      }
      // If narrowed pool didn't match, try global candidates once
      if (!match && searchPool !== allFallbackCandidates) {
        for (var gi = 0; gi < allFallbackCandidates.length; gi++) {
          if (cleanOptText(allFallbackCandidates[gi]) === tok) {
            match = allFallbackCandidates[gi];
            break;
          }
        }
      }

      if (match) {
        matchedCount++;
        if (isOptSelected(match)) {
          // Do not click an already-active option (prevents Taobao toggle-deselect)
          continue;
        }
        var clickable = match.querySelector('a, button') || match;
        if (clickable && typeof clickable.scrollIntoView === 'function') {
          try {
            clickable.scrollIntoView({ block: 'nearest' });
          } catch (_ignoreScroll) {}
        }
        if (clickable && typeof clickable.click === 'function') {
          clickable.click();
          clicked++;
          await sleep(450);
        }
      }
    }

    await sleep(850);

    var selBody = (document.body && document.body.innerText ? document.body.innerText : '').slice(0, 2000);
    var isSelPriceMasked =
      /[¥￥]\s*\d*[?？*]+/.test(selBody) ||
      /前往\s*APP\s*查看价格|去\s*APP\s*查看价格|打开\s*APP\s*查看价格|下载\s*APP\s*查看价格/i.test(selBody);

    var price = null;
    var sels = ['.p-price .price', '.summary-price .p-price', '[class*="Price--priceText"]', '[class*="priceText"]'];
    for (var k = 0; k < sels.length; k++) {
      var el = document.querySelector(sels[k]);
      var pStr = el && el.textContent ? el.textContent.replace(/,/g, '') : '';
      if (!pStr || /[?？*]/.test(pStr)) continue;
      var m = pStr.match(/(\d+(?:\.\d{1,2})?)(?![\d.?？*])/);
      if (m) {
        price = parseFloat(m[1]);
        break;
      }
    }
    if (!price && !isSelPriceMasked) {
      var bm = (document.body && document.body.innerText ? document.body.innerText : '')
        .slice(0, 4000)
        .replace(/,/g, '')
        .match(/(?:到手价|券后价|补贴价|¥|￥)\s*(\d{1,6}(?:\.\d{1,2})?)(?![\d.?？*])/);
      if (bm) price = parseFloat(bm[1]);
    }

    if (isSelPriceMasked && !price) {
      return {
        ok: false,
        priceMasked: true,
        error: '拼多多网页端隐藏了该商品价格（前往APP查看价格），无法自动读取实价。',
      };
    }

    var resolvedLabel = selections
      .map(function (s) {
        return s.value;
      })
      .join(' · ');

    if (matchedCount === 0 && !price) {
      return { ok: false, error: '未在页面匹配到目标配置选项，请手动核对价格' };
    }

    return {
      ok: true,
      label: resolvedLabel,
      price: price,
      url: location.href,
    };
  } catch (err) {
    return {
      ok: false,
      error: '切换型号异常：' + (err && err.message ? err.message : String(err)),
    };
  }
}
