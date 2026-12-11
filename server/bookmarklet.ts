export function buildBookmarkletCode(origin: string): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const fnBody = `
(function(){
  var ORIGIN=${JSON.stringify(cleanOrigin)};
  var h=location.hostname.toLowerCase();
  var platform='other';
  if(h.indexOf('jd.com')!==-1||h.indexOf('jd.hk')!==-1)platform='jd';
  else if(h.indexOf('tmall')!==-1)platform='tmall';
  else if(h.indexOf('taobao')!==-1)platform='taobao';
  else if(h.indexOf('yangkeduo')!==-1||h.indexOf('pinduoduo')!==-1)platform='pdd';

  function txt(sel){
    var el=document.querySelector(sel);
    return el&&el.textContent?el.textContent.replace(/\\s+/g,' ').trim():'';
  }
  function firstTxt(sels){
    for(var i=0;i<sels.length;i++){var t=txt(sels[i]);if(t)return t;}
    return '';
  }

  var title=firstTxt([
    '.sku-name',
    '#detail .itemInfo-wrap .sku-name',
    '[class*="ItemTitle--mainTitle"]',
    '[class*="mainTitle"]',
    'h1'
  ])||document.title.replace(/[-_—|].*$/,'').trim();

  var priceStr=firstTxt([
    '.p-price .price',
    '.summary-price .p-price',
    '[class*="Price--priceText"]',
    '[class*="priceText"]',
    '[class*="originPrice"]',
    '[data-price]'
  ]);
  var price=null;
  var pm=(priceStr||'').replace(/,/g,'').match(/(\\d+(?:\\.\\d{1,2})?)/);
  if(pm)price=parseFloat(pm[1]);
  if(!price){
    var bodyMatch=(document.body.innerText||'').slice(0,4000).match(/(?:到手价|券后价|补贴价|¥|￥)\\s*(\\d{1,6}(?:\\.\\d{1,2})?)/);
    if(bodyMatch)price=parseFloat(bodyMatch[1]);
  }

  var shopName=firstTxt([
    '.J-hove-wrap .name a',
    '#crumb-wrap .name a',
    '[class*="ShopHeader--title"]',
    '[class*="shopName"]'
  ])||(platform==='jd'?'京东渠道':platform==='tmall'?'天猫旗舰店':platform==='taobao'?'淘宝店铺':platform==='pdd'?'拼多多渠道':'线上渠道');

  var skuLabel=firstTxt([
    '.dd .item.selected a',
    '[class*="skuItem--selected"]',
    '[class*="isSelected"]'
  ]);

  var imgEl=document.querySelector('#spec-img, [class*="PicGallery--mainPic"] img, meta[property="og:image"]');
  var imageUrl=imgEl?(imgEl.getAttribute('src')||imgEl.getAttribute('content')||''):'';
  if(imageUrl.indexOf('//')===0)imageUrl='https:'+imageUrl;

  var payload={
    platform:platform,
    title:title||'未知商品',
    price:price,
    url:location.href,
    shopName:shopName,
    skuLabel:skuLabel,
    imageUrl:imageUrl,
    source:'bookmarklet'
  };

  function toast(msg,ok){
    var box=document.createElement('div');
    box.style.cssText='position:fixed;top:18px;right:18px;z-index:2147483647;background:'+(ok?'#0D7A5F':'#14221C')+';color:#fff;padding:12px 16px;border-radius:8px;font:13px/1.4 system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.22);';
    box.textContent=msg;
    document.body.appendChild(box);
    setTimeout(function(){box.remove();},3600);
  }

  function openImport(){
    var json=JSON.stringify(payload);
    var b64=btoa(unescape(encodeURIComponent(json)));
    var target=ORIGIN+'/?import='+encodeURIComponent(b64);
    if(target.length>16000){
      toast('商品信息过长，请改用浏览器扩展一键采集',false);
      return;
    }
    var win=window.open(target,'_blank');
    if(!win)toast('弹窗被浏览器拦截，请允许弹出窗口后重试',false);
  }

  try{
    openImport();
  }catch(e){
    toast('采集失败，请改用浏览器扩展一键采集',false);
  }
})();
`.trim().replace(/\n\s*/g, '');

  return `javascript:${fnBody}`;
}
